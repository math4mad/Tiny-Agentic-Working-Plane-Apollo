/**
 * B/S 模式的协作记录服务：备忘录、提交记录、评论。
 *
 * 存储布局（`<root>/.agentworkingplane/`）：
 *   task-activity.json   元数据索引（标题 / 摘要 / 参与者 / 时间）
 *   Memo/<id>.md         备忘录正文
 *   Review/<id>.md       详细评论正文
 */
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import {
  summarizeMarkdown,
  type Actor,
  type ActivityKind,
  type Memo,
  type Review,
  type ReviewKind,
  type Submission,
  type TaskAcceptance,
  type TaskActivity,
} from '../src/domain/activity'
import { isReviewConclusion, type ReviewConclusion } from '../src/domain/task'
import type {
  MemoCreateInput,
  MemoUpdateInput,
  ReviewCreateInput,
  SubmissionCreateInput,
} from '../src/shared/activityApi'
import {
  enqueue,
  getDataDir,
  readJsonOrNull,
  removeFileIfExists,
  writeText,
  writeTextAtomic,
} from './storage'

/** 索引中的备忘录：记录正文文件。 */
export interface StoredMemo extends Memo {
  file: string
}

/** 索引中的评论：简短评论内联正文，详细评论记录文件。 */
export interface StoredReview extends Review {
  body: string | null
  file: string | null
}

/** 索引文件结构。 */
interface ActivityIndex {
  memos: StoredMemo[]
  submissions: Submission[]
  reviews: StoredReview[]
  acceptances: TaskAcceptance[]
}

const INDEX_FILE = 'task-activity.json'
const MEMO_DIR = 'Memo'
const REVIEW_DIR = 'Review'

function indexPath(): string {
  return join(getDataDir(), INDEX_FILE)
}

function bodyPath(folder: string, id: string): string {
  return join(getDataDir(), folder, `${id}.md`)
}

function isStoredMemo(value: unknown): value is StoredMemo {
  const item = value as Partial<StoredMemo> | null
  return (
    item !== null &&
    typeof item === 'object' &&
    typeof item.id === 'string' &&
    typeof item.taskId === 'string' &&
    typeof item.title === 'string' &&
    typeof item.file === 'string'
  )
}

function isStoredSubmission(value: unknown): value is Submission {
  const item = value as Partial<Submission> | null
  return (
    item !== null &&
    typeof item === 'object' &&
    typeof item.id === 'string' &&
    typeof item.taskId === 'string' &&
    typeof item.createdAt === 'string'
  )
}

function isStoredReview(value: unknown): value is StoredReview {
  const item = value as Partial<StoredReview> | null
  return (
    item !== null &&
    typeof item === 'object' &&
    typeof item.id === 'string' &&
    typeof item.taskId === 'string' &&
    typeof item.kind === 'string' &&
    typeof item.createdAt === 'string'
  )
}

function isStoredAcceptance(value: unknown): value is TaskAcceptance {
  const item = value as Partial<TaskAcceptance> | null
  return (
    item !== null &&
    typeof item === 'object' &&
    typeof item.id === 'string' &&
    typeof item.taskId === 'string' &&
    isReviewConclusion(item.conclusion) &&
    typeof item.comment === 'string' &&
    typeof item.evidence === 'string' &&
    typeof item.createdAt === 'string' &&
    typeof item.reviewer === 'object' &&
    item.reviewer !== null &&
    typeof item.reviewer.name === 'string'
  )
}

/** 读取索引；文件缺失或损坏时返回空集合。 */
async function readIndex(): Promise<ActivityIndex> {
  const parsed = (await readJsonOrNull(indexPath())) as Partial<ActivityIndex> | null
  if (parsed === null || typeof parsed !== 'object') {
    return { memos: [], submissions: [], reviews: [], acceptances: [] }
  }
  return {
    memos: Array.isArray(parsed.memos) ? parsed.memos.filter(isStoredMemo) : [],
    submissions: Array.isArray(parsed.submissions)
      ? parsed.submissions
          .filter(isStoredSubmission)
          .map((submission) => ({
            ...submission,
            prUrl:
              typeof submission.prUrl === 'string' && submission.prUrl.length > 0
                ? submission.prUrl
                : null,
            commitUrl:
              typeof submission.commitUrl === 'string' && submission.commitUrl.length > 0
                ? submission.commitUrl
                : null,
            branch:
              typeof submission.branch === 'string' && submission.branch.length > 0
                ? submission.branch
                : null,
          }))
      : [],
    reviews: Array.isArray(parsed.reviews) ? parsed.reviews.filter(isStoredReview) : [],
    acceptances: Array.isArray(parsed.acceptances)
      ? parsed.acceptances.filter(isStoredAcceptance).map((acceptance) => ({
          ...acceptance,
          commit:
            typeof acceptance.commit === 'string' && acceptance.commit.length > 0
              ? acceptance.commit
              : null,
          decisionIds: Array.isArray(acceptance.decisionIds)
            ? acceptance.decisionIds.filter((item): item is string => typeof item === 'string')
            : [],
        }))
      : [],
  }
}

