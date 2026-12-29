/**
 * 工作区可复用 Skills 库（Plane 吸纳 P1-3a）：`<workspace dataDir>/skills.json`
 *   { "version": 1, "skills": [Skill, ...] }
 *
 * - Skill 归属工作区，可选 projectId 限定项目（null 表示工作区级）；
 * - owner/admin（Human）与带 WORKSPACE_WRITE 的 Agent Token 可写；工作区成员与 TASKS_READ Agent 只读；
 * - 写操作经 storage.enqueue 串行 + 原子写；支持 expectedVersion 乐观锁；
 * - 审计仅记录名称 / 项目 / 启用状态 / 版本，不写 instructions 全文；
 * - 运行时只注入 Expert 绑定、已启用且适用于当前项目的 Skills。
 */
import { join } from 'node:path'
import type { ExpertWorkspaceRole } from '../src/domain/expert'
import type { Expert } from '../src/domain/expert'
import {
  EXPERT_SKILL_IDS_MAX,
  normalizeSkill,
  normalizeSkillIds,
  SKILL_DESCRIPTION_MAX,
  SKILL_INSTRUCTIONS_MAX,
  SKILL_NAME_MAX,
  type Skill,
  type SkillDraft,
  type SkillPatch,
} from '../src/domain/skill'
import { appendAuditEvent, type AuditActor } from './audit'
import {
  enqueue,
  getDataDir,
  readJsonOrNull,
  workspaceInfo,
  writeTextAtomic,
} from './storage'
import { getWorkspaceOrg } from './workspaceOrg'

const INDEX_FILE = 'skills.json'

export interface SkillActor {
  userId: string
  /** Human 工作区角色；Agent Token 统一为 'agent'（scope 已在 resolver 校验）。 */
  role: ExpertWorkspaceRole | 'agent'
  auditActor: AuditActor
}

interface SkillIndex {
  version: 1
  skills: Skill[]
}

function skillsPath(): string {
  return join(getDataDir(), INDEX_FILE)
}

function normalizeIndex(raw: unknown): SkillIndex {
  if (typeof raw !== 'object' || raw === null) return { version: 1, skills: [] }
  const record = raw as Record<string, unknown>
  const list = Array.isArray(record.skills) ? record.skills : []
  const skills: Skill[] = []
  for (const item of list) {
    const normalized = normalizeSkill(item)
    if (normalized !== null) skills.push(normalized)
  }
  return { version: 1, skills }
}

async function readIndex(): Promise<SkillIndex> {
  return normalizeIndex(await readJsonOrNull(skillsPath()))
}

async function writeIndex(skills: Skill[]): Promise<void> {
  await writeTextAtomic(
    skillsPath(),
    `${JSON.stringify({ version: 1, skills }, null, 2)}\n`,
  )
}

function assertCanWriteSkills(actor: SkillActor): void {
  if (actor.role === 'agent') return
  if (actor.role !== 'owner' && actor.role !== 'admin') {
    throw new Error('只有工作区所有者或管理员可以管理 Skills')
  }
}

function auditDetail(skill: Skill): string {
  return JSON.stringify({
    name: skill.name,
    projectId: skill.projectId,
    enabled: skill.enabled,
    version: skill.version,
  })
}

async function audit(
  actor: SkillActor,
  action: string,
  skill: Skill,
  workspaceId: string | null,
): Promise<void> {
  await appendAuditEvent({
    actor: actor.auditActor,
    action,
    targetType: 'skill',
    targetId: skill.id,
    workspaceId,
    detail: auditDetail(skill),
  })
}

function validateName(raw: unknown): string {
  if (typeof raw !== 'string') throw new Error('Skill 名称不能为空')
  const name = raw.trim()
  if (name.length === 0) throw new Error('Skill 名称不能为空')
  if (name.length > SKILL_NAME_MAX) throw new Error(`Skill 名称不能超过 ${SKILL_NAME_MAX} 个字符`)
  return name
}

function validateDescription(raw: unknown): string {
  if (raw === undefined || raw === null) return ''
  if (typeof raw !== 'string') throw new Error('Skill 描述不合法')
  const description = raw.trim()
  if (description.length > SKILL_DESCRIPTION_MAX) {
    throw new Error(`Skill 描述不能超过 ${SKILL_DESCRIPTION_MAX} 个字符`)
  }
  return description
}

function validateInstructions(raw: unknown): string {
  if (typeof raw !== 'string') throw new Error('Skill 指令不能为空')
  const instructions = raw.trim()
  if (instructions.length === 0) throw new Error('Skill 指令不能为空')
  if (instructions.length > SKILL_INSTRUCTIONS_MAX) {
    throw new Error(`Skill 指令不能超过 ${SKILL_INSTRUCTIONS_MAX} 个字符`)
  }
  return instructions
}

