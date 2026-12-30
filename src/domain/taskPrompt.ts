/**
 * Plane P2-8：任务上下文「Copy as Agent prompt」纯函数构建器。
 *
 * - 复用任务字段 / 备注 / Memo / Submission / Acceptance / 关联文档 / 最近 Runs；
 * - 仅输出当前可见内容（调用方负责 canViewTask 与可见性过滤）；
 * - 默认 8000 字符预算，超限按 section 截断并标记 `[truncated]`；
 * - 不调用 LLM / 外部服务，纯确定性文本生成。
 */
import {
  PROJECT_BRANCH_SOURCE_OF_TRUTH_RULE,
  type ProjectBranchInfo,
} from './projectBranch'
import {
  gitBranchAlignmentPromptLines,
  type GitBranchAlignmentPromptInput,
} from './gitBranchAlignment'

export const DEFAULT_AGENT_PROMPT_MAX_CHARS = 8000

export interface AgentPromptTask {
  id: string
  title: string
  status: string
  priority: string
  bucket?: string
  notes: string
  tags: string[]
  dueDate: string | null
  projectId: string | null
  proposalId?: string | null
  estimate?: string | null
  delegate?: { kind: string; id: string; name?: string | null } | null
}

export interface AgentPromptSubmission {
  actorName: string
  createdAt: string
  hash: string
  machine: string
  note: string
  prUrl?: string | null
  commitUrl?: string | null
  branch?: string | null
}

export interface AgentPromptAcceptance {
  conclusion: string
  reviewerName: string
  createdAt: string
  commit?: string | null
  comment?: string | null
}

export interface AgentPromptMemo {
  title: string
  summary: string
  createdAt: string
}

export interface AgentPromptDoc {
  id: string
  title: string
  url?: string | null
  kind?: string | null
}

export interface AgentPromptRun {
  runId: string
  role: string
  status: string
  lifecycleState?: string | null
  model: string | null
  startedAt: string
}

export interface TaskAgentPromptInput {
  task: AgentPromptTask
  workspaceId: string
  /** 任务所属 Project Branch 元信息（main 项目为 null/undefined）。 */
  projectBranch?: ProjectBranchInfo | null
  /** 当前仓库相对 Project Branch 的 Git 对齐检测结果（可选）。 */
  gitAlignment?: GitBranchAlignmentPromptInput | null
  projectName?: string | null
  taskUrl?: string | null
  contentUrl?: string | null
  memos?: readonly AgentPromptMemo[]
  submissions?: readonly AgentPromptSubmission[]
  acceptances?: readonly AgentPromptAcceptance[]
  documents?: readonly AgentPromptDoc[]
  recentRuns?: readonly AgentPromptRun[]
  maxChars?: number
}

function clipSection(text: string, max: number): string {
  if (text.length <= max) return text
  return `${text.slice(0, Math.max(0, max - 16)).trimEnd()}\n[truncated]`
}

