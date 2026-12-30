/**
 * Agent 上下文装配：把任务卡、协作记录、上下文地图与 Research 文档拼成一份 Prompt（plan / coding / test 角色共用）。
 *
 * 数据全部来自当前工作区（由 `runWithWorkspace` 绑定），不读取工作区之外的文件；
 * 超长内容按字符预算截断并标记，避免一次请求撑爆上下文窗口。
 */
import { readFile } from 'node:fs/promises'
import type { Task } from '../../src/domain/task'
import type { Project } from '../../src/domain/workspace'
import {
  projectBranchInfoFromProject,
  projectBranchPromptLines,
} from '../../src/domain/projectBranch'
import { gitBranchAlignmentPromptLines } from '../../src/domain/gitBranchAlignment'
import { detectGitBranchAlignment } from '../gitBranchAlignment'
import { listActivity, readMemoBody, readReviewBody } from '../activity'
import { getAttachmentFile, listAttachments } from '../attachments'
import { readLinkIndex } from '../contextLinks'
import { rebuildContextMap } from '../contextMap'
import { listProposals } from '../proposals'
import { listStage } from '../repo'
import { readTasks, workspaceInfo } from '../storage'
import { getWorkspaceOrg } from '../workspaceOrg'
import {
  parseWorkingPlaneUri,
  scopedProjectUri,
  scopedTaskUri,
} from '../../src/domain/workingPlaneUri'

/** 单条协作记录 / 单篇 Research 正文的最大字符数。 */
const MAX_ITEM_CHARS = 12_000
/** Research 正文总字符预算。 */
const MAX_RESEARCH_TOTAL_CHARS = 60_000
/** 上下文地图最多列出的条目数。 */
const MAX_CONTEXT_ENTRIES = 120
/** 一跳相关对象最大条数与字符预算。 */
const MAX_RELATED_ITEMS = 20
const MAX_RELATED_CHARS = 4_000

export interface AgentContextStats {
  taskId: string
  workspaceId: string
  memoCount: number
  submissionCount: number
  reviewCount: number
  contextMapEntries: number
  researchCount: number
  researchIncluded: number
  relatedCount: number
  relatedIncluded: number
  truncated: boolean
  promptChars: number
}

export interface AgentContext {
  prompt: string
  stats: AgentContextStats
}

function truncate(text: string, limit: number): { text: string; truncated: boolean } {
  if (text.length <= limit) return { text, truncated: false }
  return { text: `${text.slice(0, limit)}\n\n…（内容过长已截断，原文 ${text.length} 字符）`, truncated: true }
}

function actorLabel(actor: { kind: string; name: string; modelId?: string | null }): string {
  return actor.modelId ? `${actor.name}（${actor.kind} / ${actor.modelId}）` : `${actor.name}（${actor.kind}）`
}

interface RelatedContextResult {
  lines: string[]
  relatedCount: number
  relatedIncluded: number
  truncated: boolean
}

/**
 * 构造「相关对象（一跳链接）」区段：
 * - 基于工作区链接索引，取 seedUri 的出链 / 反链对应实体；
 * - private 任务与其活动 / 私有来源不注入（当前任务自身除外）；
 * - 遵守 MAX_RELATED_ITEMS 与 MAX_RELATED_CHARS 预算，超限标记截断。
 */
