/**
 * Plane 吸纳 P1-6a：项目级角色与集中权限判定领域模型。
 *
 * - ProjectMember.role：admin / contributor / commenter / guest；
 * - 工作区 owner/admin 继承项目管理员（workspace-admin）；
 * - 未出现在项目成员表中的工作区 member 按既有行为兼容回退（legacy-member，等同 contributor 能力）；
 * - 一旦用户在工作区任意项目拥有 guest 成员记录，则视为访客作用域：仅可访问被登记的项目；
 * - Agent Token 不属于项目成员表，沿用 legacy-member 能力，另外叠加 Agent scope 与 allowedProjectIds 限制。
 */
export const PROJECT_ROLES = ['admin', 'contributor', 'commenter', 'guest'] as const
export type ProjectRole = (typeof PROJECT_ROLES)[number]

export function isProjectRole(value: unknown): value is ProjectRole {
  return typeof value === 'string' && (PROJECT_ROLES as readonly string[]).includes(value)
}

export function normalizeProjectRole(value: unknown): ProjectRole {
  if (!isProjectRole(value)) {
    throw new Error('项目角色不合法（可用：admin / contributor / commenter / guest）')
  }
  return value
}

export interface ProjectMember {
  projectId: string
  userId: string
  role: ProjectRole
  createdAt: string
  createdBy: string
  updatedAt: string
}

export type WorkspaceRoleForAccess = 'owner' | 'admin' | 'member' | null

export type EffectiveProjectRole =
  | 'workspace-admin'
  | 'project-admin'
  | 'contributor'
  | 'commenter'
  | 'guest'
  | 'legacy-member'
  | null

export const PROJECT_CAPABILITIES = [
  'view_project',
  'view_task',
  'write_task',
  'comment_task',
  'review_task',
  'accept_task',
  'write_activity',
  'write_project_content',
  'write_saved_view',
  'manage_project_members',
] as const
export type ProjectCapability = (typeof PROJECT_CAPABILITIES)[number]

const CONTRIBUTOR_CAPABILITIES: readonly ProjectCapability[] = [
  'view_project',
  'view_task',
  'write_task',
  'comment_task',
  'review_task',
  'accept_task',
  'write_activity',
  'write_project_content',
  'write_saved_view',
]

const ROLE_CAPABILITIES: Record<Exclude<EffectiveProjectRole, null>, readonly ProjectCapability[]> = {
  'workspace-admin': PROJECT_CAPABILITIES,
  'project-admin': PROJECT_CAPABILITIES,
  contributor: CONTRIBUTOR_CAPABILITIES,
  commenter: ['view_project', 'view_task', 'comment_task'],
  guest: ['view_project', 'view_task'],
  'legacy-member': CONTRIBUTOR_CAPABILITIES,
}

export interface ProjectAccessSnapshot {
  userId: string | null
  workspaceRole: WorkspaceRoleForAccess
  isAgent: boolean
  memberships: Array<{ projectId: string; role: ProjectRole }>
  /** 是否存在 guest 项目成员记录（用于访客作用域隔离）。 */
  hasGuestMembership: boolean
}

export function hasProjectCapability(
  role: EffectiveProjectRole,
  capability: ProjectCapability,
): boolean {
  if (role === null) return false
  return ROLE_CAPABILITIES[role].includes(capability)
}

/**
 * 计算某主体在某项目上的有效角色。
 * - 工作区 owner/admin 继承 workspace-admin（全能力）；
 * - Agent 视为 legacy-member（另由 Agent scope / allowedProjectIds 叠加限制）；
 * - 项目成员表命中则使用显式角色；
 * - guest 作用域用户未登记的项目返回 null；
 * - 其他工作区 member 回退 legacy-member（保留旧行为）。
 */
export function resolveEffectiveProjectRole(
  snapshot: ProjectAccessSnapshot | null | undefined,
  projectId: string | null,
): EffectiveProjectRole {
  if (snapshot === null || snapshot === undefined) return 'legacy-member'
  if (snapshot.workspaceRole === 'owner' || snapshot.workspaceRole === 'admin') {
    return 'workspace-admin'
  }
  if (snapshot.isAgent) return 'legacy-member'
  if (snapshot.userId === null || snapshot.workspaceRole !== 'member') return null
  const hasProjectId = projectId !== null && projectId.trim().length > 0
  if (hasProjectId) {
    const membership = snapshot.memberships.find((item) => item.projectId === projectId)
    if (membership !== undefined) {
      return membership.role === 'admin' ? 'project-admin' : membership.role
    }
    if (snapshot.hasGuestMembership) return null
    return 'legacy-member'
  }
  // 无项目归属（工作区级视图 / 文档 / 未归属任务）：取工作区级角色聚合。
  if (snapshot.hasGuestMembership) return null
  if (snapshot.memberships.length === 0) return 'legacy-member'
  if (snapshot.memberships.some((item) => item.role === 'admin')) return 'project-admin'
  if (snapshot.memberships.some((item) => item.role === 'contributor')) return 'contributor'
  if (snapshot.memberships.some((item) => item.role === 'commenter')) return 'commenter'
  return 'guest'
}

export function canViewProject(snapshot: ProjectAccessSnapshot | null | undefined, projectId: string): boolean {
  return hasProjectCapability(resolveEffectiveProjectRole(snapshot, projectId), 'view_project')
}

export function canViewTaskProject(
  snapshot: ProjectAccessSnapshot | null | undefined,
  projectId: string | null,
): boolean {
  return hasProjectCapability(resolveEffectiveProjectRole(snapshot, projectId), 'view_task')
}

/** 项目角色能力矩阵（测试 / 文档 / 调试用）。 */
export function capabilitiesForRole(role: EffectiveProjectRole): ProjectCapability[] {
  if (role === null) return []
  return [...ROLE_CAPABILITIES[role]]
}

export function normalizeProjectMemberStored(raw: unknown): ProjectMember | null {
  if (typeof raw !== 'object' || raw === null) return null
  const item = raw as Partial<ProjectMember>
  if (typeof item.projectId !== 'string' || item.projectId.length === 0) return null
  if (typeof item.userId !== 'string' || item.userId.length === 0) return null
  if (!isProjectRole(item.role)) return null
  const createdAt =
    typeof item.createdAt === 'string' && item.createdAt.length > 0
      ? item.createdAt
      : new Date().toISOString()
  return {
    projectId: item.projectId,
    userId: item.userId,
    role: item.role,
    createdAt,
    createdBy: typeof item.createdBy === 'string' ? item.createdBy : '',
    updatedAt: typeof item.updatedAt === 'string' && item.updatedAt.length > 0 ? item.updatedAt : createdAt,
  }
}
