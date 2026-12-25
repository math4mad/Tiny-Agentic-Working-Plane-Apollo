// FP: 集中的团队角色约束 - 任务卡上的多角色 Team 配置（plan / worker / reviewer 等）。
import type { ActorKind } from './activity'

/** 单个任务最多配置的角色数量。 */
export const MAX_TEAM_ROLES = 12

/** 预设角色名（仅作提示，允许自定义角色）。 */
export const TEAM_ROLE_SUGGESTIONS = ['plan', 'worker', 'reviewer'] as const

/** 角色名与执行者的长度上限。 */
export const MAX_ROLE_LENGTH = 32
export const MAX_ASSIGNEE_LENGTH = 80

/**
 * 任务卡上的一个 Team 角色配置。
 *
 * `kind` 区分 Human / Agent；Agent 可附带 `modelId`。
 */
export interface TeamRole {
  role: string
  assignee: string
  kind: ActorKind
  modelId: string | null
}

/** 新建或更新 Team 配置时允许提交的字段。 */
export interface TeamRoleDraft {
  role: string
  assignee: string
  kind?: ActorKind
  modelId?: string | null
}

/** 校验 Team 配置；通过返回 null，否则返回第一条错误信息。 */
export function validateTeam(team: readonly TeamRoleDraft[] | undefined): string | null {
  if (team === undefined) return null
  if (!Array.isArray(team)) return 'Team 配置必须是数组'
  if (team.length > MAX_TEAM_ROLES) return `最多配置 ${MAX_TEAM_ROLES} 个 Team 角色`

  const seen = new Set<string>()
  for (const item of team) {
    if (typeof item !== 'object' || item === null) return 'Team 角色格式不合法'
    const role = typeof item.role === 'string' ? item.role.trim() : ''
    const assignee = typeof item.assignee === 'string' ? item.assignee.trim() : ''
    if (role.length === 0) return 'Team 角色名不能为空'
    if (role.length > MAX_ROLE_LENGTH) return `角色名不能超过 ${MAX_ROLE_LENGTH} 个字符`
    if (assignee.length === 0) return `角色 ${role} 缺少执行者`
    if (assignee.length > MAX_ASSIGNEE_LENGTH) {
      return `执行者名称不能超过 ${MAX_ASSIGNEE_LENGTH} 个字符`
    }
    if (item.kind !== undefined && item.kind !== 'human' && item.kind !== 'agent') {
      return `角色 ${role} 的类型不合法`
    }
    if (item.modelId !== undefined && item.modelId !== null && typeof item.modelId !== 'string') {
      return `角色 ${role} 的模型标识不合法`
    }
    const key = role.toLowerCase()
    if (seen.has(key)) return `Team 角色重复：${role}`
    seen.add(key)
  }
  return null
}

/** 规范化 Team 配置：去空白、补默认类型与模型字段，并保持提交顺序。 */
export function normalizeTeam(team: readonly TeamRoleDraft[] | undefined): TeamRole[] {
  if (team === undefined || !Array.isArray(team)) return []
  return team.map((item) => {
    const kind: ActorKind = item.kind === 'agent' ? 'agent' : 'human'
    const modelId = kind === 'agent' && typeof item.modelId === 'string' ? item.modelId.trim() : null
    return {
      role: typeof item.role === 'string' ? item.role.trim() : '',
      assignee: typeof item.assignee === 'string' ? item.assignee.trim() : '',
      kind,
      modelId: modelId !== null && modelId.length > 0 ? modelId : null,
    }
  })
}
