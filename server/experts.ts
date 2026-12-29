/**
 * 工作区级专家（Assistant）配置存储、校验、权限与 CRUD 服务。
 *
 * 存储布局：`<workspace dataDir>/experts.json`
 *   { "version": 1, "experts": [Expert, ...] }
 *
 * 安全边界：
 * - 专家配置绝不能放宽模型 allowlist、角色工具白名单或审批策略；运行时以 baseRole 模板为基线做交集/收窄；
 * - 不保存任何 API Key / Token / 密钥字段；提示词仅作为附加指令（Job / skills）叠加在基础角色 instructions 之后；
 * - 按工作区 dataDir 隔离；写操作经 storage.enqueue 串行 + 原子写；支持乐观锁 expectedVersion；
 * - 创建/更新/删除/启停写入实例审计日志（只记录 action/target/简短元数据，不写提示词全文）。
 */
import { join } from 'node:path'
import type { AgentRole } from './agent/config'
import { AGENT_ROLES } from './agent/config'
import { getWorkspaceAgentPolicy, type WorkspaceAgentPolicy } from './agent/policy'
import { validateTeamModelId } from './agent/team'
import { appendAuditEvent, type AuditActor } from './audit'
import { getExpertTemplate } from './expertTemplates'
import {
  enqueue,
  getDataDir,
  getRootDir,
  readJsonOrNull,
  writeTextAtomic,
} from './storage'
import { listAllWorkspaces, getWorkspaceRecord, workspaceMemberRole } from './workspaces'
import { getWorkspaceOrg } from './workspaceOrg'
import { validateExpertSkillIds } from './skills'
import { EXPERT_SKILL_IDS_MAX, normalizeSkillIds } from '../src/domain/skill'
import {
  validateMonthlyCostBudget,
  validateMonthlyTokenBudget,
} from '../src/domain/agentBudget'
import {
  DEFAULT_EXPERT_AVATAR,
  DEFAULT_EXPERT_PERMISSIONS,
  EXPERT_APPROVAL_POLICIES,
  EXPERT_BASE_ROLES,
  EXPERT_CAN_CALL_MAX,
  EXPERT_DESCRIPTION_MAX,
  EXPERT_JOB_MAX,
  EXPERT_NAME_MAX,
  EXPERT_SKILL_MAX,
  EXPERT_SKILLS_MAX,
  EXPERT_TOOLS_MAX,
  EXPERT_WORKSPACE_ROLES,
  isExpertApprovalPolicy,
  isExpertBaseRole,
  isExpertWorkspaceRole,
  type Expert,
  type ExpertApprovalPolicy,
  type ExpertBaseRole,
  type ExpertDraft,
  type ExpertPatch,
  type ExpertPermissions,
  type ExpertWorkspaceRole,
} from '../src/domain/expert'

const INDEX_FILE = 'experts.json'

export interface ExpertActor {
  userId: string
  role: ExpertWorkspaceRole
  auditActor: AuditActor
}

export type ExpertRunActor =
  | { kind: 'human'; role: ExpertWorkspaceRole }
  | { kind: 'agent' }

function expertsPath(): string {
  return join(getDataDir(), INDEX_FILE)
}

function isStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((item) => typeof item === 'string')
}

function normalizeStringList(value: unknown, maxCount: number, maxLength: number): string[] {
  if (!Array.isArray(value)) return []
  const result: string[] = []
  const seen = new Set<string>()
  for (const raw of value) {
    if (typeof raw !== 'string') continue
    const trimmed = raw.trim()
    if (trimmed.length === 0 || trimmed.length > maxLength) continue
    const key = trimmed.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    result.push(trimmed)
    if (result.length >= maxCount) break
  }
  return result
}

function normalizePermissions(value: unknown): ExpertPermissions {
  const raw = typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {}
  const normalizeRoles = (input: unknown, fallback: ExpertWorkspaceRole[]): ExpertWorkspaceRole[] => {
    if (!Array.isArray(input)) return [...fallback]
    const roles = [...new Set(input.filter((item): item is ExpertWorkspaceRole => isExpertWorkspaceRole(item)))]
    return roles.length > 0 ? roles : [...fallback]
  }
  const editRoles = normalizeRoles(raw.editRoles, DEFAULT_EXPERT_PERMISSIONS.editRoles)
  const safeEditRoles = editRoles.some((role) => role === 'owner' || role === 'admin')
    ? editRoles
    : [...DEFAULT_EXPERT_PERMISSIONS.editRoles]
  return {
    editRoles: safeEditRoles,
    useRoles: normalizeRoles(raw.useRoles, DEFAULT_EXPERT_PERMISSIONS.useRoles),
  }
}

