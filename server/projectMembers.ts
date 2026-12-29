/**
 * 项目级角色存储与集中访问控制（Plane P1-6a）：`<dataDir>/project-members.json`
 * `{ members: ProjectMember[] }`。
 *
 * - 记录 (projectId, userId) 唯一；角色 admin / contributor / commenter / guest；
 * - 工作区 owner/admin 自动继承项目管理员，不允许为其写入项目角色行；
 * - 未登记项目成员的工作区 member 按既有行为兼容回退（见 src/domain/projectAccess.ts）。
 */
import { join } from 'node:path'
import { GraphQLError } from 'graphql'
import {
  normalizeProjectMemberStored,
  normalizeProjectRole,
  resolveEffectiveProjectRole,
  hasProjectCapability,
  type EffectiveProjectRole,
  type ProjectAccessSnapshot,
  type ProjectCapability,
  type ProjectMember,
  type ProjectRole,
} from '../src/domain/projectAccess'
import type { GraphQLContext } from './context'
import { enqueue, getDataDir, readJsonOrNull, writeTextAtomic } from './storage'
import { getWorkspaceOrg } from './workspaceOrg'
import {
  getWorkspaceRecord,
  workspaceMemberRole,
  type WorkspaceRecord,
} from './workspaces'

const PROJECT_MEMBERS_FILE = 'project-members.json'

interface ProjectMembersIndex {
  members: ProjectMember[]
}

function indexPath(): string {
  return join(getDataDir(), PROJECT_MEMBERS_FILE)
}

async function readIndex(): Promise<ProjectMembersIndex> {
  const parsed = (await readJsonOrNull(indexPath())) as Partial<ProjectMembersIndex> | null
  if (parsed === null || typeof parsed !== 'object' || !Array.isArray(parsed.members)) {
    return { members: [] }
  }
  return {
    members: parsed.members
      .map(normalizeProjectMemberStored)
      .filter((member): member is ProjectMember => member !== null),
  }
}

async function writeIndex(index: ProjectMembersIndex): Promise<void> {
  await writeTextAtomic(indexPath(), `${JSON.stringify(index, null, 2)}\n`)
}

/** 列出项目成员（可按 projectId 过滤）。 */
export async function listProjectMembers(
  filter: { projectId?: string | null } = {},
): Promise<ProjectMember[]> {
  const index = await readIndex()
  const projectId =
    typeof filter.projectId === 'string' && filter.projectId.trim().length > 0
      ? filter.projectId.trim()
      : null
  return index.members
    .filter((member) => (projectId === null ? true : member.projectId === projectId))
    .sort(
      (a, b) =>
        a.projectId.localeCompare(b.projectId) || a.userId.localeCompare(b.userId),
    )
}

/** 按 (projectId, userId) 读取项目成员。 */
export async function getProjectMember(
  projectId: string,
  userId: string,
): Promise<ProjectMember | null> {
  const pid = projectId.trim()
  const uid = userId.trim()
  if (pid.length === 0 || uid.length === 0) return null
  const index = await readIndex()
  return (
    index.members.find((member) => member.projectId === pid && member.userId === uid) ?? null
  )
}

/** 新增或更新项目成员角色（upsert；校验项目 / 工作区成员 / 继承规则）。 */
export async function setProjectMember(
  input: { projectId: string; userId: string; role: string },
  actorId: string,
): Promise<ProjectMember> {
  const projectId = input.projectId.trim()
  const userId = input.userId.trim()
  const role: ProjectRole = normalizeProjectRole(input.role)
  if (projectId.length === 0) throw new Error('项目 id 不能为空')
  if (userId.length === 0) throw new Error('用户 id 不能为空')
  const org = await getWorkspaceOrg()
  if (!org.projects.some((project) => project.id === projectId)) {
    throw new Error('项目不存在或无权访问')
  }
  const record = await getWorkspaceRecord(org.workspaceId)
  if (record === null || !record.members.includes(userId)) {
    throw new Error('该用户不是工作区成员')
  }
  const wsRole = workspaceMemberRole(record, userId)
  if (wsRole === 'owner' || wsRole === 'admin') {
    throw new Error('工作区所有者或管理员自动继承项目权限，无需设置项目角色')
  }
  return enqueue(async () => {
    const index = await readIndex()
    const position = index.members.findIndex(
      (member) => member.projectId === projectId && member.userId === userId,
    )
    const now = new Date().toISOString()
    if (position >= 0) {
      const current = index.members[position]
      const updated: ProjectMember = {
        ...current,
        role,
        updatedAt: now,
      }
      index.members[position] = updated
      await writeIndex(index)
      return updated
    }
    const created: ProjectMember = {
      projectId,
      userId,
      role,
      createdAt: now,
      createdBy: actorId,
      updatedAt: now,
    }
    index.members.push(created)
    await writeIndex(index)
    return created
  })
}

/** 移除项目成员角色（返回是否实际移除）。 */
export async function removeProjectMember(projectId: string, userId: string): Promise<boolean> {
  const pid = projectId.trim()
  const uid = userId.trim()
  return enqueue(async () => {
    const index = await readIndex()
    const next = index.members.filter(
      (member) => !(member.projectId === pid && member.userId === uid),
    )
    if (next.length === index.members.length) return false
    await writeIndex({ members: next })
    return true
  })
}

