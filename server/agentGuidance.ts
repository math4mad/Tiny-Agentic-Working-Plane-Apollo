/**
 * 工作区 / 项目级 Agent guidance 存储：`<workspace dataDir>/agent-guidance.json`
 * `{ workspace: AgentGuidanceEntry | null, projects: Record<projectId, AgentGuidanceEntry> }`。
 */
import { join } from 'node:path'
import {
  MAX_AGENT_GUIDANCE_HISTORY,
  appendGuidanceHistory,
  normalizeAgentGuidanceBody,
  normalizeAgentGuidanceEntry,
  normalizeAgentGuidanceScope,
  resolveEffectiveAgentGuidance,
  type AgentGuidanceEntry,
  type AgentGuidanceScope,
  type EffectiveAgentGuidance,
} from '../src/domain/agentGuidance'
import { enqueue, getDataDir, readJsonOrNull, writeTextAtomic } from './storage'
import { getWorkspaceOrg } from './workspaceOrg'

const GUIDANCE_FILE = 'agent-guidance.json'

interface GuidanceIndex {
  workspace: AgentGuidanceEntry | null
  projects: Record<string, AgentGuidanceEntry>
}

function indexPath(): string {
  return join(getDataDir(), GUIDANCE_FILE)
}

async function readIndex(): Promise<GuidanceIndex> {
  const parsed = (await readJsonOrNull(indexPath())) as {
    workspace?: unknown
    projects?: unknown
  } | null
  if (parsed === null || typeof parsed !== 'object') return { workspace: null, projects: {} }
  const workspace = normalizeAgentGuidanceEntry(parsed.workspace, 'workspace', null)
  const projects: Record<string, AgentGuidanceEntry> = {}
  if (typeof parsed.projects === 'object' && parsed.projects !== null) {
    for (const [projectId, value] of Object.entries(parsed.projects as Record<string, unknown>)) {
      const entry = normalizeAgentGuidanceEntry(value, 'project', projectId)
      if (entry !== null) projects[projectId] = { ...entry, scope: 'project', projectId }
    }
  }
  return { workspace, projects }
}

async function writeIndex(index: GuidanceIndex): Promise<void> {
  await writeTextAtomic(indexPath(), `${JSON.stringify(index, null, 2)}\n`)
}

/** 读取工作区 guidance 当前条目。 */
export async function getWorkspaceGuidance(): Promise<AgentGuidanceEntry | null> {
  return (await readIndex()).workspace
}

/** 读取项目 guidance 当前条目。 */
export async function getProjectGuidance(projectId: string): Promise<AgentGuidanceEntry | null> {
  return (await readIndex()).projects[projectId] ?? null
}

/** 解析某项目（或仅工作区）的生效 guidance。 */
export async function getEffectiveAgentGuidance(
  projectId: string | null,
): Promise<EffectiveAgentGuidance> {
  const index = await readIndex()
  const project = projectId !== null ? (index.projects[projectId] ?? null) : null
  return resolveEffectiveAgentGuidance(index.workspace, project)
}

export interface UpdateAgentGuidanceOptions {
  scope?: AgentGuidanceScope | null
  projectId?: string | null
  body: string
  updatedBy: string
  expectedVersion?: number | null
}

/** 更新工作区或项目 guidance；保留最近 20 条版本历史；支持 expectedVersion 乐观锁。 */
export async function updateAgentGuidance(
  options: UpdateAgentGuidanceOptions,
): Promise<AgentGuidanceEntry> {
  const scope = normalizeAgentGuidanceScope(options.scope)
  const body = normalizeAgentGuidanceBody(options.body)
  let projectId: string | null = null
  if (scope === 'project') {
    projectId = typeof options.projectId === 'string' ? options.projectId.trim() : ''
    if (projectId.length === 0) throw new Error('项目级 Agent guidance 需要 projectId')
    const org = await getWorkspaceOrg()
    if (!org.projects.some((project) => project.id === projectId)) {
      throw new Error('项目不存在或无权访问')
    }
  }
  return enqueue(async () => {
    const index = await readIndex()
    const current = projectId !== null ? (index.projects[projectId] ?? null) : index.workspace
    if (
      options.expectedVersion !== undefined &&
      options.expectedVersion !== null &&
      current !== null &&
      options.expectedVersion !== current.version
    ) {
      throw new Error(`Agent guidance 版本冲突：当前版本为 ${current.version}，请刷新后重试`)
    }
    const now = new Date().toISOString()
    const version = current === null ? 1 : current.version + 1
    const next: AgentGuidanceEntry = {
      scope,
      projectId,
      body,
      version,
      updatedBy: options.updatedBy,
      updatedAt: now,
      history:
        current === null
          ? []
          : appendGuidanceHistory(current.history, {
              version: current.version,
              body: current.body,
              updatedBy: current.updatedBy,
              updatedAt: current.updatedAt,
            }).slice(-MAX_AGENT_GUIDANCE_HISTORY),
    }
    if (projectId !== null) index.projects[projectId] = next
    else index.workspace = next
    await writeIndex(index)
    return next
  })
}