/** 归一化旧文件 / 损坏字段为完整 Expert；缺少关键标识返回 null。 */
export function normalizeExpertRecord(raw: unknown): Expert | null {
  if (typeof raw !== 'object' || raw === null) return null
  const item = raw as Record<string, unknown>
  if (
    typeof item.id !== 'string' ||
    item.id.trim().length === 0 ||
    typeof item.name !== 'string' ||
    !isExpertBaseRole(item.baseRole)
  ) {
    return null
  }
  const baseRole: ExpertBaseRole = item.baseRole
  const allowedTools = new Set(AGENT_ROLES[baseRole as AgentRole].tools)
  const rawTools = isStringArray(item.tools)
    ? [...new Set(item.tools.filter((tool) => allowedTools.has(tool)))]
    : [...AGENT_ROLES[baseRole as AgentRole].tools]
  const createdAt = typeof item.createdAt === 'string' ? item.createdAt : new Date(0).toISOString()
  const updatedAt = typeof item.updatedAt === 'string' ? item.updatedAt : createdAt
  const version =
    typeof item.version === 'number' && Number.isFinite(item.version) && item.version > 0
      ? Math.trunc(item.version)
      : 1
  return {
    id: item.id,
    name: item.name.trim(),
    avatar:
      typeof item.avatar === 'string' && item.avatar.trim().length > 0
        ? item.avatar.trim().slice(0, 16)
        : DEFAULT_EXPERT_AVATAR,
    description: typeof item.description === 'string' ? item.description.trim().slice(0, EXPERT_DESCRIPTION_MAX) : '',
    job: typeof item.job === 'string' ? item.job.trim() : '',
    baseRole,
    model: typeof item.model === 'string' && item.model.trim().length > 0 ? item.model.trim() : null,
    effort: typeof item.effort === 'string' && item.effort.trim().length > 0 ? item.effort.trim() : null,
    tools: rawTools,
    approvalPolicy: isExpertApprovalPolicy(item.approvalPolicy) ? item.approvalPolicy : 'inherit',
    skills: normalizeStringList(item.skills, EXPERT_SKILLS_MAX, EXPERT_SKILL_MAX),
    skillIds: normalizeSkillIds(item.skillIds).slice(0, EXPERT_SKILL_IDS_MAX),
    monthlyTokenBudget:
      typeof item.monthlyTokenBudget === 'number' &&
      Number.isFinite(item.monthlyTokenBudget) &&
      item.monthlyTokenBudget >= 0
        ? Math.trunc(item.monthlyTokenBudget)
        : null,
    monthlyCostBudgetUsd:
      typeof item.monthlyCostBudgetUsd === 'number' &&
      Number.isFinite(item.monthlyCostBudgetUsd) &&
      item.monthlyCostBudgetUsd >= 0
        ? item.monthlyCostBudgetUsd
        : null,
    defaultProjectId:
      typeof item.defaultProjectId === 'string' && item.defaultProjectId.trim().length > 0
        ? item.defaultProjectId.trim()
        : null,
    defaultWorkdir:
      typeof item.defaultWorkdir === 'string' && item.defaultWorkdir.trim().length > 0
        ? item.defaultWorkdir.trim()
        : null,
    permissions: normalizePermissions(item.permissions),
    canCallExpertIds: normalizeStringList(item.canCallExpertIds, EXPERT_CAN_CALL_MAX, 120),
    enabled: item.enabled !== false,
    templateId:
      typeof item.templateId === 'string' && item.templateId.trim().length > 0
        ? item.templateId.trim()
        : null,
    createdBy: typeof item.createdBy === 'string' ? item.createdBy : '',
    createdAt,
    updatedAt,
    version,
  }
}

interface ExpertIndex {
  version: 1
  experts: Expert[]
}

function normalizeExpertIndex(raw: unknown): ExpertIndex {
  if (typeof raw !== 'object' || raw === null) return { version: 1, experts: [] }
  const record = raw as Record<string, unknown>
  const list = Array.isArray(record.experts) ? record.experts : []
  const experts: Expert[] = []
  for (const item of list) {
    const normalized = normalizeExpertRecord(item)
    if (normalized !== null) experts.push(normalized)
  }
  return { version: 1, experts }
}

async function readIndex(): Promise<ExpertIndex> {
  return normalizeExpertIndex(await readJsonOrNull(expertsPath()))
}

