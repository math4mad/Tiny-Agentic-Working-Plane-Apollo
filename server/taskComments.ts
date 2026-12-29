/**
 * 任务级评论存储（Plane 吸纳 P0-1a）：`<workspace dataDir>/task-comments.json`
 * `{ comments: TaskComment[] }`。
 *
 * - 所有写入经 storage.enqueue 串行化并原子写；
 * - 一层线程：只能回复根评论，不能回复已有回复；
 * - 软删除：清空正文与 mentions，保留作者/时间元数据；
 * - 列表按时间正序，返回 offset 游标分页与未删除总数；
 * - 任务删除时清理其全部评论（调用方在 server/tasks.ts deleteTask 触发）。
 */
import { join } from 'node:path'
import {
  normalizeTaskComment,
  normalizeTaskCommentAuthor,
  normalizeTaskCommentBody,
  normalizeTaskCommentDraft,
  normalizeTaskCommentMentions,
  type TaskComment,
  type TaskCommentAuthor,
  type TaskCommentDraft,
  type TaskCommentPatch,
} from '../src/domain/taskComment'
import { enqueue, getDataDir, readJsonOrNull, writeTextAtomic } from './storage'

const TASK_COMMENTS_FILE = 'task-comments.json'
const MAX_TASK_COMMENTS_PER_WORKSPACE = 10_000
const DEFAULT_PAGE_LIMIT = 100
const MAX_PAGE_LIMIT = 500

interface TaskCommentsIndex {
  comments: TaskComment[]
}

export interface TaskCommentPage {
  comments: TaskComment[]
  totalCount: number
  nextCursor: string | null
}

function indexPath(): string {
  return join(getDataDir(), TASK_COMMENTS_FILE)
}

async function readIndex(): Promise<TaskCommentsIndex> {
  const parsed = (await readJsonOrNull(indexPath())) as Partial<TaskCommentsIndex> | null
  if (parsed === null || typeof parsed !== 'object' || !Array.isArray(parsed.comments)) {
    return { comments: [] }
  }
  return {
    comments: parsed.comments
      .map(normalizeTaskComment)
      .filter((comment): comment is TaskComment => comment !== null),
  }
}

async function writeIndex(index: TaskCommentsIndex): Promise<void> {
  await writeTextAtomic(indexPath(), `${JSON.stringify(index, null, 2)}\n`)
}

function encodeCursor(offset: number): string {
  return Buffer.from(JSON.stringify({ v: 1, offset }), 'utf8').toString('base64url')
}

function decodeCursor(cursor: string | null | undefined): number {
  if (cursor === undefined || cursor === null || cursor.trim().length === 0) return 0
  try {
    const parsed = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8')) as {
      v?: unknown
      offset?: unknown
    }
    if (parsed.v !== 1 || typeof parsed.offset !== 'number' || !Number.isFinite(parsed.offset)) {
      throw new Error('bad cursor')
    }
    const offset = Math.trunc(parsed.offset)
    if (offset < 0) throw new Error('bad cursor')
    return offset
  } catch {
    throw new Error('评论分页游标不合法')
  }
}

function sortComments(comments: readonly TaskComment[]): TaskComment[] {
  // Array.prototype.sort 为稳定排序：同一毫秒创建时保留追加顺序。
  return [...comments].sort((a, b) => a.createdAt.localeCompare(b.createdAt))
}

/** 按任务分页列出未删除评论（时间正序）。 */
export async function listTaskComments(
  taskId: string,
  options: { limit?: number | null; cursor?: string | null } = {},
): Promise<TaskCommentPage> {
  const id = taskId.trim()
  if (id.length === 0) throw new Error('评论缺少任务 id')
  const offset = decodeCursor(options.cursor ?? null)
  const rawLimit = options.limit ?? DEFAULT_PAGE_LIMIT
  const limit = Number.isFinite(rawLimit)
    ? Math.min(Math.max(Math.trunc(rawLimit), 1), MAX_PAGE_LIMIT)
    : DEFAULT_PAGE_LIMIT
  const index = await readIndex()
  const active = sortComments(
    index.comments.filter((comment) => comment.taskId === id && comment.deletedAt === null),
  )
  const page = active.slice(offset, offset + limit)
  const nextOffset = offset + page.length
  return {
    comments: page,
    totalCount: active.length,
    nextCursor: nextOffset < active.length ? encodeCursor(nextOffset) : null,
  }
}

/** 某任务未删除评论数量（Task.commentCount 派生字段）。 */
export async function countTaskComments(taskId: string): Promise<number> {
  const id = taskId.trim()
  if (id.length === 0) return 0
  const index = await readIndex()
  return index.comments.filter((comment) => comment.taskId === id && comment.deletedAt === null)
    .length
}