function validateEnabled(raw: unknown, fallback: boolean): boolean {
  if (raw === undefined || raw === null) return fallback
  if (typeof raw !== 'boolean') throw new Error('Skill 启用状态必须为布尔值')
  return raw
}

async function validateProjectId(raw: unknown): Promise<string | null> {
  if (raw === undefined || raw === null) return null
  if (typeof raw !== 'string') throw new Error('Skill 所属项目不合法')
  const projectId = raw.trim()
  if (projectId.length === 0) return null
  const org = await getWorkspaceOrg()
  if (!org.projects.some((project) => project.id === projectId)) {
    throw new Error('项目不存在或无权访问')
  }
  return projectId
}

function assertUniqueName(skills: readonly Skill[], name: string, selfId?: string): void {
  const normalized = name.trim().toLowerCase()
  const duplicate = skills.some(
    (skill) => skill.id !== selfId && skill.name.trim().toLowerCase() === normalized,
  )
  if (duplicate) throw new Error(`Skill 名称已存在：${name}`)
}

/** 列出当前工作区全部 Skills（按名称升序）。 */
export async function listSkills(): Promise<Skill[]> {
  const { skills } = await readIndex()
  return [...skills].sort(
    (a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id),
  )
}

/** 按 id 读取 Skill。 */
export async function getSkill(id: string): Promise<Skill | null> {
  const skillId = id.trim()
  if (skillId.length === 0) return null
  return (await readIndex()).skills.find((skill) => skill.id === skillId) ?? null
}

/** 按 id 列表读取 Skills（保留传入顺序，忽略缺失项）。 */
export async function getSkillsByIds(ids: readonly string[]): Promise<Skill[]> {
  const { skills } = await readIndex()
  const byId = new Map(skills.map((skill) => [skill.id, skill]))
  return normalizeSkillIds(ids)
    .map((id) => byId.get(id))
    .filter((skill): skill is Skill => skill !== undefined)
}

/** 列出适用于某项目的已启用 Skills（工作区级 + 该项目专属；projectId=null 时仅工作区级）。 */
export async function listApplicableSkills(projectId: string | null): Promise<Skill[]> {
  const skills = await listSkills()
  return skills.filter(
    (skill) =>
      skill.enabled && (skill.projectId === null || (projectId !== null && skill.projectId === projectId)),
  )
}

/** 解析 Expert 运行时实际注入的 Skills（保持 Expert.skillIds 顺序；跳过禁用/跨项目/缺失项）。 */
export async function resolveExpertSkillsForRun(
  expert: Pick<Expert, 'skillIds'> | null,
  projectId: string | null,
): Promise<Skill[]> {
  if (expert === null || expert.skillIds.length === 0) return []
  const { skills } = await readIndex()
  const byId = new Map(skills.map((skill) => [skill.id, skill]))
  const resolved: Skill[] = []
  const seen = new Set<string>()
  for (const skillId of normalizeSkillIds(expert.skillIds)) {
    if (seen.has(skillId)) continue
    seen.add(skillId)
    const skill = byId.get(skillId)
    if (skill === undefined || !skill.enabled) continue
    if (skill.projectId !== null && skill.projectId !== projectId) continue
    resolved.push(skill)
  }
  return resolved
}

/** 校验 Expert 绑定的 skillIds：必须存在、同工作区（本数据目录）、新增绑定必须为已启用 Skill。 */
export async function validateExpertSkillIds(
  raw: unknown,
  currentSkillIds: readonly string[] = [],
): Promise<string[]> {
  if (raw === undefined) return [...currentSkillIds]
  if (raw === null) return []
  if (!Array.isArray(raw) || raw.some((item) => typeof item !== 'string')) {
    throw new Error('关联 Skills 必须为字符串数组')
  }
  const ids = normalizeSkillIds(raw)
  if (ids.length > EXPERT_SKILL_IDS_MAX) {
    throw new Error(`关联 Skills 数量不能超过 ${EXPERT_SKILL_IDS_MAX} 个`)
  }
  const currentSet = new Set(currentSkillIds)
  const { skills } = await readIndex()
  const byId = new Map(skills.map((skill) => [skill.id, skill]))
  for (const skillId of ids) {
    const skill = byId.get(skillId)
    if (skill === undefined) throw new Error(`Skill 不存在或不属于当前工作区：${skillId}`)
    if (!skill.enabled && !currentSet.has(skillId)) {
      throw new Error(`Skill「${skill.name}」已停用，不能绑定到专家`)
    }
  }
  return ids
}