async function writeIndex(experts: Expert[]): Promise<void> {
  await writeTextAtomic(
    expertsPath(),
    `${JSON.stringify({ version: 1, experts }, null, 2)}\n`,
  )
}

function sortedExperts(experts: readonly Expert[]): Expert[] {
  return [...experts].sort(
    (a, b) => b.updatedAt.localeCompare(a.updatedAt) || a.name.localeCompare(b.name),
  )
}

function auditDetail(expert: Expert): string {
  return JSON.stringify({
    name: expert.name,
    baseRole: expert.baseRole,
    enabled: expert.enabled,
    templateId: expert.templateId,
    tools: expert.tools.length,
    skillIds: expert.skillIds.length,
    monthlyTokenBudget: expert.monthlyTokenBudget,
    monthlyCostBudgetUsd: expert.monthlyCostBudgetUsd,
    version: expert.version,
  })
}

async function audit(
  actor: ExpertActor,
  action: string,
  expert: Expert,
  workspaceId: string | null,
): Promise<void> {
  await appendAuditEvent({
    actor: actor.auditActor,
    action,
    targetType: 'expert',
    targetId: expert.id,
    workspaceId,
    detail: auditDetail(expert),
  })
}

/** 当前用户在指定工作区的成员角色（用于专家权限判断）。 */
export async function resolveExpertWorkspaceRole(
  workspaceId: string,
  userId: string,
): Promise<ExpertWorkspaceRole | null> {
  const record = await getWorkspaceRecord(workspaceId)
  if (record === null) return null
  return workspaceMemberRole(record, userId)
}

/** 专家是否对某工作区角色可见/可使用。 */
export function canUseExpertByRole(expert: Expert, role: ExpertWorkspaceRole): boolean {
  return expert.enabled && expert.permissions.useRoles.includes(role)
}

/** 专家对该工作区角色是否可编辑。 */
export function canEditExpertByRole(expert: Expert, role: ExpertWorkspaceRole): boolean {
  return expert.permissions.editRoles.includes(role)
}

/** 列当前主体可见的专家：owner/admin 可见全部；member 仅可见已启用且允许 member 使用的专家。 */
export async function listExpertsForRole(role: ExpertWorkspaceRole): Promise<Expert[]> {
  const { experts } = await readIndex()
  if (role === 'owner' || role === 'admin') return sortedExperts(experts)
  return sortedExperts(experts.filter((expert) => canUseExpertByRole(expert, 'member')))
}

/** 按 id 读取可见专家；不存在或对当前角色不可见返回 null。 */
export async function getExpertForRole(
  id: string,
  role: ExpertWorkspaceRole,
): Promise<Expert | null> {
  const { experts } = await readIndex()
  const expert = experts.find((item) => item.id === id) ?? null
  if (expert === null) return null
  if (role === 'owner' || role === 'admin') return expert
  return canUseExpertByRole(expert, 'member') ? expert : null
}

/** 获取原始专家记录（仅服务端内部/运行时使用，不应用可见性过滤）。 */
export async function getExpertById(id: string): Promise<Expert | null> {
  const { experts } = await readIndex()
  return experts.find((item) => item.id === id) ?? null
}

/** 解析运行时可用专家：必须启用；Human 需在 useRoles 中，Agent 仅要求启用（受 Token/任务权限约束）。 */
export async function getUsableExpertForRun(
  id: string,
  actor: ExpertRunActor,
): Promise<Expert> {
  const expert = await getExpertById(id)
  if (expert === null) throw new Error('专家不存在或已被删除')
  if (!expert.enabled) throw new Error('专家已停用，无法用于新的运行')
  if (actor.kind === 'human' && !expert.permissions.useRoles.includes(actor.role)) {
    throw new Error('当前成员角色无权使用该专家')
  }
  return expert
}

interface ValidatedFields {
  name: string
  avatar: string
  description: string
  job: string
  baseRole: ExpertBaseRole
  model: string | null
  effort: string | null
  tools: string[]
  approvalPolicy: ExpertApprovalPolicy
  skills: string[]
  skillIds: string[]
  monthlyTokenBudget: number | null
  monthlyCostBudgetUsd: number | null
  defaultProjectId: string | null
  defaultWorkdir: string | null
  permissions: ExpertPermissions
  canCallExpertIds: string[]
  enabled: boolean
  templateId: string | null
}

function validateName(value: unknown): string {
  if (typeof value !== 'string') throw new Error('专家名称不能为空')
  const name = value.trim()
  if (name.length === 0) throw new Error('专家名称不能为空')
  if (name.length > EXPERT_NAME_MAX) throw new Error(`专家名称不能超过 ${EXPERT_NAME_MAX} 个字符`)
  return name
}