/** 构建面向编码 Agent 的任务 prompt（Markdown）。 */
export function buildTaskAgentPrompt(input: TaskAgentPromptInput): string {
  const maxChars =
    typeof input.maxChars === 'number' && Number.isFinite(input.maxChars) && input.maxChars > 200
      ? Math.trunc(input.maxChars)
      : DEFAULT_AGENT_PROMPT_MAX_CHARS
  const { task } = input
  const header: string[] = [
    '# Agent Task Prompt',
    '',
    '## Task',
    `- Title: ${task.title}`,
    `- Status: ${task.status} · Priority: ${task.priority}${task.bucket ? ` · Bucket: ${task.bucket}` : ''}`,
    `- Workspace: ${input.workspaceId}`,
    `- Task ID: ${task.id}`,
    `- Project: ${input.projectName ?? task.projectId ?? '(none)'}${task.projectId ? ` (${task.projectId})` : ''}`,
  ]
  if (task.proposalId) header.push(`- Proposal ID: ${task.proposalId}`)
  if (task.estimate) header.push(`- Estimate: ${task.estimate}`)
  if (task.dueDate) header.push(`- Due: ${task.dueDate}`)
  if (task.tags.length > 0) header.push(`- Tags: ${task.tags.join(', ')}`)
  if (task.delegate) {
    header.push(
      `- Delegated to: ${task.delegate.kind}:${task.delegate.name ?? task.delegate.id}`,
    )
  }
  if (input.taskUrl) header.push(`- Web URL: ${input.taskUrl}`)
  if (input.contentUrl) header.push(`- Content URL: ${input.contentUrl}`)

  const sections: string[] = [header.join('\n')]
  if (input.projectBranch) {
    const branch = input.projectBranch
    sections.push(
      [
        '## Project Branch',
        `- Project Branch: ${branch.name}（${branch.status}）`,
        `- Main Project: ${branch.mainProjectId}`,
        `- Branch Project: ${branch.branchId}`,
        `- Git Branch: ${branch.gitBranch}`,
        `- Rule: ${PROJECT_BRANCH_SOURCE_OF_TRUTH_RULE}`,
      ].join('\n'),
    )
  }
  if (input.gitAlignment) {
    sections.push(['## Git Branch Alignment', ...gitBranchAlignmentPromptLines(input.gitAlignment)].join('\n'))
  }
  if (task.notes.trim().length > 0) {
    sections.push(`## Notes / Requirements\n\n${clipSection(task.notes.trim(), 3000)}`)
  }
  if (input.documents && input.documents.length > 0) {
    const docs = input.documents.slice(0, 10).map((doc) => {
      const label = doc.kind ? `${doc.kind}: ` : ''
      return `- ${label}${doc.title}${doc.url ? ` — ${doc.url}` : ''}`
    })
    sections.push(`## Related Documents\n\n${docs.join('\n')}`)
  }
  if (input.memos && input.memos.length > 0) {
    const memos = input.memos.slice(0, 8).map(
      (memo) => `- ${memo.title} (${memo.createdAt}): ${memo.summary.slice(0, 300)}`,
    )
    sections.push(`## Recent Memos\n\n${memos.join('\n')}`)
  }
  if (input.submissions && input.submissions.length > 0) {
    const subs = input.submissions.slice(0, 8).map((sub) => {
      const links = [
        sub.prUrl ? `PR: ${sub.prUrl}` : null,
        sub.commitUrl ? `commit: ${sub.commitUrl}` : null,
        sub.branch ? `branch: ${sub.branch}` : null,
      ]
        .filter(Boolean)
        .join(' · ')
      return `- ${sub.actorName} (${sub.createdAt}) hash=${sub.hash || '—'} machine=${sub.machine || '—'}${links ? ` · ${links}` : ''}: ${sub.note.slice(0, 200)}`
    })
    sections.push(`## Recent Submissions\n\n${subs.join('\n')}`)
  }
  if (input.acceptances && input.acceptances.length > 0) {
    const acc = input.acceptances.slice(0, 5).map(
      (item) =>
        `- ${item.reviewerName} (${item.createdAt}) ${item.conclusion}${item.commit ? ` · commit ${item.commit}` : ''}${item.comment ? `: ${item.comment.slice(0, 200)}` : ''}`,
    )
    sections.push(`## Recent Acceptance / Review\n\n${acc.join('\n')}`)
  }
  if (input.recentRuns && input.recentRuns.length > 0) {
    const runs = input.recentRuns.slice(0, 5).map(
      (run) =>
        `- ${run.runId} · role=${run.role} · status=${run.lifecycleState ?? run.status}${run.model ? ` · model=${run.model}` : ''} · startedAt=${run.startedAt}`,
    )
    sections.push(`## Recent Agent Runs\n\n${runs.join('\n')}`)
  }
  sections.push(
    [
      '## Working Rules',
      '- Follow the repository task-card workflow: claim before work, write Memo/Submission evidence before moving to review; Human completes the task (Agent cannot set completed).',
      '- Do not include secrets, tokens, or private data in outputs; keep changes within the task scope and preserve existing behavior unless required.',
      '- Record verification results (tests/build) and the commit hash in the submission.',
    ].join('\n'),
  )

  const joined = `${sections.join('\n\n')}\n`
  if (joined.length <= maxChars) return joined
  return clipSection(joined, maxChars)
}