async function buildRelatedContextSection(
  seedUri: string,
  workspaceId: string,
  options: {
    currentTaskId: string | null
    titleByUri: Map<string, string>
  },
): Promise<RelatedContextResult> {
  const [index, tasks, proposals, org, attachments, stages] = await Promise.all([
    readLinkIndex(),
    readTasks(),
    listProposals(),
    getWorkspaceOrg(),
    listAttachments(),
    listStage(),
  ])
  const taskMap = new Map(tasks.map((task) => [task.id, task]))
  const titleByUri = new Map(options.titleByUri)
  const projectById = new Map(org.projects.map((project) => [project.id, project]))
  for (const task of tasks) {
    const project = task.projectId !== null ? projectById.get(task.projectId) ?? null : null
    titleByUri.set(scopedTaskUri(workspaceId, task.id, project), task.title)
  }
  for (const proposal of proposals) titleByUri.set(`workingplane://workspace/${encodeURIComponent(workspaceId)}/proposal/${encodeURIComponent(proposal.id)}`, proposal.title)
  for (const project of org.projects) titleByUri.set(scopedProjectUri(workspaceId, project), project.name)
  for (const attachment of attachments) {
    titleByUri.set(
      `workingplane://workspace/${encodeURIComponent(workspaceId)}/${attachment.kind === 'research' ? 'research' : 'attachment'}/${encodeURIComponent(attachment.id)}`,
      attachment.title || attachment.filename,
    )
  }
  for (const stage of stages) {
    titleByUri.set(
      `workingplane://workspace/${encodeURIComponent(workspaceId)}/stage/${encodeURIComponent(stage.name)}`,
      stage.title,
    )
  }

  const taskVisible = (taskId: string): boolean => {
    if (options.currentTaskId !== null && taskId === options.currentTaskId) return true
    const task = taskMap.get(taskId)
    if (task === undefined) return false
    return task.visibility !== 'private'
  }
  const entityVisible = (uri: string): boolean => {
    const parsed = parseWorkingPlaneUri(uri)
    if (parsed === null || parsed.workspaceId !== workspaceId) return false
    if (parsed.kind === 'memory' || parsed.kind === 'run') return false
    if (parsed.kind === 'task') return taskMap.has(parsed.id) && taskVisible(parsed.id)
    if (parsed.kind === 'activity') return parsed.taskId !== undefined && taskVisible(parsed.taskId)
    return true
  }
  const resolveTitle = (uri: string): string => {
    const parsed = parseWorkingPlaneUri(uri)
    if (parsed === null) return '未知对象'
    if (parsed.kind === 'activity') {
      const kindLabel = parsed.activityKind === 'memo' ? '备忘录' : parsed.activityKind === 'review' ? '评论' : '提交'
      return titleByUri.get(uri) ?? `${kindLabel} ${parsed.id.slice(0, 8)}`
    }
    return titleByUri.get(uri) ?? `${parsed.kind} ${parsed.id.slice(0, 8)}`
  }

  const items: Array<{ otherUri: string; linkType: string; direction: 'outgoing' | 'incoming' }> = []
  const seen = new Set<string>()
  for (const link of index.links) {
    let otherUri: string | null = null
    let direction: 'outgoing' | 'incoming' = 'outgoing'
    if (link.fromUri === seedUri) {
      otherUri = link.toUri
      direction = 'outgoing'
    } else if (link.toUri === seedUri) {
      otherUri = link.fromUri
      direction = 'incoming'
    }
    if (otherUri === null || otherUri === seedUri) continue
    if (!entityVisible(otherUri)) continue
    const key = `${direction}|${link.linkType}|${otherUri}`
    if (seen.has(key)) continue
    seen.add(key)
    items.push({ otherUri, linkType: link.linkType, direction })
  }
  if (items.length === 0) {
    return { lines: [], relatedCount: 0, relatedIncluded: 0, truncated: false }
  }
  items.sort(
    (a, b) =>
      Number(a.direction === 'incoming') - Number(b.direction === 'incoming') ||
      a.otherUri.localeCompare(b.otherUri),
  )
  const lines = ['## 相关对象（一跳链接）']
  let used = lines[0].length + 1
  let included = 0
  let truncated = false
  for (const item of items) {
    if (included >= MAX_RELATED_ITEMS) {
      truncated = true
      break
    }
    const line = `- [${item.linkType}/${item.direction === 'outgoing' ? '出链' : '反链'}] ${resolveTitle(item.otherUri)}（${item.otherUri}）`
    if (used + line.length + 1 > MAX_RELATED_CHARS) {
      truncated = true
      break
    }
    lines.push(line)
    used += line.length + 1
    included += 1
  }
  if (truncated) {
    lines.push(`- …（相关对象已截断，共 ${items.length} 条，可用反链/链接查询查看全部）`)
  }
  return { lines, relatedCount: items.length, relatedIncluded: included, truncated }
}