function validateBaseRole(value: unknown): ExpertBaseRole {
  if (!isExpertBaseRole(value)) {
    throw new Error(`基础角色不合法（可用：${EXPERT_BASE_ROLES.join(' / ')}）`)
  }
  return value
}

async function validateModel(
  value: unknown,
  policy: WorkspaceAgentPolicy | null,
): Promise<string | null> {
  if (value === undefined || value === null) return null
  if (typeof value !== 'string') throw new Error('模型标识必须为字符串')
  const trimmed = value.trim()
  if (trimmed.length === 0) return null
  if (trimmed.length > 120) throw new Error('专家模型标识不能超过 120 个字符')
  let normalized: string | null
  try {
    normalized = validateTeamModelId(trimmed)
  } catch (cause) {
    throw new Error(cause instanceof Error ? cause.message : String(cause))
  }
  if (normalized === null) return null
  const allowed = policy?.allowedModels ?? []
  if (allowed.length > 0 && !allowed.includes(normalized)) {
    throw new Error(`模型「${normalized}」不在工作区模型 allowlist 中`)
  }
  return normalized
}

function validateEffort(value: unknown): string | null {
  if (value === undefined || value === null) return null
  if (typeof value !== 'string') throw new Error('推理强度必须为字符串')
  const trimmed = value.trim()
  if (trimmed.length === 0) return null
  if (!/^[A-Za-z0-9_-]{1,32}$/.test(trimmed)) {
    throw new Error('推理强度只能包含 1-32 位字母、数字、下划线或连字符')
  }
  return trimmed
}

function validateTools(baseRole: ExpertBaseRole, value: unknown): string[] {
  const allowed = new Set<string>(AGENT_ROLES[baseRole as AgentRole].tools)
  if (value === undefined) return [...allowed]
  if (!isStringArray(value)) throw new Error('工具白名单必须为字符串数组')
  if (value.length > EXPERT_TOOLS_MAX) throw new Error(`工具数量不能超过 ${EXPERT_TOOLS_MAX} 个`)
  const result: string[] = []
  for (const raw of value) {
    const tool = raw.trim()
    if (tool.length === 0) continue
    if (!allowed.has(tool)) {
      throw new Error(
        `工具「${tool}」不能用于角色 ${baseRole}（该角色允许：${
          [...allowed].join(', ') || '无工具'
        }）`,
      )
    }
    if (!result.includes(tool)) result.push(tool)
  }
  return result
}

function validateApprovalPolicy(value: unknown): ExpertApprovalPolicy {
  if (value === undefined || value === null) return 'inherit'
  if (!isExpertApprovalPolicy(value)) {
    throw new Error(`审批策略不合法（可用：${EXPERT_APPROVAL_POLICIES.join(' / ')}）`)
  }
  return value
}

function validateSkills(value: unknown): string[] {
  if (value === undefined) return []
  if (!isStringArray(value)) throw new Error('技能/提示片段必须为字符串数组')
  if (value.length > EXPERT_SKILLS_MAX) throw new Error(`技能/提示片段不能超过 ${EXPERT_SKILLS_MAX} 个`)
  const result: string[] = []
  const seen = new Set<string>()
  for (const raw of value) {
    const skill = raw.trim()
    if (skill.length === 0) continue
    if (skill.length > EXPERT_SKILL_MAX) {
      throw new Error(`单条技能/提示片段不能超过 ${EXPERT_SKILL_MAX} 个字符`)
    }
    const key = skill.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    result.push(skill)
  }
  return result
}

function validatePermissions(value: unknown): ExpertPermissions {
  if (value === undefined || value === null) {
    return {
      editRoles: [...DEFAULT_EXPERT_PERMISSIONS.editRoles],
      useRoles: [...DEFAULT_EXPERT_PERMISSIONS.useRoles],
    }
  }
  if (typeof value !== 'object') throw new Error('权限配置格式不合法')
  const raw = value as Record<string, unknown>
  const parseRoles = (input: unknown, label: string): ExpertWorkspaceRole[] => {
    if (input === undefined) return []
    if (!Array.isArray(input)) throw new Error(`${label}必须为角色数组`)
    const roles = [...new Set(input.filter((item): item is ExpertWorkspaceRole => isExpertWorkspaceRole(item)))]
    if (roles.length !== input.length || input.some((item) => !isExpertWorkspaceRole(item))) {
      throw new Error(`${label}包含非法角色（可用：${EXPERT_WORKSPACE_ROLES.join(' / ')}）`)
    }
    return roles
  }
  const editRoles =
    raw.editRoles === undefined
      ? [...DEFAULT_EXPERT_PERMISSIONS.editRoles]
      : parseRoles(raw.editRoles, '可编辑角色')
  const useRoles =
    raw.useRoles === undefined
      ? [...DEFAULT_EXPERT_PERMISSIONS.useRoles]
      : parseRoles(raw.useRoles, '可使用角色')
  if (editRoles.length === 0) throw new Error('可编辑角色不能为空')
  if (useRoles.length === 0) throw new Error('可使用角色不能为空')
  if (!editRoles.some((role) => role === 'owner' || role === 'admin')) {
    throw new Error('可编辑角色至少需要包含 owner 或 admin')
  }
  return { editRoles, useRoles }
}