/** 移除某工作区成员的关联记录（用于工作区移除成员后清理）。 */
export async function removeProjectMembershipsForUser(userId: string): Promise<void> {
  const uid = userId.trim()
  if (uid.length === 0) return
  await enqueue(async () => {
    const index = await readIndex()
    const next = index.members.filter((member) => member.userId !== uid)
    if (next.length === index.members.length) return
    await writeIndex({ members: next })
  })
}

/** 读取某主体（Human / Agent）的项目访问快照；context / resolver 共用。 */
export async function loadProjectAccessSnapshot(
  workspaceId: string,
  options: { userId: string | null; isAgent: boolean },
): Promise<ProjectAccessSnapshot> {
  const [record, index, org] = await Promise.all([
    getWorkspaceRecord(workspaceId),
    readIndex(),
    getWorkspaceOrg(),
  ])
  const userId = options.isAgent ? null : options.userId
  let workspaceRole: ProjectAccessSnapshot['workspaceRole'] = null
  if (options.isAgent) {
    workspaceRole = null
  } else if (userId !== null) {
    if (record !== null) {
      workspaceRole = workspaceMemberRole(record, userId)
    } else {
      // 测试 / 旧数据缺少 registry 记录时，context.user 已确认是成员，按 member 处理。
      workspaceRole = 'member'
    }
  }
  const ownMemberships =
    userId === null
      ? []
      : index.members
          .filter((member) => member.userId === userId)
          .map((member) => ({ projectId: member.projectId, role: member.role }))
  // 项目分支继承 main 项目的成员角色（guest / commenter / contributor / admin 随分支生效）。
  const branchChildrenByParent = new Map<string, Array<{ projectId: string; role: ProjectRole }>>()
  for (const project of org.projects) {
    if (project.kind === 'branch' && project.parentProjectId !== null) {
      const list = branchChildrenByParent.get(project.parentProjectId) ?? []
      list.push({ projectId: project.id, role: 'contributor' })
      branchChildrenByParent.set(project.parentProjectId, list)
    }
  }
  const membershipByProject = new Map<string, ProjectRole>()
  for (const membership of ownMemberships) {
    membershipByProject.set(membership.projectId, membership.role as ProjectRole)
  }
  for (const membership of ownMemberships) {
    const branchProjects = branchChildrenByParent.get(membership.projectId)
    if (branchProjects === undefined) continue
    for (const branch of branchProjects) {
      if (!membershipByProject.has(branch.projectId)) {
        membershipByProject.set(branch.projectId, membership.role as ProjectRole)
      }
    }
  }
  const memberships = [...membershipByProject.entries()].map(([projectId, role]) => ({
    projectId,
    role,
  }))
  return {
    userId,
    workspaceRole,
    isAgent: options.isAgent,
    memberships,
    hasGuestMembership: memberships.some((membership) => membership.role === 'guest'),
  }
}

/** 确保 GraphQL context 带上项目访问快照（懒加载并缓存到 context）。 */
export async function ensureProjectAccess(context: GraphQLContext): Promise<ProjectAccessSnapshot> {
  if (context.projectAccess !== undefined) return context.projectAccess
  const snapshot = await loadProjectAccessSnapshot(context.workspaceId, {
    userId: context.user?.id ?? null,
    isAgent: context.agent !== null,
  })
  context.projectAccess = snapshot
  return snapshot
}

/** 判断当前主体是否拥有某项目能力（同步版本依赖已加载 snapshot）。 */
export function hasProjectCapabilityNow(
  context: GraphQLContext,
  projectId: string | null,
  capability: ProjectCapability,
): boolean {
  const role = resolveEffectiveProjectRole(context.projectAccess, projectId)
  return hasProjectCapability(role, capability)
}

/** 要求当前主体拥有某项目能力（Agent Token 同时叠加 allowedProjectIds 限制）。 */
export async function requireProjectCapability(
  context: GraphQLContext,
  projectId: string | null,
  capability: ProjectCapability,
): Promise<EffectiveProjectRole> {
  const snapshot = await ensureProjectAccess(context)
  if (context.agent !== null && projectId !== null) {
    const allowed = context.agent.allowedProjectIds
    if (Array.isArray(allowed) && allowed.length > 0 && !allowed.includes(projectId)) {
      throw new GraphQLError('项目不存在或无权访问', { extensions: { code: 'FORBIDDEN' } })
    }
  }
  const role = resolveEffectiveProjectRole(snapshot, projectId)
  if (!hasProjectCapability(role, capability)) {
    throw new GraphQLError(`项目权限不足：需要 ${capability} 能力`, {
      extensions: { code: 'FORBIDDEN', capability, projectRole: role },
    })
  }
  return role as EffectiveProjectRole
}

/** 当前主体在某项目上的有效角色（用于查询 / 测试 / UI）。 */
export async function effectiveProjectRoleForContext(
  context: GraphQLContext,
  projectId: string | null,
): Promise<EffectiveProjectRole> {
  const snapshot = await ensureProjectAccess(context)
  return resolveEffectiveProjectRole(snapshot, projectId)
}

/** 判断某工作区成员是否可管理项目成员（工作区 owner/admin 或项目 admin）。 */
export async function canManageProjectMembers(
  record: WorkspaceRecord,
  projectId: string,
  userId: string,
): Promise<boolean> {
  const role = workspaceMemberRole(record, userId)
  if (role === 'owner' || role === 'admin') return true
  const member = await getProjectMember(projectId, userId)
  return member?.role === 'admin'
}
