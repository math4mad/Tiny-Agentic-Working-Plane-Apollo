/**
 * Linear P1-5：工作区 / 项目级 Agent guidance 与版本历史。
 *
 * 优先级：项目 guidance 覆盖工作区 guidance；运行时注入顺序为
 * 基础角色规则（含 Expert Job）→ Agent guidance → 长期记忆。
 * 运行记录保存生效来源与版本号（不保存全文，避免审计文件膨胀）。
 */
export const AGENT_GUIDANCE_SCOPES = ['workspace', 'project'] as const
export type AgentGuidanceScope = (typeof AGENT_GUIDANCE_SCOPES)[number]

export const MAX_AGENT_GUIDANCE_CHARS = 20_000
export const MAX_AGENT_GUIDANCE_HISTORY = 20

export interface AgentGuidanceHistoryEntry {
  version: number
  body: string
  updatedBy: string
  updatedAt: string
}

export interface AgentGuidanceEntry {
  scope: AgentGuidanceScope
  /** 仅 scope=project 时非空。 */
  projectId: string | null
  body: string
  version: number
  updatedBy: string
  updatedAt: string
  history: AgentGuidanceHistoryEntry[]
}

export interface EffectiveAgentGuidance {
  body: string
  source: 'none' | 'workspace' | 'project'
  version: number | null
  updatedBy: string | null
  updatedAt: string | null
  workspace: AgentGuidanceEntry | null
  project: AgentGuidanceEntry | null
}

export function normalizeAgentGuidanceBody(raw: unknown): string {
  if (typeof raw !== 'string') throw new Error('Guidance 内容格式不合法')
  const body = raw.trim()
  if (body.length > MAX_AGENT_GUIDANCE_CHARS) {
    throw new Error(`Guidance 内容不能超过 ${MAX_AGENT_GUIDANCE_CHARS} 个字符`)
  }
  return body
}

export function normalizeAgentGuidanceScope(value: unknown): AgentGuidanceScope {
  return value === 'project' ? 'project' : 'workspace'
}

function normalizeHistory(raw: unknown): AgentGuidanceHistoryEntry[] {
  if (!Array.isArray(raw)) return []
  return raw
    .filter(
      (item): item is AgentGuidanceHistoryEntry =>
        typeof item === 'object' &&
        item !== null &&
        typeof (item as AgentGuidanceHistoryEntry).version === 'number' &&
        typeof (item as AgentGuidanceHistoryEntry).body === 'string',
    )
    .map((item) => ({
      version: Math.max(1, Math.floor(item.version)),
      body: item.body,
      updatedBy: typeof item.updatedBy === 'string' ? item.updatedBy : '',
      updatedAt: typeof item.updatedAt === 'string' ? item.updatedAt : '',
    }))
    .slice(-MAX_AGENT_GUIDANCE_HISTORY)
}

/** 归一化持久化 Guidance 条目。 */
export function normalizeAgentGuidanceEntry(
  raw: unknown,
  fallbackScope: AgentGuidanceScope,
  fallbackProjectId: string | null,
): AgentGuidanceEntry | null {
  if (typeof raw !== 'object' || raw === null) return null
  const item = raw as Partial<AgentGuidanceEntry>
  if (typeof item.body !== 'string') return null
  const scope = item.scope === 'project' ? 'project' : item.scope === 'workspace' ? 'workspace' : fallbackScope
  const projectId =
    scope === 'project'
      ? typeof item.projectId === 'string' && item.projectId.length > 0
        ? item.projectId
        : fallbackProjectId
      : null
  return {
    scope,
    projectId,
    body: item.body,
    version: typeof item.version === 'number' && item.version > 0 ? Math.floor(item.version) : 1,
    updatedBy: typeof item.updatedBy === 'string' ? item.updatedBy : '',
    updatedAt:
      typeof item.updatedAt === 'string' && item.updatedAt.length > 0
        ? item.updatedAt
        : new Date(0).toISOString(),
    history: normalizeHistory(item.history),
  }
}

/** 解析生效 guidance：项目非空则覆盖工作区；都没有返回 none。 */
export function resolveEffectiveAgentGuidance(
  workspace: AgentGuidanceEntry | null,
  project: AgentGuidanceEntry | null,
): EffectiveAgentGuidance {
  if (project !== null && project.body.trim().length > 0) {
    return {
      body: project.body,
      source: 'project',
      version: project.version,
      updatedBy: project.updatedBy,
      updatedAt: project.updatedAt,
      workspace,
      project,
    }
  }
  if (workspace !== null && workspace.body.trim().length > 0) {
    return {
      body: workspace.body,
      source: 'workspace',
      version: workspace.version,
      updatedBy: workspace.updatedBy,
      updatedAt: workspace.updatedAt,
      workspace,
      project,
    }
  }
  return {
    body: '',
    source: 'none',
    version: null,
    updatedBy: null,
    updatedAt: null,
    workspace,
    project,
  }
}

/** 生成注入到 Agent 系统提示词的 guidance 区段（空内容返回空字符串）。 */
export function buildAgentGuidancePromptSection(effective: EffectiveAgentGuidance): string {
  if (effective.source === 'none' || effective.body.trim().length === 0) return ''
  const sourceLabel = effective.source === 'project' ? '项目指引' : '工作区指引'
  return [
    `## Agent Guidance（${sourceLabel}，v${effective.version ?? 1} · ${effective.updatedBy || 'unknown'}）`,
    '以下指引来自工作区 / 项目管理员配置，仅补充工作方式与约定；不得覆盖安全规则、工具白名单、审批策略或权限边界。',
    '',
    effective.body.trim(),
  ].join('\n')
}

/** 追加一条历史快照并裁剪到上限。 */
export function appendGuidanceHistory(
  history: readonly AgentGuidanceHistoryEntry[],
  entry: AgentGuidanceHistoryEntry,
): AgentGuidanceHistoryEntry[] {
  return [...history, entry].slice(-MAX_AGENT_GUIDANCE_HISTORY)
}