/** 构造 Agent 的上下文 Prompt；`taskDirective` 为追加在末尾的角色任务指令。 */
export async function buildAgentContext(
  task: Task,
  options: { extraInstructions?: string | null; taskDirective?: string } = {},
): Promise<AgentContext> {
  const [{ workspaceId }, activity, contextMap, researchAttachments, org] = await Promise.all([
    workspaceInfo(),
    listActivity(task.id),
    rebuildContextMap(),
    listAttachments(null, 'research'),
    getWorkspaceOrg(),
  ])

  const project = org.projects.find((item) => item.id === task.projectId)
  const lines: string[] = []
  let truncated = false

  lines.push('# Working Plane 任务上下文', '')
  lines.push('## 工作区与项目', `- 工作区：${org.name}（${workspaceId}）`)
  if (project) {
    lines.push(`- 项目：${project.name}（${project.id}）`)
    if (project.description.trim()) lines.push(`- 项目说明：${project.description.trim()}`)
    if (project.overview.trim()) {
      const overview = truncate(project.overview.trim(), 4_000)
      if (overview.truncated) truncated = true
      lines.push('- 项目概览（Markdown）：', overview.text)
    }
    const branchInfo = projectBranchInfoFromProject(project)
    const branchLines = projectBranchPromptLines(branchInfo)
    if (branchLines.length > 0) {
      lines.push(...branchLines)
      try {
        const alignment = await detectGitBranchAlignment(branchInfo!)
        if (alignment.isGitRepo) {
          lines.push('## Git Branch Alignment', ...gitBranchAlignmentPromptLines(alignment))
        }
      } catch {
        // git 检测失败不阻断上下文构建。
      }
    }
  } else {
    lines.push('- 项目：未归属项目')
  }
  lines.push('')

  lines.push('## 任务卡', `- ID：${task.id}`, `- 标题：${task.title}`, `- 状态：${task.status}`)
  lines.push(`- 桶：${task.bucket}，优先级：${task.priority}，版本：v${task.version}`)
  if (task.tags.length > 0) lines.push(`- 标签：${task.tags.join('、')}`)
  if (task.blockedBy.length > 0) lines.push(`- 前置依赖：${task.blockedBy.join('、')}`)
  if (task.team.length > 0) {
    lines.push(
      `- Team：${task.team
        .map((role) => `${role.role} → ${role.assignee}（${role.kind}${role.modelId ? ` / ${role.modelId}` : ''}）`)
        .join('；')}`,
    )
  }
  lines.push('')
  lines.push('### 任务描述（Markdown）')
  lines.push(task.notes.trim() || '（无任务描述）')
  lines.push('')

  lines.push('## 当前任务协作记录', '')
  if (
    activity.memos.length === 0 &&
    activity.submissions.length === 0 &&
    activity.reviews.length === 0
  ) {
    lines.push('（暂无协作记录）', '')
  } else {
    for (const memo of activity.memos) {
      let body: string
      try {
        body = await readMemoBody(memo.id)
      } catch {
        body = memo.summary
      }
      const clipped = truncate(body.trim(), MAX_ITEM_CHARS)
      if (clipped.truncated) truncated = true
      lines.push(`### 备忘录：${memo.title}`, `- 作者：${actorLabel(memo.actor)}；时间：${memo.createdAt}`, '', clipped.text, '')
    }
    for (const submission of activity.submissions) {
      lines.push(
        `### 提交：${submission.hash}`,
        `- 作者：${actorLabel(submission.actor)}；机器：${submission.machine}；时间：${submission.createdAt}`,
        '',
        truncate(submission.note, MAX_ITEM_CHARS).text,
        '',
      )
    }
    for (const review of activity.reviews) {
      let body: string
      try {
        body = await readReviewBody(review.id)
      } catch {
        body = review.summary
      }
      const clipped = truncate(body.trim(), MAX_ITEM_CHARS)
      if (clipped.truncated) truncated = true
      lines.push(
        `### 评论（${review.rating} 分）：${actorLabel(review.actor)}`,
        `- 类型：${review.kind}；时间：${review.createdAt}`,
        '',
        clipped.text,
        '',
      )
    }
  }

  lines.push('## 上下文地图', `- 共 ${contextMap.entries.length} 条，按最近更新排序（最多列出 ${MAX_CONTEXT_ENTRIES} 条）`)
  const entries = contextMap.entries.slice(0, MAX_CONTEXT_ENTRIES)
  for (const entry of entries) {
    const own = entry.taskId === task.id ? '【当前任务】' : ''
    lines.push(`- [${entry.kind}]${own} ${entry.title} — ${entry.summary}（${entry.uri}）`)
  }
  if (contextMap.entries.length > entries.length) {
    lines.push(`- …其余 ${contextMap.entries.length - entries.length} 条未列出`)
  }
  lines.push('')

  lines.push('## Research 文档（kind=research）', '')
  let researchIncluded = 0
  if (researchAttachments.length === 0) {
    lines.push('（暂无 Research 文档）', '')
  } else {
    let remaining = MAX_RESEARCH_TOTAL_CHARS
    for (const attachment of researchAttachments) {
      lines.push(
        `### 《${attachment.title || attachment.filename}》`,
        `- 附件 ID：${attachment.id}；文件：${attachment.filename}；上传者：${attachment.uploadedBy}；时间：${attachment.createdAt}`,
        `- 摘要：${attachment.summary || '（无摘要）'}`,
        '',
      )
      if (remaining <= 0) {
        truncated = true
        lines.push('（正文因总预算耗尽未包含，请按附件 ID 读取全文）', '')
        continue
      }
      try {
        const file = await getAttachmentFile(attachment.id)
        if (!file) throw new Error('missing')
        const body = await readFile(file.path, 'utf8')
        const clipped = truncate(body.trim(), Math.min(MAX_ITEM_CHARS, remaining))
        if (clipped.truncated) truncated = true
        remaining -= clipped.text.length
        researchIncluded += 1
        lines.push(clipped.text, '')
      } catch {
        truncated = true
        lines.push('（附件正文读取失败，仅保留摘要）', '')
      }
    }
    lines.push(`（Research 共 ${researchAttachments.length} 篇，已包含正文 ${researchIncluded} 篇）`, '')
  }

  const titleByUri = new Map(contextMap.entries.map((entry) => [entry.uri, entry.title]))
  const related = await buildRelatedContextSection(
    scopedTaskUri(workspaceId, task.id, project ?? null),
    workspaceId,
    { currentTaskId: task.id, titleByUri },
  )
  if (related.lines.length > 0) {
    lines.push(...related.lines, '')
    if (related.truncated) truncated = true
  }

  const extra = options.extraInstructions?.trim()
  if (extra) {
    lines.push('## 调用方补充指令', extra, '')
  }

  lines.push(
    '## 你的任务',
    options.taskDirective?.trim() ||
      '请基于以上上下文输出一份可执行计划（Markdown），只输出计划正文，不要重复上下文原文。',
  )

  const prompt = lines.join('\n')
  return {
    prompt,
    stats: {
      taskId: task.id,
      workspaceId,
      memoCount: activity.memos.length,
      submissionCount: activity.submissions.length,
      reviewCount: activity.reviews.length,
      contextMapEntries: contextMap.entries.length,
      researchCount: researchAttachments.length,
      researchIncluded,
      relatedCount: related.relatedCount,
      relatedIncluded: related.relatedIncluded,
      truncated,
      promptChars: prompt.length,
    },
  }
}

