/**
 * B/S 模式的 Proposals 存储：`<workspace dataDir>/proposals.json`。
 *
 * Proposal 只保存聚合元数据（title / goal / status）；任务通过 proposalId 归属，
 * 完成度由名下任务实时推导。删除提案时自动解除名下任务的 proposalId。
 */
import { join } from 'node:path'
import {
  PROPOSAL_STATUSES,
  type Proposal,
  type ProposalPatch,
  type ProposalStatus,
} from '../src/domain/proposal'
import {
  enqueue,
  getDataDir,
  readJsonOrNull,
  readTasks,
  writeTasks,
  writeTextAtomic,
} from './storage'
import { getWorkspaceOrg } from './workspaceOrg'

const INDEX_FILE = 'proposals.json'
const MAX_TITLE_LENGTH = 140
const MAX_GOAL_LENGTH = 4000

interface ProposalIndex {
  proposals: Proposal[]
}

function indexPath(): string {
  return join(getDataDir(), INDEX_FILE)
}

function isProposal(value: unknown): value is Proposal {
  if (typeof value !== 'object' || value === null) return false
  const item = value as Partial<Proposal>
  return (
    typeof item.id === 'string' &&
    typeof item.projectId === 'string' &&
    typeof item.title === 'string' &&
    (item.goal === undefined || typeof item.goal === 'string') &&
    typeof item.status === 'string' &&
    typeof item.createdAt === 'string' &&
    typeof item.updatedAt === 'string' &&
    typeof item.version === 'number'
  )
}

function normalizeProposal(proposal: Proposal): Proposal {
  const status = (PROPOSAL_STATUSES as readonly string[]).includes(proposal.status)
    ? proposal.status
    : 'drafting'
  return {
    ...proposal,
    goal: typeof proposal.goal === 'string' ? proposal.goal : '',
    status,
    version: typeof proposal.version === 'number' && proposal.version > 0 ? proposal.version : 1,
  }
}

async function readIndex(): Promise<ProposalIndex> {
  const parsed = (await readJsonOrNull(indexPath())) as Partial<ProposalIndex> | null
  if (parsed === null || typeof parsed !== 'object' || !Array.isArray(parsed.proposals)) {
    return { proposals: [] }
  }
  return {
    proposals: parsed.proposals.filter(isProposal).map(normalizeProposal),
  }
}

async function writeIndex(index: ProposalIndex): Promise<void> {
  await writeTextAtomic(indexPath(), `${JSON.stringify(index, null, 2)}\n`)
}

function validateTitle(raw: string): string {
  const title = raw.trim()
  if (title.length === 0) throw new Error('提案标题不能为空')
  if (title.length > MAX_TITLE_LENGTH) throw new Error(`提案标题不能超过 ${MAX_TITLE_LENGTH} 个字符`)
  return title
}

function validateGoal(raw: string | undefined | null): string {
  const goal = (raw ?? '').trim()
  if (goal.length > MAX_GOAL_LENGTH) throw new Error(`提案目标不能超过 ${MAX_GOAL_LENGTH} 个字符`)
  return goal
}

function validateStatus(raw: string | undefined | null, fallback: ProposalStatus): ProposalStatus {
  if (raw === undefined || raw === null) return fallback
  if (!(PROPOSAL_STATUSES as readonly string[]).includes(raw)) throw new Error('提案状态不合法')
  return raw as ProposalStatus
}

async function requireProject(projectId: string): Promise<void> {
  const org = await getWorkspaceOrg()
  if (!org.projects.some((project) => project.id === projectId)) {
    throw new Error('项目不存在或无权访问')
  }
}

/** 列出提案：可按项目过滤；按状态优先级 + 更新时间倒序排序。 */
export async function listProposals(projectId?: string | null): Promise<Proposal[]> {
  const index = await readIndex()
  return index.proposals
    .filter((proposal) => projectId === undefined || projectId === null || proposal.projectId === projectId)
    .sort((a, b) => {
      const order: Record<ProposalStatus, number> = {
        active: 0,
        drafting: 1,
        backlog: 2,
        done: 3,
        archived: 4,
      }
      return order[a.status] - order[b.status] || b.updatedAt.localeCompare(a.updatedAt)
    })
}

/** 按 id 读取提案。 */
export async function getProposal(id: string): Promise<Proposal | null> {
  const index = await readIndex()
  return index.proposals.find((proposal) => proposal.id === id) ?? null
}

/** 新建提案。 */
export async function createProposal(input: {
  projectId: string
  title: string
  goal?: string | null
  status?: ProposalStatus | null
}): Promise<Proposal> {
  const title = validateTitle(input.title)
  const goal = validateGoal(input.goal)
  const status = validateStatus(input.status, 'drafting')
  await requireProject(input.projectId)

  return enqueue(async () => {
    const now = new Date().toISOString()
    const proposal: Proposal = {
      id: crypto.randomUUID(),
      projectId: input.projectId,
      title,
      goal,
      status,
      createdAt: now,
      updatedAt: now,
      version: 1,
    }
    const index = await readIndex()
    index.proposals.push(proposal)
    await writeIndex(index)
    return proposal
  })
}

/** 更新提案（标题 / 目标 / 状态）；支持 expectedVersion 乐观锁。 */
export async function updateProposal(
  id: string,
  patch: ProposalPatch,
  options: { expectedVersion?: number } = {},
): Promise<Proposal> {
  const title = patch.title !== undefined ? validateTitle(patch.title) : undefined
  const goal = patch.goal !== undefined ? validateGoal(patch.goal) : undefined

  return enqueue(async () => {
    const index = await readIndex()
    const current = index.proposals.find((proposal) => proposal.id === id)
    if (current === undefined) throw new Error('提案不存在或已被删除')
    if (options.expectedVersion !== undefined && options.expectedVersion !== current.version) {
      throw new Error(`提案版本冲突：当前版本为 ${current.version}，请刷新后重试`)
    }
    const status = validateStatus(patch.status, current.status)
    const updated: Proposal = {
      ...current,
      title: title ?? current.title,
      goal: goal ?? current.goal,
      status,
      version: current.version + 1,
      updatedAt: new Date().toISOString(),
    }
    index.proposals = index.proposals.map((proposal) =>
      proposal.id === id ? updated : proposal,
    )
    await writeIndex(index)
    return updated
  })
}

/** 删除提案：同时把名下任务的 proposalId 置空（任务本身保留）。 */
export async function deleteProposal(id: string): Promise<void> {
  return enqueue(async () => {
    const index = await readIndex()
    if (!index.proposals.some((proposal) => proposal.id === id)) {
      throw new Error('提案不存在或已被删除')
    }
    index.proposals = index.proposals.filter((proposal) => proposal.id !== id)
    await writeIndex(index)

    const tasks = await readTasks()
    let changed = false
    const now = new Date().toISOString()
    const nextTasks = tasks.map((task) => {
      if (task.proposalId !== id) return task
      changed = true
      return { ...task, proposalId: null, version: task.version + 1, updatedAt: now }
    })
    if (changed) await writeTasks(nextTasks)
  })
}