/** 整体写回索引。 */
async function writeIndex(index: ActivityIndex): Promise<void> {
  await writeTextAtomic(indexPath(), `${JSON.stringify(index, null, 2)}\n`)
}

/** 转成对外形状：去掉内部文件字段。 */
function toMemo(stored: StoredMemo): Memo {
  const { file: _file, ...memo } = stored
  void _file
  return memo
}

/** 转成对外形状：评论只保留摘要。 */
function toReview(stored: StoredReview): Review {
  const { body: _body, file: _file, ...review } = stored
  void _body
  void _file
  return review
}

/** 任务的全部协作记录（按时间升序）。 */
export async function listActivity(taskId: string): Promise<TaskActivity> {
  const index = await readIndex()
  const byTime = <T extends { createdAt: string }>(items: T[]): T[] =>
    [...items].sort((a, b) => a.createdAt.localeCompare(b.createdAt))

  return {
    memos: byTime(index.memos.filter((memo) => memo.taskId === taskId)).map(toMemo),
    submissions: byTime(index.submissions.filter((item) => item.taskId === taskId)),
    reviews: byTime(index.reviews.filter((item) => item.taskId === taskId)).map(toReview),
    acceptances: byTime(index.acceptances.filter((item) => item.taskId === taskId)),
  }
}

/** 全量协作记录快照（含正文路径），供上下文地图重建使用。 */
export async function activitySnapshot(): Promise<{
  memos: StoredMemo[]
  reviews: StoredReview[]
  submissions: Submission[]
  acceptances: TaskAcceptance[]
}> {
  const index = await readIndex()
  return {
    memos: index.memos,
    reviews: index.reviews,
    submissions: index.submissions,
    acceptances: index.acceptances,
  }
}

/** 新建备忘录：正文写入 Memo 文件夹。 */
export async function createMemo(input: MemoCreateInput): Promise<Memo> {
  const title = input.title.trim()
  const body = input.body.trim()
  if (title.length === 0) throw new Error('备忘录标题不能为空')
  if (body.length === 0) throw new Error('备忘录内容不能为空')

  return enqueue(async () => {
    const id = crypto.randomUUID()
    const now = new Date().toISOString()
    const file = `${MEMO_DIR}/${id}.md`
    await writeText(bodyPath(MEMO_DIR, id), body)

    const stored: StoredMemo = {
      id,
      taskId: input.taskId,
      title,
      summary: summarizeMarkdown(body),
      actor: input.actor,
      createdAt: now,
      updatedAt: now,
      file,
    }
    const index = await readIndex()
    index.memos.push(stored)
    await writeIndex(index)
    return toMemo(stored)
  })
}

/** 更新备忘录标题与正文。 */
export async function updateMemo(input: MemoUpdateInput): Promise<Memo> {
  const title = input.title.trim()
  const body = input.body.trim()
  if (title.length === 0) throw new Error('备忘录标题不能为空')
  if (body.length === 0) throw new Error('备忘录内容不能为空')

  return enqueue(async () => {
    const index = await readIndex()
    const current = index.memos.find((memo) => memo.id === input.id)
    if (!current) throw new Error('备忘录不存在或已被删除')

    await writeText(bodyPath(MEMO_DIR, current.id), body)
    current.title = title
    current.summary = summarizeMarkdown(body)
    current.updatedAt = new Date().toISOString()
    await writeIndex(index)
    return toMemo(current)
  })
}

/** 读取备忘录正文（URI 加载入口）。 */
export async function readMemoBody(id: string): Promise<string> {
  const index = await readIndex()
  const memo = index.memos.find((item) => item.id === id)
  if (!memo) throw new Error('备忘录不存在或已被删除')
  return readFile(bodyPath(MEMO_DIR, memo.id), 'utf8')
}

