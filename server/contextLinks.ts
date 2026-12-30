/**
 * 工作区级上下文链接索引（context-links.json）。
 *
 * - 由现有 Markdown / 字段派生（可完整重建，不迁移现有存储格式）；
 * - 正文提取：Task notes / Memo / Review / Submission note / Research / Stage / 文本附件 /
 *   Proposal goal / Project overview / Expert Job / Memory；
 * - 字段派生：Task↔Project/Proposal/blockedBy、Activity→Task、Proposal→Project、Project→Area、
 *   Attachment→Project、Expert canCall、Memory provenance 等；
 * - 跨工作区 URI 被忽略；删除对象后重建会清理源对象出边，其他对象指向已删除目标的边保留为悬空（查询层计算 dangling）；
 * - resolver 在写操作后调用 `refreshLinksIndexSafe` 刷新；`rebuildLinksIndex` 可手动/工具重建。
 */
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import {
  createEntityLink,
  dedupeAndSortLinks,
  extractWorkingPlaneUris,
  isLinkType,
  type EntityLink,
  type LinkIndex,
  type LinkOrigin,
  type LinkType,
} from '../src/domain/link'
import {
  areaUri,
  attachmentEntityUri,
  documentEntityUri,
  expertEntityUri,
  memoryEntityUri,
  normalizeWorkingPlaneUri,
  parseWorkingPlaneUri,
  proposalEntityUri,
  researchEntityUri,
  scopedActivityUri,
  scopedProjectUri,
  scopedTaskUri,
  stageEntityUri,
  taskEntityUri,
} from '../src/domain/workingPlaneUri'
import { activitySnapshot, readMemoBody, readReviewBody } from './activity'
import { readAllMemoryEntries } from './agentMemory'
import { getAttachmentFile, listAttachments } from './attachments'
import { listDocuments } from './documents'
import { readAllExperts } from './experts'
import { listProposals } from './proposals'
import { listResearch, readResearchBody } from './research'
import { listStage, readStage } from './repo'
import { enqueue, getDataDir, readJsonOrNull, readTasks, workspaceInfo, writeTextAtomic } from './storage'
import { getWorkspaceOrg } from './workspaceOrg'

const INDEX_FILE = 'context-links.json'

function indexFilePath(): string {
  return join(getDataDir(), INDEX_FILE)
}

function normalizeLinkRecord(raw: unknown): EntityLink | null {
  if (typeof raw !== 'object' || raw === null) return null
  const item = raw as Record<string, unknown>
  if (typeof item.fromUri !== 'string' || typeof item.toUri !== 'string') return null
  if (!isLinkType(item.linkType)) return null
  const origin: LinkOrigin = item.origin === 'field' ? 'field' : 'content'
  const link = createEntityLink({
    fromUri: item.fromUri,
    toUri: item.toUri,
    linkType: item.linkType as LinkType,
    origin,
    excerpt: typeof item.excerpt === 'string' ? item.excerpt : null,
  })
  return link
}

function normalizeLinkIndex(raw: unknown): LinkIndex {
  if (typeof raw !== 'object' || raw === null) {
    return { version: 1, generatedAt: new Date(0).toISOString(), links: [] }
  }
  const record = raw as Record<string, unknown>
  const list = Array.isArray(record.links) ? record.links : []
  const links: EntityLink[] = []
  for (const item of list) {
    const normalized = normalizeLinkRecord(item)
    if (normalized !== null) links.push(normalized)
  }
  return {
    version: 1,
    generatedAt:
      typeof record.generatedAt === 'string' ? record.generatedAt : new Date(0).toISOString(),
    links: dedupeAndSortLinks(links),
  }
}

/** 读取链接索引（文件不存在 / 损坏时返回空索引，不抛错）。 */
export async function readLinkIndex(): Promise<LinkIndex> {
  return normalizeLinkIndex(await readJsonOrNull(indexFilePath()))
}

async function writeLinkIndex(index: LinkIndex): Promise<void> {
  await writeTextAtomic(indexFilePath(), `${JSON.stringify(index, null, 2)}\n`)
}

function sameWorkspace(uri: string, workspaceId: string): boolean {
  return parseWorkingPlaneUri(uri)?.workspaceId === workspaceId
}