function validateEnabled(value: unknown, fallback: boolean): boolean {
  if (value === undefined) return fallback
  if (typeof value !== 'boolean') throw new Error('enabled 必须为布尔值')
  return value
}

async function validateProjectId(value: unknown): Promise<string | null> {
  if (value === undefined || value === null) return null
  if (typeof value !== 'string') throw new Error('默认项目必须为字符串')
  const trimmed = value.trim()
  if (trimmed.length === 0) return null
  const org = await getWorkspaceOrg()
  if (!org.projects.some((project) => project.id === trimmed)) {
    throw new Error('默认项目不存在或无权访问')
  }
  return trimmed
}

async function validateWorkdir(value: unknown): Promise<string | null> {
  if (value === undefined || value === null) return null
  if (typeof value !== 'string') throw new Error('默认工作区必须为字符串')
  const trimmed = value.trim()
  if (trimmed.length === 0) return null
  if (trimmed.length > 500) throw new Error('默认工作区路径不能超过 500 个字符')
  const roots = new Set((await listAllWorkspaces()).map((record) => record.rootDir))
  roots.add(getRootDir())
  if (!roots.has(trimmed)) {
    throw new Error('默认工作区必须是当前实例已注册的工作区目录')
  }
  return trimmed
}

function validateTemplateId(value: unknown): string | null {
  if (value === undefined || value === null) return null
  if (typeof value !== 'string') throw new Error('模板标识必须为字符串')
  const trimmed = value.trim()
  if (trimmed.length === 0) return null
  if (trimmed.length > 80) throw new Error('模板标识不能超过 80 个字符')
  if (getExpertTemplate(trimmed) === null) throw new Error(`专家模板不存在：${trimmed}`)
  return trimmed
}

function detectCycle(edges: Map<string, readonly string[]>): boolean {
  const state = new Map<string, 0 | 1 | 2>()
  const visit = (node: string): boolean => {
    const current = state.get(node) ?? 0
    if (current === 1) return true
    if (current === 2) return false
    state.set(node, 1)
    for (const next of edges.get(node) ?? []) {
      if (visit(next)) return true
    }
    state.set(node, 2)
    return false
  }
  for (const node of edges.keys()) {
    if (visit(node)) return true
  }
  return false
}

function validateCanCall(
  value: unknown,
  selfId: string,
  allExperts: readonly Expert[],
): string[] {
  if (value === undefined) return []
  if (!isStringArray(value)) throw new Error('可调用专家列表必须为字符串数组')
  const ids = [...new Set(value.map((item) => item.trim()).filter((item) => item.length > 0))]
  if (ids.length > EXPERT_CAN_CALL_MAX) {
    throw new Error(`可调用专家数量不能超过 ${EXPERT_CAN_CALL_MAX} 个`)
  }
  const existingIds = new Set(allExperts.map((expert) => expert.id))
  for (const targetId of ids) {
    if (targetId === selfId) throw new Error('专家不能调用自身')
    if (!existingIds.has(targetId)) throw new Error(`可调用的专家不存在：${targetId}`)
  }
  const edges = new Map<string, readonly string[]>()
  for (const expert of allExperts) {
    edges.set(
      expert.id,
      expert.id === selfId ? ids : expert.canCallExpertIds,
    )
  }
  edges.set(selfId, ids)
  if (detectCycle(edges)) throw new Error('可调用专家关系不能形成循环')
  return ids
}

