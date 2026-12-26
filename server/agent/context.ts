/**
 * Agent 上下文装配：把任务卡、协作记录、上下文地图与 Research 文档拼成一份 Prompt（plan / coding / test 角色共用）。
 *
 * 数据全部来自当前工作区（由 `runWithWorkspace` 绑定），不读取工作区之外的文件；
 * 超长内容按字符预算截断并标记，避免一次请求撑爆上下文窗口。
 */
import { readFile } from 'node:fs/promises'
import type { Task } from '../../src/domain/task'
import type { Project } from '../../src/domain/workspace'
import { listActivity, readMemoBody, readReviewBody } from '../activity'
import { getAttachmentFile, listAttachments } from '../attachments'
import { rebuildContextMap } from '../contextMap'
import { workspaceInfo } from '../storage'
import { getWorkspaceOrg } from '../workspaceOrg'

/** 单条协作记录 / 单篇 Research 正文的最大字符数。 */
const MAX_ITEM_CHARS = 12_000
/** Research 正文总字符预算。 */
const MAX_RESEARCH_TOTAL_CHARS = 60_000
/** 上下文地图最多列出的条目数。 */
const MAX_CONTEXT_ENTRIES = 120

export interface AgentContextStats {
  taskId: string
  workspaceId: string
  memoCount: number
  submissionCount: number
  reviewCount: number
  contextMapEntries: number
  researchCount: number
  researchIncluded: number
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
      truncated,
      promptChars: prompt.length,
    },
  }
}