/** 新建 Skill（owner/admin 或 WORKSPACE_WRITE Agent）。 */
export async function createSkill(
  input: SkillDraft,
  actor: SkillActor,
  workspaceId: string,
): Promise<Skill> {
  assertCanWriteSkills(actor)
  const name = validateName(input.name)
  const description = validateDescription(input.description)
  const instructions = validateInstructions(input.instructions)
  const projectId = await validateProjectId(input.projectId)
  const enabled = validateEnabled(input.enabled, true)
  return enqueue(async () => {
    const index = await readIndex()
    assertUniqueName(index.skills, name)
    const now = new Date().toISOString()
    const skill: Skill = {
      id: crypto.randomUUID(),
      workspaceId,
      projectId,
      name,
      description,
      instructions,
      enabled,
      version: 1,
      createdBy: actor.userId,
      createdAt: now,
      updatedAt: now,
    }
    index.skills.push(skill)
    await writeIndex(index.skills)
    await audit(actor, 'skill.created', skill, workspaceId)
    return skill
  })
}

/** 更新 Skill（部分字段；支持 expectedVersion 乐观锁）。 */
export async function updateSkill(
  id: string,
  patch: SkillPatch,
  actor: SkillActor,
  workspaceId: string,
  options: { expectedVersion?: number } = {},
): Promise<Skill> {
  assertCanWriteSkills(actor)
  const name = patch.name !== undefined ? validateName(patch.name) : undefined
  const description = patch.description !== undefined ? validateDescription(patch.description) : undefined
  const instructions =
    patch.instructions !== undefined ? validateInstructions(patch.instructions) : undefined
  const projectId =
    patch.projectId !== undefined ? await validateProjectId(patch.projectId) : undefined
  const enabled =
    patch.enabled !== undefined ? validateEnabled(patch.enabled, true) : undefined
  return enqueue(async () => {
    const index = await readIndex()
    const current = index.skills.find((skill) => skill.id === id)
    if (current === undefined) throw new Error('Skill 不存在或已被删除')
    if (options.expectedVersion !== undefined && options.expectedVersion !== current.version) {
      throw new Error(`Skill 版本冲突：当前版本为 ${current.version}，请刷新后重试`)
    }
    if (name !== undefined) assertUniqueName(index.skills, name, current.id)
    const updated: Skill = {
      ...current,
      ...(name !== undefined ? { name } : {}),
      ...(description !== undefined ? { description } : {}),
      ...(instructions !== undefined ? { instructions } : {}),
      ...(projectId !== undefined ? { projectId } : {}),
      ...(enabled !== undefined ? { enabled } : {}),
      updatedAt: new Date().toISOString(),
      version: current.version + 1,
    }
    index.skills = index.skills.map((skill) => (skill.id === id ? updated : skill))
    await writeIndex(index.skills)
    await audit(actor, 'skill.updated', updated, workspaceId)
    return updated
  })
}

/** 启用/停用 Skill（相同状态幂等，不递增版本）。 */
export async function setSkillEnabled(
  id: string,
  enabled: boolean,
  actor: SkillActor,
  workspaceId: string,
  options: { expectedVersion?: number } = {},
): Promise<Skill> {
  assertCanWriteSkills(actor)
  return enqueue(async () => {
    const index = await readIndex()
    const current = index.skills.find((skill) => skill.id === id)
    if (current === undefined) throw new Error('Skill 不存在或已被删除')
    if (options.expectedVersion !== undefined && options.expectedVersion !== current.version) {
      throw new Error(`Skill 版本冲突：当前版本为 ${current.version}，请刷新后重试`)
    }
    if (current.enabled === enabled) return current
    const updated: Skill = {
      ...current,
      enabled,
      updatedAt: new Date().toISOString(),
      version: current.version + 1,
    }
    index.skills = index.skills.map((skill) => (skill.id === id ? updated : skill))
    await writeIndex(index.skills)
    await audit(actor, enabled ? 'skill.enabled' : 'skill.disabled', updated, workspaceId)
    return updated
  })
}

/** 删除 Skill（Expert.skillIds 引用由 resolver 调用 experts.removeSkillFromExperts 清理）。 */
export async function deleteSkill(
  id: string,
  actor: SkillActor,
  workspaceId: string,
): Promise<void> {
  assertCanWriteSkills(actor)
  await enqueue(async () => {
    const index = await readIndex()
    const current = index.skills.find((skill) => skill.id === id)
    if (current === undefined) throw new Error('Skill 不存在或已被删除')
    index.skills = index.skills.filter((skill) => skill.id !== id)
    await writeIndex(index.skills)
    await audit(actor, 'skill.deleted', current, workspaceId)
  })
}

/** 供运行时 / 测试读取当前工作区全部 Skills（原始记录）。 */
export async function readAllSkills(): Promise<Skill[]> {
  return (await readIndex()).skills
}

/** 当前工作区 id 辅助（用于 createdBy / workspaceId 校验）。 */
export async function currentSkillWorkspaceId(): Promise<string> {
  return (await workspaceInfo()).workspaceId
}