async function validateAllFields(
  source: {
    name: unknown
    avatar?: unknown
    description?: unknown
    job: unknown
    baseRole: unknown
    model?: unknown
    effort?: unknown
    tools?: unknown
    approvalPolicy?: unknown
    skills?: unknown
    skillIds?: unknown
    monthlyTokenBudget?: unknown
    monthlyCostBudgetUsd?: unknown
    defaultProjectId?: unknown
    defaultWorkdir?: unknown
    permissions?: unknown
    canCallExpertIds?: unknown
    enabled?: unknown
    templateId?: unknown
  },
  context: {
    selfId: string
    allExperts: readonly Expert[]
    policy: WorkspaceAgentPolicy | null
    defaultEnabled: boolean
    currentSkillIds?: readonly string[]
  },
): Promise<ValidatedFields> {
  const name = validateName(source.name)
  const duplicate = context.allExperts.find(
    (expert) =>
      expert.id !== context.selfId &&
      expert.name.trim().toLowerCase() === name.toLowerCase(),
  )
  if (duplicate !== undefined) throw new Error(`专家名称已存在：${name}`)

  const avatar =
    typeof source.avatar === 'string' && source.avatar.trim().length > 0
      ? source.avatar.trim()
      : DEFAULT_EXPERT_AVATAR
  if (avatar.length > 16) throw new Error('专家头像标识不能超过 16 个字符')

  const description =
    typeof source.description === 'string' ? source.description.trim() : ''
  if (description.length > EXPERT_DESCRIPTION_MAX) {
    throw new Error(`专家简介不能超过 ${EXPERT_DESCRIPTION_MAX} 个字符`)
  }

  if (typeof source.job !== 'string') throw new Error('专家职责 Job 不能为空')
  const job = source.job.trim()
  if (job.length === 0) throw new Error('专家职责 Job 不能为空')
  if (job.length > EXPERT_JOB_MAX) throw new Error(`专家职责 Job 不能超过 ${EXPERT_JOB_MAX} 个字符`)

  const baseRole = validateBaseRole(source.baseRole)
  const model = await validateModel(source.model, context.policy)
  const effort = validateEffort(source.effort)
  const tools = validateTools(baseRole, source.tools)
  const approvalPolicy = validateApprovalPolicy(source.approvalPolicy)
  const skills = validateSkills(source.skills)
  const skillIds = await validateExpertSkillIds(
    source.skillIds,
    context.currentSkillIds ?? [],
  )
  const monthlyTokenBudget = validateMonthlyTokenBudget(source.monthlyTokenBudget)
  const monthlyCostBudgetUsd = validateMonthlyCostBudget(source.monthlyCostBudgetUsd)
  const defaultProjectId = await validateProjectId(source.defaultProjectId)
  const defaultWorkdir = await validateWorkdir(source.defaultWorkdir)
  const permissions = validatePermissions(source.permissions)
  const canCallExpertIds = validateCanCall(
    source.canCallExpertIds,
    context.selfId,
    context.allExperts,
  )
  const enabled = validateEnabled(source.enabled, context.defaultEnabled)
  const templateId = validateTemplateId(source.templateId)

  return {
    name,
    avatar,
    description,
    job,
    baseRole,
    model,
    effort,
    tools,
    approvalPolicy,
    skills,
    skillIds,
    monthlyTokenBudget,
    monthlyCostBudgetUsd,
    defaultProjectId,
    defaultWorkdir,
    permissions,
    canCallExpertIds,
    enabled,
    templateId,
  }
}

function assertCanCreate(actor: ExpertActor): void {
  if (actor.role !== 'owner' && actor.role !== 'admin') {
    throw new Error('只有工作区所有者或管理员可以创建专家')
  }
}

function assertCanEdit(expert: Expert, actor: ExpertActor): void {
  if (!canEditExpertByRole(expert, actor.role)) {
    throw new Error('没有编辑该专家的权限')
  }
}

/** 创建专家（仅 owner/admin）。 */
export async function createExpert(
  input: ExpertDraft,
  actor: ExpertActor,
  workspaceId: string,
): Promise<Expert> {
  assertCanCreate(actor)
  return enqueue(async () => {
    const index = await readIndex()
    const policy = await getWorkspaceAgentPolicy()
    const id = crypto.randomUUID()
    const now = new Date().toISOString()
    const fields = await validateAllFields(
      {
        name: input.name,
        avatar: input.avatar,
        description: input.description ?? '',
        job: input.job,
        baseRole: input.baseRole,
        model: input.model ?? null,
        effort: input.effort ?? null,
        tools: input.tools,
        approvalPolicy: input.approvalPolicy ?? 'inherit',
        skills: input.skills ?? [],
        skillIds: input.skillIds ?? [],
        monthlyTokenBudget: input.monthlyTokenBudget ?? null,
        monthlyCostBudgetUsd: input.monthlyCostBudgetUsd ?? null,
        defaultProjectId: input.defaultProjectId ?? null,
        defaultWorkdir: input.defaultWorkdir ?? null,
        permissions: input.permissions,
        canCallExpertIds: input.canCallExpertIds ?? [],
        enabled: input.enabled ?? true,
        templateId: input.templateId ?? null,
      },
      { selfId: id, allExperts: index.experts, policy, defaultEnabled: true },
    )
    const expert: Expert = {
      id,
      ...fields,
      createdBy: actor.userId,
      createdAt: now,
      updatedAt: now,
      version: 1,
    }
    index.experts.push(expert)
    await writeIndex(index.experts)
    await audit(actor, 'expert.created', expert, workspaceId)
    return expert
  })
}