/** 校验可选外部代码链接（仅允许 http/https）。 */
export function normalizeSubmissionUrl(raw: unknown, label: string): string | null {
  if (raw === undefined || raw === null) return null
  if (typeof raw !== 'string') throw new Error(`${label}格式不合法`)
  const value = raw.trim()
  if (value.length === 0) return null
  if (value.length > 500) throw new Error(`${label}不能超过 500 个字符`)
  let parsed: URL
  try {
    parsed = new URL(value)
  } catch {
    throw new Error(`${label}必须是 http/https 链接`)
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error(`${label}必须是 http/https 链接`)
  }
  return value
}

/** 校验可选分支名。 */
export function normalizeSubmissionBranch(raw: unknown): string | null {
  if (raw === undefined || raw === null) return null
  if (typeof raw !== 'string') throw new Error('分支名格式不合法')
  const value = raw.trim()
  if (value.length === 0) return null
  if (value.length > 120) throw new Error('分支名不能超过 120 个字符')
  if (!/^[A-Za-z0-9._/-]+$/.test(value)) throw new Error('分支名包含非法字符')
  return value
}

/** 新增提交记录。 */
export async function createSubmission(input: SubmissionCreateInput): Promise<Submission> {
  if (input.actor.name.trim().length === 0) throw new Error('请填写提交人')
  const prUrl = normalizeSubmissionUrl(input.prUrl, 'PR 链接')
  const commitUrl = normalizeSubmissionUrl(input.commitUrl, 'Commit 链接')
  const branch = normalizeSubmissionBranch(input.branch)

  return enqueue(async () => {
    const submission: Submission = {
      id: crypto.randomUUID(),
      taskId: input.taskId,
      actor: input.actor,
      hash: input.hash.trim(),
      machine: input.machine.trim(),
      note: input.note.trim(),
      prUrl,
      commitUrl,
      branch,
      createdAt: new Date().toISOString(),
    }
    const index = await readIndex()
    index.submissions.push(submission)
    await writeIndex(index)
    return submission
  })
}

/** 将源任务的协作记录（Memo / Submission / Review / Acceptance）迁移到目标任务；返回迁移数量。 */
export async function reassignActivityForTask(
  fromTaskId: string,
  toTaskId: string,
): Promise<number> {
  if (fromTaskId === toTaskId) return 0
  return enqueue(async () => {
    const index = await readIndex()
    let moved = 0
    const moveList = <T extends { taskId: string }>(items: T[]): T[] =>
      items.map((item) => {
        if (item.taskId !== fromTaskId) return item
        moved += 1
        return { ...item, taskId: toTaskId }
      })
    index.memos = moveList(index.memos)
    index.submissions = moveList(index.submissions)
    index.reviews = moveList(index.reviews)
    index.acceptances = moveList(index.acceptances)
    if (moved > 0) await writeIndex(index)
    return moved
  })
}

/** 新增评论：详细评论写入 Review 文件夹。 */
export async function createReview(input: ReviewCreateInput): Promise<Review> {
  const body = input.body.trim()
  if (body.length === 0) throw new Error('评论内容不能为空')
  const rating = Math.min(5, Math.max(1, Math.round(input.rating)))
  const kind: ReviewKind = input.kind

  return enqueue(async () => {
    const id = crypto.randomUUID()
    const now = new Date().toISOString()
    let file: string | null = null
    if (kind === 'detail') {
      file = `${REVIEW_DIR}/${id}.md`
      await writeText(bodyPath(REVIEW_DIR, id), body)
    }

    const stored: StoredReview = {
      id,
      taskId: input.taskId,
      actor: input.actor,
      rating,
      kind,
      summary: summarizeMarkdown(body),
      createdAt: now,
      body: kind === 'short' ? body : null,
      file,
    }
    const index = await readIndex()
    index.reviews.push(stored)
    await writeIndex(index)
    return toReview(stored)
  })
}

/** 读取评论正文：简短评论内联，详细评论读文件。 */
export async function readReviewBody(id: string): Promise<string> {
  const index = await readIndex()
  const review = index.reviews.find((item) => item.id === id)
  if (!review) throw new Error('评论不存在或已被删除')
  if (review.file === null) return review.body ?? review.summary
  return readFile(bodyPath(REVIEW_DIR, review.id), 'utf8')
}