async function buildLinksForWorkspace(workspaceId: string): Promise<EntityLink[]> {
  const links: EntityLink[] = []
  const addContent = (fromUri: string, text: string): void => {
    if (text.trim().length === 0) return
    for (const extracted of extractWorkingPlaneUris(text)) {
      if (!sameWorkspace(extracted.uri, workspaceId)) continue
      const link = createEntityLink({
        fromUri,
        toUri: extracted.uri,
        linkType: 'mentions',
        origin: 'content',
        excerpt: extracted.excerpt,
      })
      if (link !== null) links.push(link)
    }
  }
  const addField = (fromUri: string, toUri: string, linkType: LinkType): void => {
    if (!sameWorkspace(fromUri, workspaceId) || !sameWorkspace(toUri, workspaceId)) return
    const link = createEntityLink({ fromUri, toUri, linkType, origin: 'field', excerpt: null })
    if (link !== null) links.push(link)
  }

  const [tasks, activity, proposals, org, oldResearch, attachments, stages, experts, memories, documents] =
    await Promise.all([
      readTasks(),
      activitySnapshot(),
      listProposals(),
      getWorkspaceOrg(),
      listResearch(),
      listAttachments(),
      listStage(),
      readAllExperts(),
      readAllMemoryEntries(),
      listDocuments(),
    ])

  const projectById = new Map(org.projects.map((project) => [project.id, project]))
  const taskById = new Map(tasks.map((task) => [task.id, task]))
  const projectUriOf = (projectId: string | null | undefined): string =>
    projectId ? scopedProjectUri(workspaceId, projectById.get(projectId) ?? null) : ''
  const taskUriOf = (taskId: string): string => {
    const task = taskById.get(taskId)
    if (task === undefined) return taskEntityUri(workspaceId, taskId)
    const project = task.projectId !== null ? projectById.get(task.projectId) ?? null : null
    return scopedTaskUri(workspaceId, task.id, project)
  }
  const activityUriOf = (
    taskId: string,
    activityKind: 'memo' | 'submission' | 'review',
    id: string,
  ): string => {
    const task = taskById.get(taskId)
    const project = task?.projectId ? projectById.get(task.projectId) ?? null : null
    return scopedActivityUri(workspaceId, taskId, activityKind, id, project)
  }

  // 1) Tasks：notes 正文引用 + 字段（project / proposal / blockedBy）
  for (const task of tasks) {
    const source = taskUriOf(task.id)
    addContent(source, task.notes)
    if (task.projectId !== null) addField(source, projectUriOf(task.projectId), 'attached_to')
    if (task.proposalId !== null) {
      addField(source, proposalEntityUri(workspaceId, task.proposalId), 'attached_to')
    }
    for (const dependencyId of task.blockedBy) {
      addField(source, taskUriOf(dependencyId), 'blocks')
    }
  }

  // 2) Activity：正文引用 + 依附任务
  for (const memo of activity.memos) {
    const source = activityUriOf(memo.taskId, 'memo', memo.id)
    addField(source, taskUriOf(memo.taskId), 'attached_to')
    try {
      addContent(source, await readMemoBody(memo.id))
    } catch {
      // 正文缺失时仅保留字段边
    }
  }
  for (const review of activity.reviews) {
    const source = activityUriOf(review.taskId, 'review', review.id)
    addField(source, taskUriOf(review.taskId), 'attached_to')
    try {
      addContent(source, await readReviewBody(review.id))
    } catch {
      // ignore
    }
  }
  for (const submission of activity.submissions) {
    const source = activityUriOf(submission.taskId, 'submission', submission.id)
    addField(source, taskUriOf(submission.taskId), 'attached_to')
    addContent(source, submission.note)
  }

  // 3) Proposals：goal 正文 + project 字段
  for (const proposal of proposals) {
    const source = proposalEntityUri(workspaceId, proposal.id)
    addContent(source, proposal.goal)
    if (proposal.projectId.trim().length > 0) {
      addField(source, projectUriOf(proposal.projectId), 'attached_to')
    }
  }

  // 4) Project / Area：project overview 正文 + area 字段
  for (const project of org.projects) {
    const source = scopedProjectUri(workspaceId, project)
    addContent(source, project.overview)
    if (project.areaId !== null) addField(source, areaUri(workspaceId, project.areaId), 'attached_to')
  }

  // 5) 旧 Research 报告（.agentworkingplane/Research/*.md）
  for (const report of oldResearch) {
    const source = researchEntityUri(workspaceId, report.id)
    try {
      addContent(source, await readResearchBody(report.id))
    } catch {
      addContent(source, report.summary)
    }
  }

  // 6) 附件（research / stage / 文本 general）：正文引用 + 归属项目字段
  for (const attachment of attachments) {
    const source =
      attachment.kind === 'research'
        ? researchEntityUri(workspaceId, attachment.id)
        : attachmentEntityUri(workspaceId, attachment.id)
    addField(source, projectUriOf(attachment.projectId), 'attached_to')
    const textLike =
      attachment.kind === 'research' ||
      attachment.kind === 'stage' ||
      attachment.mimeType.startsWith('text/') ||
      attachment.mimeType === 'application/json'
    if (!textLike || attachment.size > 1_000_000) continue
    try {
      const file = await getAttachmentFile(attachment.id)
      if (file === null) continue
      addContent(source, await readFile(file.path, 'utf8'))
    } catch {
      // 二进制 / 读取失败忽略
    }
  }

  // 7) Stage 仓库文档（.agentworkingplane/Stage/*.md）
  for (const stage of stages) {
    const source = stageEntityUri(workspaceId, stage.name)
    try {
      addContent(source, await readStage(stage.name))
    } catch {
      // ignore
    }
  }

  // 8) Expert Job / canCall 关系
  for (const expert of experts) {
    const source = expertEntityUri(workspaceId, expert.id)
    addContent(source, [expert.job, ...expert.skills].join('\n'))
    for (const targetId of expert.canCallExpertIds) {
      addField(source, expertEntityUri(workspaceId, targetId), 'relates')
    }
  }

  // 9) 长期记忆（Memory / Notes）：正文引用 + 来源字段
  for (const entry of memories) {
    const source = memoryEntityUri(workspaceId, entry.id)
    addContent(source, entry.content)
    const provenanceUri = entry.provenance.sourceUri
    if (provenanceUri !== null) {
      const normalized = normalizeWorkingPlaneUri(provenanceUri)
      if (normalized !== null && sameWorkspace(normalized, workspaceId)) {
        addField(source, normalized, 'source')
      }
    } else if (entry.provenance.sourceTaskId !== null) {
      addField(source, taskUriOf(entry.provenance.sourceTaskId), 'source')
    }
  }

  // 10) 知识库 Documents：正文引用 + 项目字段
  for (const document of documents) {
    const source = documentEntityUri(workspaceId, document.id)
    addContent(source, document.body)
    if (document.projectId !== null) {
      addField(source, projectUriOf(document.projectId), 'attached_to')
    }
    if (document.parentId !== null) {
      addField(source, documentEntityUri(workspaceId, document.parentId), 'attached_to')
    }
  }

  return dedupeAndSortLinks(links)
}