/** 更新专家（需要当前角色在 editRoles 中 + 可选乐观锁 expectedVersion）。 */
export async function updateExpert(
  id: string,
  patch: ExpertPatch,
  actor: ExpertActor,
  workspaceId: string,
  options: { expectedVersion?: number } = {},
): Promise<Expert> {
  return enqueue(async () => {
    const index = await readIndex()
    const current = index.experts.find((expert) => expert.id === id)
    if (current === undefined) throw new Error('专家不存在或已被删除')
    assertCanEdit(current, actor)
    if (options.expectedVersion !== undefined && options.expectedVersion !== current.version) {
      throw new Error(`专家版本冲突：当前版本为 ${current.version}，请刷新后重试`)
    }
    const policy = await getWorkspaceAgentPolicy()
    const merged = {
      name: patch.name ?? current.name,
      avatar: patch.avatar ?? current.avatar,
      description: patch.description ?? current.description,
      job: patch.job ?? current.job,
      baseRole: patch.baseRole ?? current.baseRole,
      model: patch.model !== undefined ? patch.model : current.model,
      effort: patch.effort !== undefined ? patch.effort : current.effort,
      tools: patch.tools !== undefined ? patch.tools : current.tools,
      approvalPolicy: patch.approvalPolicy ?? current.approvalPolicy,
      skills: patch.skills !== undefined ? patch.skills : current.skills,
      skillIds: patch.skillIds !== undefined ? patch.skillIds : current.skillIds,
      monthlyTokenBudget:
        patch.monthlyTokenBudget !== undefined
          ? patch.monthlyTokenBudget
          : current.monthlyTokenBudget,
      monthlyCostBudgetUsd:
        patch.monthlyCostBudgetUsd !== undefined
          ? patch.monthlyCostBudgetUsd
          : current.monthlyCostBudgetUsd,
      defaultProjectId:
        patch.defaultProjectId !== undefined ? patch.defaultProjectId : current.defaultProjectId,
      defaultWorkdir:
        patch.defaultWorkdir !== undefined ? patch.defaultWorkdir : current.defaultWorkdir,
      permissions: patch.permissions !== undefined
        ? {
            editRoles: patch.permissions.editRoles ?? current.permissions.editRoles,
            useRoles: patch.permissions.useRoles ?? current.permissions.useRoles,
          }
        : current.permissions,
      canCallExpertIds:
        patch.canCallExpertIds !== undefined
          ? patch.canCallExpertIds
          : current.canCallExpertIds,
      enabled: patch.enabled !== undefined ? patch.enabled : current.enabled,
      templateId: patch.templateId !== undefined ? patch.templateId : current.templateId,
    }
    const fields = await validateAllFields(merged, {
      selfId: id,
      allExperts: index.experts,
      policy,
      defaultEnabled: current.enabled,
      currentSkillIds: current.skillIds,
    })
    const updated: Expert = {
      ...current,
      ...fields,
      updatedAt: new Date().toISOString(),
      version: current.version + 1,
    }
    index.experts = index.experts.map((expert) => (expert.id === id ? updated : expert))
    await writeIndex(index.experts)
    await audit(actor, 'expert.updated', updated, workspaceId)
    return updated
  })
}

/** 启用/停用专家（需要编辑权限）。 */
export async function setExpertEnabled(
  id: string,
  enabled: boolean,
  actor: ExpertActor,
  workspaceId: string,
  options: { expectedVersion?: number } = {},
): Promise<Expert> {
  return enqueue(async () => {
    const index = await readIndex()
    const current = index.experts.find((expert) => expert.id === id)
    if (current === undefined) throw new Error('专家不存在或已被删除')
    assertCanEdit(current, actor)
    if (options.expectedVersion !== undefined && options.expectedVersion !== current.version) {
      throw new Error(`专家版本冲突：当前版本为 ${current.version}，请刷新后重试`)
    }
    if (current.enabled === enabled) return current
    const updated: Expert = {
      ...current,
      enabled,
      updatedAt: new Date().toISOString(),
      version: current.version + 1,
    }
    index.experts = index.experts.map((expert) => (expert.id === id ? updated : expert))
    await writeIndex(index.experts)
    await audit(actor, enabled ? 'expert.enabled' : 'expert.disabled', updated, workspaceId)
    return updated
  })
}