/** 新建审查/验收记录（独立于普通评论；不可通过 deleteActivity 删除）。 */
export async function createTaskAcceptance(input: {
  taskId: string
  conclusion: ReviewConclusion
  comment?: string | null
  evidence?: string | null
  commit?: string | null
  reviewer: Actor
  decisionIds?: string[] | null
}): Promise<TaskAcceptance> {
  if (!isReviewConclusion(input.conclusion)) throw new Error('验收结论不合法（approved / changes_requested）')
  const comment = (input.comment ?? '').trim()
  const evidence = (input.evidence ?? '').trim()
  const commit = (input.commit ?? '').trim()
  const decisionIds = [
    ...new Set(
      (input.decisionIds ?? [])
        .map((item) => (typeof item === 'string' ? item.trim() : ''))
        .filter((item) => item.length > 0),
    ),
  ]
  if (decisionIds.length > 100) throw new Error('关联的关键决策证据不能超过 100 条')
  if (comment.length > 2000) throw new Error('审查意见不能超过 2000 个字符')
  if (evidence.length > 5000) throw new Error('检查项 / 证据不能超过 5000 个字符')
  if (commit.length > 120) throw new Error('commit 标识不能超过 120 个字符')
  if (input.reviewer.name.trim().length === 0) throw new Error('审查者不能为空')
  return enqueue(async () => {
    const index = await readIndex()
    const acceptance: TaskAcceptance = {
      id: crypto.randomUUID(),
      taskId: input.taskId,
      conclusion: input.conclusion,
      comment,
      evidence,
      commit: commit.length > 0 ? commit : null,
      decisionIds,
      reviewer: {
        kind: input.reviewer.kind,
        name: input.reviewer.name.trim(),
        modelId: input.reviewer.modelId,
      },
      createdAt: new Date().toISOString(),
    }
    index.acceptances.push(acceptance)
    await writeIndex(index)
    return acceptance
  })
}

/** 删除单条协作记录并清理正文文件；返回所属任务 id 供实时事件使用。 */
export async function deleteActivity(kind: ActivityKind, id: string): Promise<string> {
  return enqueue(async () => {
    const index = await readIndex()
    let taskId = ''

    if (kind === 'memo') {
      const memo = index.memos.find((item) => item.id === id)
      if (!memo) throw new Error('备忘录不存在或已被删除')
      taskId = memo.taskId
      await removeFileIfExists(join(getDataDir(), memo.file))
      index.memos = index.memos.filter((item) => item.id !== id)
    } else if (kind === 'review') {
      const review = index.reviews.find((item) => item.id === id)
      if (!review) throw new Error('评论不存在或已被删除')
      taskId = review.taskId
      if (review.file !== null) await removeFileIfExists(join(getDataDir(), review.file))
      index.reviews = index.reviews.filter((item) => item.id !== id)
    } else {
      const submission = index.submissions.find((item) => item.id === id)
      if (!submission) throw new Error('提交记录不存在或已被删除')
      taskId = submission.taskId
      index.submissions = index.submissions.filter((item) => item.id !== id)
    }

    await writeIndex(index)
    return taskId
  })
}

/** 查询一条协作记录所属的任务 id（访问控制与删除前校验用）。 */
export async function activityTaskId(kind: ActivityKind, id: string): Promise<string | null> {
  const index = await readIndex()
  if (kind === 'memo') return index.memos.find((item) => item.id === id)?.taskId ?? null
  if (kind === 'review') return index.reviews.find((item) => item.id === id)?.taskId ?? null
  return index.submissions.find((item) => item.id === id)?.taskId ?? null
}

/** 删除某个任务的全部协作记录；任务删除时联动调用。 */
export async function deleteActivityForTask(taskId: string): Promise<void> {
  return enqueue(async () => {
    const index = await readIndex()
    const memos = index.memos.filter((item) => item.taskId === taskId)
    const reviews = index.reviews.filter((item) => item.taskId === taskId)
    const submissions = index.submissions.filter((item) => item.taskId === taskId)
    const acceptances = index.acceptances.filter((item) => item.taskId === taskId)
    if (
      memos.length === 0 &&
      reviews.length === 0 &&
      submissions.length === 0 &&
      acceptances.length === 0
    ) {
      return
    }

    for (const memo of memos) await removeFileIfExists(join(getDataDir(), memo.file))
    for (const review of reviews) {
      if (review.file !== null) await removeFileIfExists(join(getDataDir(), review.file))
    }

    index.memos = index.memos.filter((item) => item.taskId !== taskId)
    index.reviews = index.reviews.filter((item) => item.taskId !== taskId)
    index.submissions = index.submissions.filter((item) => item.taskId !== taskId)
    index.acceptances = index.acceptances.filter((item) => item.taskId !== taskId)
    await writeIndex(index)
  })
}