/** 重建并落盘工作区链接索引（串行执行，返回最新索引）。 */
export async function rebuildLinksIndex(): Promise<LinkIndex> {
  return enqueue(async () => {
    const { workspaceId } = await workspaceInfo()
    const links = await buildLinksForWorkspace(workspaceId)
    const index: LinkIndex = {
      version: 1,
      generatedAt: new Date().toISOString(),
      links,
    }
    await writeLinkIndex(index)
    return index
  })
}

/** 写操作后安全刷新索引：失败只告警，不影响主操作结果。 */
export async function refreshLinksIndexSafe(): Promise<void> {
  try {
    await rebuildLinksIndex()
  } catch (cause) {
    console.warn(
      '[links] 链接索引刷新失败:',
      cause instanceof Error ? cause.message : String(cause),
    )
  }
}

function canonicalTarget(uri: string): string | null {
  return normalizeWorkingPlaneUri(uri)
}

/** 出链（按 fromUri 精确匹配规范化 URI）。 */
export async function listOutgoingLinks(uri: string): Promise<EntityLink[]> {
  const canonical = canonicalTarget(uri)
  if (canonical === null) return []
  const index = await readLinkIndex()
  return index.links.filter((link) => link.fromUri === canonical)
}

/** 反链（按 toUri 精确匹配规范化 URI）。 */
export async function listBacklinks(uri: string): Promise<EntityLink[]> {
  const canonical = canonicalTarget(uri)
  if (canonical === null) return []
  const index = await readLinkIndex()
  return index.links.filter((link) => link.toUri === canonical)
}

/** 读取全部索引边（供 ContextMap 等使用）。 */
export async function listAllLinks(): Promise<EntityLink[]> {
  return (await readLinkIndex()).links
}