/** 删除专家：同步清理其他专家 canCallExpertIds 中的引用（版本递增）。 */
export async function deleteExpert(
  id: string,
  actor: ExpertActor,
  workspaceId: string,
): Promise<void> {
  await enqueue(async () => {
    const index = await readIndex()
    const current = index.experts.find((expert) => expert.id === id)
    if (current === undefined) throw new Error('专家不存在或已被删除')
    assertCanEdit(current, actor)
    const now = new Date().toISOString()
    index.experts = index.experts
      .filter((expert) => expert.id !== id)
      .map((expert) => {
        if (!expert.canCallExpertIds.includes(id)) return expert
        return {
          ...expert,
          canCallExpertIds: expert.canCallExpertIds.filter((targetId) => targetId !== id),
          updatedAt: now,
          version: expert.version + 1,
        }
      })
    await writeIndex(index.experts)
    await audit(actor, 'expert.deleted', current, workspaceId)
  })
}

/** 供测试/工具重置专家存储（仅作用于当前工作区数据目录）。 */
export async function readAllExperts(): Promise<Expert[]> {
  return (await readIndex()).experts
}

/** 模型可用性静态检查（不发起真实计费调用）：校验 provider/model 规则与工作区 allowlist。 */
export async function checkExpertModelAvailability(model: string): Promise<{
  model: string
  available: boolean
  reason: string | null
}> {
  const trimmed = typeof model === 'string' ? model.trim() : ''
  if (trimmed.length === 0) {
    return { model: trimmed, available: false, reason: '模型标识不能为空' }
  }
  try {
    const normalized = validateTeamModelId(trimmed)
    if (normalized === null) {
      return { model: trimmed, available: false, reason: '模型标识不能为空' }
    }
    const policy = await getWorkspaceAgentPolicy()
    const allowed = policy?.allowedModels ?? []
    if (allowed.length > 0 && !allowed.includes(normalized)) {
      return { model: normalized, available: false, reason: '模型不在工作区模型 allowlist 中' }
    }
    return { model: normalized, available: true, reason: null }
  } catch (cause) {
    return {
      model: trimmed,
      available: false,
      reason: cause instanceof Error ? cause.message : String(cause),
    }
  }
}

/**
 * 删除 Skill 后清理所有专家绑定中的该 Skill id（递增专家 version）。
 * 由 deleteSkill resolver 在授权删除后调用；不单独写专家审计，避免噪音。
 */
export async function removeSkillFromExperts(skillId: string): Promise<void> {
  const targetId = skillId.trim()
  if (targetId.length === 0) return
  await enqueue(async () => {
    const index = await readIndex()
    const now = new Date().toISOString()
    let changed = false
    index.experts = index.experts.map((expert) => {
      if (!expert.skillIds.includes(targetId)) return expert
      changed = true
      return {
        ...expert,
        skillIds: expert.skillIds.filter((id) => id !== targetId),
        updatedAt: now,
        version: expert.version + 1,
      }
    })
    if (changed) await writeIndex(index.experts)
  })
}

/** 模板一键添加：按静态模板创建专家，允许覆盖名称/头像/描述/模型等（仍受全部校验）。 */
export async function addExpertFromTemplate(
  templateId: string,
  overrides: Partial<Pick<ExpertDraft, 'name' | 'avatar' | 'description' | 'model' | 'effort' | 'enabled'>>,
  actor: ExpertActor,
  workspaceId: string,
): Promise<Expert> {
  const template = getExpertTemplate(templateId)
  if (template === null) throw new Error(`专家模板不存在：${templateId}`)
  const name = overrides.name?.trim() || template.name
  return createExpert(
    {
      name,
      avatar: overrides.avatar ?? template.icon,
      description: overrides.description ?? template.description,
      job: template.job,
      baseRole: template.baseRole,
      model: overrides.model !== undefined ? overrides.model : template.model,
      effort: overrides.effort !== undefined ? overrides.effort : null,
      tools: [...template.tools],
      approvalPolicy: template.approvalPolicy,
      skills: [...template.skills],
      permissions: template.permissions,
      canCallExpertIds: [],
      enabled: overrides.enabled ?? true,
      templateId: template.id,
    },
    actor,
    workspaceId,
  )
}
