/**
 * Proposals（提案）：把复杂任务聚合成一张总卡片。
 *
 * - Proposal 只保存 title / goal / status 等聚合元数据；
 * - 任务通过 `Task.proposalId` 归属到一张 Proposal（一个任务只归属一张提案）；
 * - 完成度 / 任务状态分布由名下任务实时推导，不在 Proposal 里重复保存计数。
 */
import type { Task } from './task'

/** 提案状态（与 Tiny-Todo workflow 的 proposal 状态对齐）。 */
export type ProposalStatus = 'backlog' | 'drafting' | 'active' | 'done' | 'archived'

/** 全部提案状态。 */
export const PROPOSAL_STATUSES = ['backlog', 'drafting', 'active', 'done', 'archived'] as const

/** 提案总卡片。 */
export interface Proposal {
  id: string
  projectId: string
  title: string
  goal: string
  status: ProposalStatus
  /** 父提案（关联卡片 / 子卡挂靠的上级提案）id；顶层提案为 null。 */
  parentId: string | null
  createdAt: string
  updatedAt: string
  version: number
}

/** 新建提案入参。 */
export interface ProposalDraft {
  projectId: string
  title: string
  goal?: string
  status?: ProposalStatus
  /** 关联到已有提案作为子卡：父提案 id（可选）。 */
  parentId?: string | null
}

/** 更新提案入参。 */
export interface ProposalPatch {
  title?: string
  goal?: string
  status?: ProposalStatus
  /** 变更父提案（关联卡片）；传 null 可解除关联。 */
  parentId?: string | null
}

/** 提案聚合进度（由名下任务实时推导）。 */
export interface ProposalProgress {
  total: number
  todo: number
  inProgress: number
  review: number
  done: number
  /** 0–100 整数百分比；没有任务时为 0。 */
  percent: number
}

/** 计算某提案下任务的聚合进度。 */
export function proposalProgress(tasks: readonly Task[]): ProposalProgress {
  let todo = 0
  let inProgress = 0
  let review = 0
  let done = 0
  for (const task of tasks) {
    // 状态优先于归属桶：completed 永远计入 done（即使任务仍在 pending 暂缓桶中），
    // 避免“先建为 Pending、完成后直接 completed”的任务被误算回 todo。
    if (task.status === 'completed') done += 1
    else if (task.status === 'in_progress') inProgress += 1
    else if (task.status === 'review') review += 1
    else todo += 1
  }
  const total = tasks.length
  return {
    total,
    todo,
    inProgress,
    review,
    done,
    percent: total === 0 ? 0 : Math.round((done / total) * 100),
  }
}

/** 看板列内的任务分组：同一 Proposal 的任务聚合为一个包络组；普通任务单独成项。 */
export interface BoardTaskGroup {
  proposalId: string | null
  tasks: Task[]
}

/**
 * 按输入顺序把一列任务分组：有 proposalId 的任务归入同一包络组（保持首次出现顺序），
 * 不属于任何提案的任务各自单独成组（proposalId 为 null）。
 */
export function groupBoardTasks(tasks: readonly Task[]): BoardTaskGroup[] {
  const groups: BoardTaskGroup[] = []
  const byProposal = new Map<string, BoardTaskGroup>()
  for (const task of tasks) {
    if (task.proposalId === null || task.proposalId.length === 0) {
      groups.push({ proposalId: null, tasks: [task] })
      continue
    }
    const existing = byProposal.get(task.proposalId)
    if (existing !== undefined) {
      existing.tasks.push(task)
    } else {
      const group: BoardTaskGroup = { proposalId: task.proposalId, tasks: [task] }
      byProposal.set(task.proposalId, group)
      groups.push(group)
    }
  }
  return groups
}

/** 提案状态展示顺序：进行中 → 草拟 → 长期计划 → 已完成 → 已归档。 */
const STATUS_ORDER: Record<ProposalStatus, number> = {
  active: 0,
  drafting: 1,
  backlog: 2,
  done: 3,
  archived: 4,
}

/** 列出提案时的排序：状态优先，其次按更新时间倒序。 */
export function sortProposals(proposals: readonly Proposal[]): Proposal[] {
  return [...proposals].sort(
    (a, b) =>
      STATUS_ORDER[a.status] - STATUS_ORDER[b.status] ||
      b.updatedAt.localeCompare(a.updatedAt),
  )
}

/** Proposals 页面分区 id：进行中 → 长期 → 所有 task 完成。 */
export type ProposalSectionId = 'in-progress' | 'long-term' | 'all-done'

/** Proposals 页面分区。 */
export interface ProposalSection {
  id: ProposalSectionId
  proposals: Proposal[]
}

/** 分区展示顺序；「进行中」默认展开，其余分区默认折叠。 */
export const PROPOSAL_SECTION_ORDER: readonly ProposalSectionId[] = [
  'in-progress',
  'long-term',
  'all-done',
]

/**
 * 判断提案归属哪个分区：
 * - 名下任务全部 completed（且至少有一个任务），或提案状态已是 done / archived → all-done；
 * - 状态为 backlog → long-term（长期）；
 * - 其余（active / drafting，含没有任务的提案）→ in-progress。
 */
export function proposalSectionId(
  proposal: Proposal,
  linkedTasks: readonly Task[],
): ProposalSectionId {
  const allTasksDone =
    linkedTasks.length > 0 && linkedTasks.every((task) => task.status === 'completed')
  if (allTasksDone || proposal.status === 'done' || proposal.status === 'archived') {
    return 'all-done'
  }
  return proposal.status === 'backlog' ? 'long-term' : 'in-progress'
}

/** 把提案按分区归类（三分区固定顺序返回，分区内沿用 sortProposals 排序）。 */
export function groupProposalsBySection(
  proposals: readonly Proposal[],
  tasksByProposal: ReadonlyMap<string, readonly Task[]>,
): ProposalSection[] {
  const buckets: Record<ProposalSectionId, Proposal[]> = {
    'in-progress': [],
    'long-term': [],
    'all-done': [],
  }
  for (const proposal of sortProposals(proposals)) {
    const linkedTasks = tasksByProposal.get(proposal.id) ?? []
    buckets[proposalSectionId(proposal, linkedTasks)].push(proposal)
  }
  return PROPOSAL_SECTION_ORDER.map((id) => ({ id, proposals: buckets[id] }))
}

/** 解析后的 Proposal URI。 */
export interface ParsedProposalUri {
  workspaceId: string
  proposalId: string
}

const PROPOSAL_URI_PATTERN = /^workingplane:\/\/workspace\/([^/?#]+)\/proposal\/([^/?#]+)$/

/**
 * 生成 Proposal 的稳定 URI：`workingplane://workspace/<workspaceId>/proposal/<proposalId>`。
 * 与 Task URI 同一协议与工作区段，便于 Human / Agent 之间互相引用与解析。
 */
export function proposalUri(workspaceId: string, proposalId: string): string {
  return `workingplane://workspace/${encodeURIComponent(workspaceId)}/proposal/${encodeURIComponent(proposalId)}`
}

/** 解析 Proposal URI；非法格式返回 null。 */
export function parseProposalUri(uri: string): ParsedProposalUri | null {
  const match = PROPOSAL_URI_PATTERN.exec(uri.trim())
  if (match === null) return null
  return {
    workspaceId: decodeURIComponent(match[1]),
    proposalId: decodeURIComponent(match[2]),
  }
}