/** 构造无任务卡的项目对话 Prompt：项目概览 + 上下文地图 + Research 文档 + 调用方补充指令。 */
export async function buildProjectChatContext(
  project: Project,
  options: { extraInstructions?: string | null; taskDirective?: string } = {},
): Promise<AgentContext> {
  const [{ workspaceId }, contextMap, researchAttachments, org] = await Promise.all([
    workspaceInfo(),
    rebuildContextMap(),
    listAttachments(null, 'research'),
    getWorkspaceOrg(),
  ])
  const lines: string[] = []
  let truncated = false
  lines.push('# Working Plane 项目对话上下文', '')
  lines.push('## 工作区与项目', `- 工作区：${org.name}（${workspaceId}）`)
  lines.push(`- 项目：${project.name}（${project.id}）`)
  if (project.description.trim()) lines.push(`- 项目说明：${project.description.trim()}`)
  if (project.overview.trim()) {
    const overview = truncate(project.overview.trim(), 6_000)
    if (overview.truncated) truncated = true
    lines.push('- 项目概览（Markdown）：', overview.text)
  }
  const branchInfo = projectBranchInfoFromProject(project)
  const branchLines = projectBranchPromptLines(branchInfo)
  if (branchLines.length > 0) {
    lines.push(...branchLines)
    try {
      const alignment = await detectGitBranchAlignment(branchInfo!)
      if (alignment.isGitRepo) {
        lines.push('## Git Branch Alignment', ...gitBranchAlignmentPromptLines(alignment))
      }
    } catch {
      // git 检测失败不阻断上下文构建。
    }
  }
  lines.push('', '（当前对话未关联任务卡；请基于项目上下文与用户消息直接回答。）', '')

  lines.push('## 上下文地图', `- 共 ${contextMap.entries.length} 条，按最近更新排序（最多列出 ${MAX_CONTEXT_ENTRIES} 条）`)
  const entries = contextMap.entries.slice(0, MAX_CONTEXT_ENTRIES)
  for (const entry of entries) {
    lines.push(`- [${entry.kind}] ${entry.title} — ${entry.summary}（${entry.uri}）`)
  }
  if (contextMap.entries.length > entries.length) {
    lines.push(`- …其余 ${contextMap.entries.length - entries.length} 条未列出`)
  }
  lines.push('')

  lines.push('## Research 文档（kind=research）', '')
  let researchIncluded = 0
  if (researchAttachments.length === 0) {
    lines.push('（暂无 Research 文档）', '')
  } else {
    let remaining = MAX_RESEARCH_TOTAL_CHARS
    for (const attachment of researchAttachments) {
      lines.push(
        `### 《${attachment.title || attachment.filename}》`,
        `- 附件 ID：${attachment.id}；文件：${attachment.filename}；上传者：${attachment.uploadedBy}；时间：${attachment.createdAt}`,
        `- 摘要：${attachment.summary || '（无摘要）'}`,
        '',
      )
      if (remaining <= 0) {
        truncated = true
        lines.push('（正文因总预算耗尽未包含，请按附件 ID 读取全文）', '')
        continue
      }
      try {
        const file = await getAttachmentFile(attachment.id)
        if (!file) throw new Error('missing')
        const body = await readFile(file.path, 'utf8')
        const clipped = truncate(body.trim(), Math.min(MAX_ITEM_CHARS, remaining))
        if (clipped.truncated) truncated = true
        remaining -= clipped.text.length
        researchIncluded += 1
        lines.push(clipped.text, '')
      } catch {
        truncated = true
        lines.push('（附件正文读取失败，仅保留摘要）', '')
      }
    }
    lines.push(`（Research 共 ${researchAttachments.length} 篇，已包含正文 ${researchIncluded} 篇）`, '')
  }

  const titleByUri = new Map(contextMap.entries.map((entry) => [entry.uri, entry.title]))
  const related = await buildRelatedContextSection(
    scopedProjectUri(workspaceId, project),
    workspaceId,
    { currentTaskId: null, titleByUri },
  )
  if (related.lines.length > 0) {
    lines.push(...related.lines, '')
    if (related.truncated) truncated = true
  }

  const extra = options.extraInstructions?.trim()
  if (extra) lines.push('## 用户消息 / 补充指令', extra, '')

  lines.push(
    '## 你的任务',
    options.taskDirective?.trim() ||
      '请直接回答用户的问题，必要时结合以上项目上下文给出可执行的建议。',
  )

  const prompt = lines.join('\n')
  return {
    prompt,
    stats: {
      taskId: `project:${project.id}`,
      workspaceId,
      memoCount: 0,
      submissionCount: 0,
      reviewCount: 0,
      contextMapEntries: contextMap.entries.length,
      researchCount: researchAttachments.length,
      researchIncluded,
      relatedCount: related.relatedCount,
      relatedIncluded: related.relatedIncluded,
      truncated,
      promptChars: prompt.length,
    },
  }
}