/** 按 id 读取评论（含已软删除记录，由调用方判定）。 */
export async function getTaskComment(id: string): Promise<TaskComment | null> {
  const commentId = id.trim()
  if (commentId.length === 0) return null
  const index = await readIndex()
  return index.comments.find((comment) => comment.id === commentId) ?? null
}

/** 新建评论（校验父评论一层线程 / 同一任务 / 未删除）。 */
export async function createTaskComment(
  draft: TaskCommentDraft,
  authorInput: TaskCommentAuthor,
): Promise<TaskComment> {
  const author = normalizeTaskCommentAuthor(authorInput)
  if (author === null) throw new Error('评论作者信息不合法')
  const normalized = normalizeTaskCommentDraft(draft)
  return enqueue(async () => {
    const index = await readIndex()
    if (index.comments.length >= MAX_TASK_COMMENTS_PER_WORKSPACE) {
      throw new Error('评论数量已达上限')
    }
    if (normalized.parentCommentId !== null) {
      const parent = index.comments.find((comment) => comment.id === normalized.parentCommentId)
      if (!parent || parent.deletedAt !== null) throw new Error('父评论不存在或已被删除')
      if (parent.taskId !== normalized.taskId) throw new Error('父评论必须属于同一任务')
      if (parent.parentCommentId !== null) {
        throw new Error('只支持一层回复：不能回复已有回复')
      }
    }
    const now = new Date().toISOString()
    const comment: TaskComment = {
      id: crypto.randomUUID(),
      taskId: normalized.taskId,
      parentCommentId: normalized.parentCommentId,
      authorId: author.id,
      authorKind: author.kind,
      authorName: author.name,
      body: normalized.body,
      mentions: normalized.mentions,
      version: 1,
      createdAt: now,
      updatedAt: now,
      deletedAt: null,
    }
    index.comments.push(comment)
    await writeIndex(index)
    return comment
  })
}

/** 更新评论正文 / mentions；支持 expectedVersion 乐观锁。 */
export async function updateTaskComment(
  id: string,
  patch: TaskCommentPatch,
): Promise<TaskComment> {
  const commentId = id.trim()
  if (commentId.length === 0) throw new Error('评论不存在或已被删除')
  if (patch.body === undefined && patch.mentions === undefined) {
    throw new Error('评论更新缺少正文')
  }
  const nextBody = patch.body === undefined ? undefined : normalizeTaskCommentBody(patch.body)
  const nextMentions =
    patch.mentions === undefined ? undefined : normalizeTaskCommentMentions(patch.mentions)
  return enqueue(async () => {
    const index = await readIndex()
    const position = index.comments.findIndex((comment) => comment.id === commentId)
    if (position < 0) throw new Error('评论不存在或已被删除')
    const current = index.comments[position]
    if (current.deletedAt !== null) throw new Error('评论不存在或已被删除')
    if (
      patch.expectedVersion !== undefined &&
      patch.expectedVersion !== null &&
      current.version !== patch.expectedVersion
    ) {
      throw new Error('评论版本冲突，请刷新后重试')
    }
    const updated: TaskComment = {
      ...current,
      body: nextBody ?? current.body,
      mentions: nextMentions ?? current.mentions,
      version: current.version + 1,
      updatedAt: new Date().toISOString(),
    }
    index.comments[position] = updated
    await writeIndex(index)
    return updated
  })
}

/** 软删除评论：清空正文与 mentions，保留元数据并递增 version。 */
export async function deleteTaskComment(
  id: string,
  options: { expectedVersion?: number | null } = {},
): Promise<boolean> {
  const commentId = id.trim()
  if (commentId.length === 0) throw new Error('评论不存在或已被删除')
  return enqueue(async () => {
    const index = await readIndex()
    const position = index.comments.findIndex((comment) => comment.id === commentId)
    if (position < 0) throw new Error('评论不存在或已被删除')
    const current = index.comments[position]
    if (current.deletedAt !== null) return true
    if (
      options.expectedVersion !== undefined &&
      options.expectedVersion !== null &&
      current.version !== options.expectedVersion
    ) {
      throw new Error('评论版本冲突，请刷新后重试')
    }
    const now = new Date().toISOString()
    index.comments[position] = {
      ...current,
      body: '',
      mentions: [],
      version: current.version + 1,
      updatedAt: now,
      deletedAt: now,
    }
    await writeIndex(index)
    return true
  })
}

/** 删除任务时清理其全部评论（含已软删除记录）。 */
export async function deleteTaskCommentsForTask(taskId: string): Promise<void> {
  const id = taskId.trim()
  if (id.length === 0) return
  await enqueue(async () => {
    const index = await readIndex()
    const next = index.comments.filter((comment) => comment.taskId !== id)
    if (next.length === index.comments.length) return
    await writeIndex({ comments: next })
  })
}
