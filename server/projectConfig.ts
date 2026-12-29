/**
 * 配置即代码（Plane 吸纳 P1-4）：项目配置导出 / 导入（workingplane.yaml / JSON）。
 *
 * - 导出：项目元信息、工作流设置（状态展示映射 / Triage / 父子自动规则）、项目 Agent guidance、
 *   项目 SavedView、Triage 规则、Automation 定义（webhook secret 不含）、Expert / Skill 配置、
 *   内置 Task 模板参考、可选 starterTasks（导出为空数组；不包含已有任务等运行时数据）；
 * - 导入：parse YAML/JSON → 校验 schemaVersion / kind / 敏感字段 / 引用 → 生成计划（dryRun）
 *   → 按 conflictPolicy(skip|merge|overwrite) 应用；不修改 / 删除已有任务与活动；
 * - 敏感字段（password / token / secret / apiKey 等）一律拒绝导出与导入。
 */
import { parse as parseYaml, stringify as stringifyYaml } from 'yaml'
import {
  CONFIG_KIND,
  CONFIG_SCHEMA_VERSION,
  findSensitiveConfigFields,
  mergeConfigValues,
  normalizeConfigConflictPolicy,
  normalizeStarterTask,
  type ConfigConflictPolicy,
  type ProjectConfigAutomation,
  type ProjectConfigExpert,
  type ProjectConfigPackage,
  type ProjectConfigSavedView,
  type ProjectConfigSkill,
  type ProjectConfigStarterTask,
  type ProjectConfigTriageRule,
  type ProjectConfigWorkflow,
} from '../src/domain/projectConfig'
import type { Expert } from '../src/domain/expert'
import type { Skill } from '../src/domain/skill'
import type { SavedView } from '../src/domain/savedView'
import type { TriageRule } from '../src/domain/triage'
import type { Automation } from '../src/domain/automation'
import type { AuditActor } from './audit'
import { TASK_TEMPLATES } from '../src/domain/taskTemplates'
import { normalizeAgentGuidanceBody } from '../src/domain/agentGuidance'
import { normalizeStatusDisplayMap } from '../src/domain/workflowSettings'
import type { ExpertWorkspaceRole } from '../src/domain/expert'
import {
  getWorkspaceOrg,
  updateProjectDetails,
  updateProjectEstimateSystem,
  updateProjectOverview,
} from './workspaceOrg'
import {
  getProjectWorkflowSettings,
  updateProjectWorkflowSettings,
} from './workflowSettings'
import { getProjectGuidance, updateAgentGuidance } from './agentGuidance'
import { createSavedView, listSavedViews, updateSavedView } from './savedViews'
import { createTriageRule, listTriageRules, updateTriageRule } from './triage'
import { createAutomation, listAutomations, updateAutomation } from './automations'
import {
  createExpert,
  readAllExperts,
  updateExpert,
  type ExpertActor,
} from './experts'
import {
  createSkill,
  listSkills,
  updateSkill,
  type SkillActor,
} from './skills'
import { listTasks, createTask } from './tasks'
import { workspaceInfo } from './storage'

const MAX_PAYLOAD_CHARS = 1_000_000

export interface ConfigChange {
  resource: string
  key: string
  action: 'create' | 'update' | 'skip'
  reason: string | null
}

export interface ProjectConfigImportResult {
  projectId: string
  valid: boolean
  applied: boolean
  dryRun: boolean
  conflictPolicy: ConfigConflictPolicy
  changes: ConfigChange[]
  warnings: string[]
  errors: string[]
  created: number
  updated: number
  skipped: number
}

export interface ProjectConfigExportResult {
  projectId: string
  schemaVersion: number
  config: ProjectConfigPackage
  yaml: string
  json: string
}

export interface ProjectConfigImportActor {
  userId: string
  role: ExpertWorkspaceRole
  auditActor: AuditActor
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function nameKey(raw: string): string {
  return raw.trim().toLowerCase()
}

function buildWorkflowConfig(
  settings: Awaited<ReturnType<typeof getProjectWorkflowSettings>>,
): ProjectConfigWorkflow {
  return {
    triageEnabled: settings.triageEnabled,
    autoCompleteChildrenOnParentDone: settings.autoCompleteChildrenOnParentDone,
    autoCompleteParentOnAllChildrenDone: settings.autoCompleteParentOnAllChildrenDone,
    timeTrackingEnabled: settings.timeTrackingEnabled,
    statusDisplay: normalizeStatusDisplayMap(settings.statusDisplay),
  }
}

function sanitizeSavedViewFilters(raw: unknown): Record<string, unknown> {
  if (!isRecord(raw)) return {}
  // 去除不可移植的本地 id 引用（负责人 / 项目 / 提案 / 里程碑 / 周期 / 模块 / 任务类型等）。
  const portable: Record<string, unknown> = {}
  for (const key of [
    'statuses',
    'priorities',
    'buckets',
    'tag',
    'visibility',
    'due',
    'blocked',
    'query',
  ]) {
    if (raw[key] !== undefined && raw[key] !== null) portable[key] = raw[key]
  }
  return portable
}

function exportSavedView(view: SavedView): ProjectConfigSavedView {
  return {
    name: view.name,
    description: view.description,
    filters: sanitizeSavedViewFilters(view.filters),
    groupBy: view.groupBy,
    sortBy: view.sortBy,
    sortDirection: view.sortDirection,
    layout: view.layout,
    visibleFields: [...view.visibleFields],
    isShared: view.isShared,
    pinned: view.pinned,
  }
}

function exportTriageRule(rule: TriageRule, expertRef: string | null): ProjectConfigTriageRule {
  const conditions: Record<string, unknown> = { ...rule.conditions }
  const actions: Record<string, unknown> = { ...rule.actions }
  delete actions.expertId
  delete actions.expertRef
  return {
    name: rule.name,
    description: rule.description,
    enabled: rule.enabled,
    order: rule.order,
    conditions,
    actions,
    ...(expertRef !== null ? { expertRef } : {}),
  }
}

function exportAutomation(
  automation: Automation,
  expertName: (id: string | null | undefined) => string | null,
): ProjectConfigAutomation {
  const trigger: Record<string, unknown> =
    automation.trigger.type === 'webhook'
      ? { type: 'webhook', requiresSecret: true }
      : ({ ...automation.trigger } as unknown as Record<string, unknown>)
  return {
    name: automation.name,
    description: automation.description,
    enabled: automation.enabled,
    trigger,
    role: automation.role,
    expertRef: expertName(automation.expertId),
    instructions: automation.instructions,
    capabilities: { ...automation.capabilities },
  }
}

function exportExpert(expert: Expert, exportedSkillName: (id: string) => string | null): ProjectConfigExpert {
  const skillRefs = expert.skillIds
    .map((id) => exportedSkillName(id))
    .filter((name): name is string => name !== null)
  return {
    name: expert.name,
    avatar: expert.avatar,
    description: expert.description,
    job: expert.job,
    baseRole: expert.baseRole,
    model: expert.model,
    effort: expert.effort,
    tools: [...expert.tools],
    approvalPolicy: expert.approvalPolicy,
    skills: [...expert.skills],
    skillRefs,
    monthlyTokenBudget: expert.monthlyTokenBudget,
    monthlyCostBudgetUsd: expert.monthlyCostBudgetUsd,
    permissions: {
      editRoles: [...expert.permissions.editRoles],
      useRoles: [...expert.permissions.useRoles],
    },
    enabled: expert.enabled,
  }
}

function exportSkill(skill: Skill): ProjectConfigSkill {
  return {
    name: skill.name,
    description: skill.description,
    instructions: skill.instructions,
    projectScoped: skill.projectId !== null,
    enabled: skill.enabled,
  }
}

/** 导出项目配置包（不包含任务/活动等运行时数据与敏感字段）。 */
export async function exportProjectConfigPackage(
  projectId: string,
): Promise<ProjectConfigPackage> {
  const org = await getWorkspaceOrg()
  const project = org.projects.find((item) => item.id === projectId)
  if (project === undefined) throw new Error('项目不存在或无权访问')
  const [workflow, guidance, allSkills, allExperts, allViews, allRules, allAutomations] =
    await Promise.all([
      getProjectWorkflowSettings(projectId),
      getProjectGuidance(projectId),
      listSkills(),
      readAllExperts(),
      listSavedViews(projectId),
      listTriageRules(),
      listAutomations(),
    ])
  const skills = allSkills.filter(
    (skill) => skill.projectId === null || skill.projectId === projectId,
  )
  const exportedSkillIds = new Set(skills.map((skill) => skill.id))
  const exportedSkillNameById = new Map(skills.map((skill) => [skill.id, skill.name]))
  const expertNameById = new Map(allExperts.map((expert) => [expert.id, expert.name]))

  const savedViews = allViews
    .filter((view) => view.scope === 'project' && view.projectId === projectId)
    .map(exportSavedView)

  const triageRules = allRules
    .filter((rule) => {
      const condProject = rule.conditions.projectId ?? null
      const actionProject = rule.actions.projectId ?? null
      return (
        (condProject === null || condProject === projectId) &&
        (actionProject === null || actionProject === projectId)
      )
    })
    .map((rule) => {
      const conditions = { ...rule.conditions }
      if (conditions.projectId === projectId) conditions.projectId = '@project'
      const actions = { ...rule.actions }
      if (actions.projectId === projectId) actions.projectId = '@project'
      const expertRef = rule.actions.expertId
        ? (expertNameById.get(rule.actions.expertId) ?? null)
        : null
      return exportTriageRule({ ...rule, conditions, actions }, expertRef)
    })

  const automations = allAutomations
    .filter((automation) => automation.projectId === projectId)
    .map((automation) => exportAutomation(automation, (id) => (id ? (expertNameById.get(id) ?? null) : null)))
  // 导出时移除 webhook secret（automation 模型本身已剥离 secret，这里再次确保）。
  for (const automation of automations) {
    if (automation.trigger.type === 'webhook') {
      automation.trigger = { type: 'webhook', requiresSecret: true }
    }
  }

  const experts = allExperts.map((expert) =>
    exportExpert(expert, (id) =>
      exportedSkillIds.has(id) ? (exportedSkillNameById.get(id) ?? null) : null,
    ),
  )
  const exportedSkills = skills.map(exportSkill)

  const config: ProjectConfigPackage = {
    schemaVersion: CONFIG_SCHEMA_VERSION,
    kind: CONFIG_KIND,
    exportedAt: new Date().toISOString(),
    source: { projectId: project.id, projectName: project.name },
    project: {
      name: project.name,
      description: project.description,
      overview: project.overview,
      estimateSystem: project.estimateSystem,
      workflow: buildWorkflowConfig(workflow),
      agentGuidance: guidance?.body ?? '',
    },
    savedViews,
    triageRules,
    automations,
    experts,
    skills: exportedSkills,
    taskTemplates: TASK_TEMPLATES.map((template) => ({
      id: template.id,
      name: template.name,
      description: template.description,
      category: template.category,
      defaultPriority: template.defaultPriority,
      defaultTags: [...template.defaultTags],
    })),
    starterTasks: [],
  }
  const sensitive = findSensitiveConfigFields(config)
  if (sensitive.length > 0) {
    throw new Error(`配置包含敏感字段，拒绝导出：${sensitive.join(', ')}`)
  }
  return config
}

/** 导出为结构化配置 + YAML + JSON 文本。 */
export async function exportProjectConfig(projectId: string): Promise<ProjectConfigExportResult> {
  const config = await exportProjectConfigPackage(projectId)
  return {
    projectId,
    schemaVersion: CONFIG_SCHEMA_VERSION,
    config,
    yaml: stringifyYaml(config),
    json: `${JSON.stringify(config, null, 2)}\n`,
  }
}

function parsePayload(payload: string): { value: unknown; errors: string[] } {
  const text = payload.trim()
  if (text.length === 0) return { value: null, errors: ['配置内容不能为空'] }
  if (text.length > MAX_PAYLOAD_CHARS) {
    return { value: null, errors: [`配置内容不能超过 ${MAX_PAYLOAD_CHARS} 个字符`] }
  }
  const errors: string[] = []
  try {
    const parsed = text.startsWith('{') || text.startsWith('[') ? JSON.parse(text) : parseYaml(text)
    return { value: parsed as unknown, errors }
  } catch (cause) {
    errors.push(`配置解析失败：${cause instanceof Error ? cause.message : String(cause)}`)
    return { value: null, errors }
  }
}

interface ValidatedConfig {
  pkg: ProjectConfigPackage
  warnings: string[]
  errors: string[]
}

/** 校验并归一化导入配置（不写盘）；返回错误列表与可用的配置对象。 */
function validateConfigObject(raw: unknown): ValidatedConfig {
  const warnings: string[] = []
  const errors: string[] = []
  if (!isRecord(raw)) {
    return {
      pkg: null as unknown as ProjectConfigPackage,
      warnings,
      errors: ['配置根节点必须为对象'],
    }
  }
  const sensitive = findSensitiveConfigFields(raw)
  if (sensitive.length > 0) {
    errors.push(`配置包含敏感字段，拒绝导入：${sensitive.slice(0, 5).join(', ')}`)
  }
  if (raw.schemaVersion !== CONFIG_SCHEMA_VERSION) {
    errors.push(`不支持的 schemaVersion：${String(raw.schemaVersion)}（当前支持 ${CONFIG_SCHEMA_VERSION}）`)
  }
  if (raw.kind !== CONFIG_KIND) {
    errors.push(`配置 kind 不合法（应为 ${CONFIG_KIND}）`)
  }
  const projectRaw = raw.project
  if (!isRecord(projectRaw)) {
    errors.push('缺少 project 配置')
  }
  const project = isRecord(projectRaw) ? projectRaw : {}
  const workflowRaw = isRecord(project.workflow) ? project.workflow : {}
  const statusDisplay = normalizeStatusDisplayMap(workflowRaw.statusDisplay)
  const projectConfig: ProjectConfigPackage['project'] = {
    name: typeof project.name === 'string' ? project.name.trim() : '',
    description: typeof project.description === 'string' ? project.description.trim() : '',
    overview: typeof project.overview === 'string' ? project.overview : '',
    estimateSystem:
      project.estimateSystem === 'points' ||
      project.estimateSystem === 'categories' ||
      project.estimateSystem === 'time' ||
      project.estimateSystem === 'none'
        ? project.estimateSystem
        : 'none',
    workflow: {
      triageEnabled: workflowRaw.triageEnabled === true,
      autoCompleteChildrenOnParentDone: workflowRaw.autoCompleteChildrenOnParentDone === true,
      autoCompleteParentOnAllChildrenDone:
        workflowRaw.autoCompleteParentOnAllChildrenDone === true,
      timeTrackingEnabled: workflowRaw.timeTrackingEnabled === true,
      statusDisplay,
    },
    agentGuidance: typeof project.agentGuidance === 'string' ? project.agentGuidance : '',
  }

  const savedViewsRaw = Array.isArray(raw.savedViews) ? raw.savedViews : []
  if (raw.savedViews !== undefined && !Array.isArray(raw.savedViews)) {
    errors.push('savedViews 必须为数组')
  }
  const savedViews: ProjectConfigSavedView[] = []
  for (const item of savedViewsRaw) {
    if (!isRecord(item) || typeof item.name !== 'string' || item.name.trim().length === 0) {
      errors.push('savedViews 项缺少 name')
      continue
    }
    savedViews.push({
      name: item.name.trim(),
      description: typeof item.description === 'string' ? item.description : '',
      filters: sanitizeSavedViewFilters(item.filters),
      groupBy: typeof item.groupBy === 'string' ? item.groupBy : 'status',
      sortBy: typeof item.sortBy === 'string' ? item.sortBy : 'updatedAt',
      sortDirection: item.sortDirection === 'asc' ? 'asc' : 'desc',
      layout: item.layout === 'board' ? 'board' : 'list',
      visibleFields: Array.isArray(item.visibleFields)
        ? item.visibleFields.filter((field): field is string => typeof field === 'string')
        : [],
      isShared: item.isShared === true,
      pinned: item.pinned === true,
    })
  }

  const skillsRaw = Array.isArray(raw.skills) ? raw.skills : []
  if (raw.skills !== undefined && !Array.isArray(raw.skills)) errors.push('skills 必须为数组')
  const skills: ProjectConfigSkill[] = []
  for (const item of skillsRaw) {
    if (
      !isRecord(item) ||
      typeof item.name !== 'string' ||
      item.name.trim().length === 0 ||
      typeof item.instructions !== 'string' ||
      item.instructions.trim().length === 0
    ) {
      errors.push('skills 项缺少 name 或 instructions')
      continue
    }
    skills.push({
      name: item.name.trim(),
      description: typeof item.description === 'string' ? item.description : '',
      instructions: item.instructions.trim(),
      projectScoped: item.projectScoped === true,
      enabled: item.enabled !== false,
    })
  }

  const expertsRaw = Array.isArray(raw.experts) ? raw.experts : []
  if (raw.experts !== undefined && !Array.isArray(raw.experts)) errors.push('experts 必须为数组')
  const experts: ProjectConfigExpert[] = []
  for (const item of expertsRaw) {
    if (!isRecord(item) || typeof item.name !== 'string' || item.name.trim().length === 0) {
      errors.push('experts 项缺少 name')
      continue
    }
    const permissions = isRecord(item.permissions) ? item.permissions : {}
    experts.push({
      name: item.name.trim(),
      avatar: typeof item.avatar === 'string' && item.avatar.trim().length > 0 ? item.avatar.trim() : '🤖',
      description: typeof item.description === 'string' ? item.description : '',
      job: typeof item.job === 'string' ? item.job : '',
      baseRole: typeof item.baseRole === 'string' ? item.baseRole : 'coding',
      model: typeof item.model === 'string' && item.model.trim().length > 0 ? item.model.trim() : null,
      effort: typeof item.effort === 'string' && item.effort.trim().length > 0 ? item.effort.trim() : null,
      tools: Array.isArray(item.tools)
        ? item.tools.filter((tool): tool is string => typeof tool === 'string')
        : [],
      approvalPolicy:
        item.approvalPolicy === 'deny_high_risk' ? 'deny_high_risk' : 'inherit',
      skills: Array.isArray(item.skills)
        ? item.skills.filter((skill): skill is string => typeof skill === 'string')
        : [],
      skillRefs: Array.isArray(item.skillRefs)
        ? item.skillRefs.filter((skill): skill is string => typeof skill === 'string')
        : [],
      monthlyTokenBudget:
        typeof item.monthlyTokenBudget === 'number' && Number.isFinite(item.monthlyTokenBudget)
          ? Math.trunc(item.monthlyTokenBudget)
          : null,
      monthlyCostBudgetUsd:
        typeof item.monthlyCostBudgetUsd === 'number' &&
        Number.isFinite(item.monthlyCostBudgetUsd)
          ? item.monthlyCostBudgetUsd
          : null,
      permissions: {
        editRoles: Array.isArray(permissions.editRoles)
          ? permissions.editRoles.filter((role): role is string => typeof role === 'string')
          : ['owner', 'admin'],
        useRoles: Array.isArray(permissions.useRoles)
          ? permissions.useRoles.filter((role): role is string => typeof role === 'string')
          : ['owner', 'admin', 'member'],
      },
      enabled: item.enabled !== false,
    })
  }

  const triageRaw = Array.isArray(raw.triageRules) ? raw.triageRules : []
  if (raw.triageRules !== undefined && !Array.isArray(raw.triageRules)) {
    errors.push('triageRules 必须为数组')
  }
  const triageRules: ProjectConfigTriageRule[] = []
  for (const item of triageRaw) {
    if (!isRecord(item) || typeof item.name !== 'string' || item.name.trim().length === 0) {
      errors.push('triageRules 项缺少 name')
      continue
    }
    triageRules.push({
      name: item.name.trim(),
      description: typeof item.description === 'string' ? item.description : '',
      enabled: item.enabled !== false,
      order: typeof item.order === 'number' && Number.isFinite(item.order) ? Math.trunc(item.order) : 0,
      conditions: isRecord(item.conditions) ? item.conditions : {},
      actions: isRecord(item.actions) ? item.actions : {},
      ...(typeof item.expertRef === 'string' && item.expertRef.trim().length > 0
        ? { expertRef: item.expertRef.trim() }
        : {}),
    })
  }

  const automationsRaw = Array.isArray(raw.automations) ? raw.automations : []
  if (raw.automations !== undefined && !Array.isArray(raw.automations)) {
    errors.push('automations 必须为数组')
  }
  const automations: ProjectConfigAutomation[] = []
  for (const item of automationsRaw) {
    if (
      !isRecord(item) ||
      typeof item.name !== 'string' ||
      item.name.trim().length === 0 ||
      !isRecord(item.trigger) ||
      typeof item.instructions !== 'string'
    ) {
      errors.push('automations 项缺少 name / trigger / instructions')
      continue
    }
    automations.push({
      name: item.name.trim(),
      description: typeof item.description === 'string' ? item.description : '',
      enabled: item.enabled === true,
      trigger: { ...item.trigger },
      role: typeof item.role === 'string' && item.role.trim().length > 0 ? item.role.trim() : 'research',
      expertRef:
        typeof item.expertRef === 'string' && item.expertRef.trim().length > 0
          ? item.expertRef.trim()
          : null,
      instructions: item.instructions,
      capabilities: isRecord(item.capabilities) ? { ...item.capabilities } : {},
    })
  }

  const starterRaw = Array.isArray(raw.starterTasks) ? raw.starterTasks : []
  if (raw.starterTasks !== undefined && !Array.isArray(raw.starterTasks)) {
    errors.push('starterTasks 必须为数组')
  }
  const starterTasks: ProjectConfigStarterTask[] = []
  for (const item of starterRaw) {
    const normalized = normalizeStarterTask(item)
    if (normalized === null) errors.push('starterTasks 项缺少有效 title')
    else starterTasks.push(normalized)
  }

  const pkg: ProjectConfigPackage = {
    schemaVersion: CONFIG_SCHEMA_VERSION,
    kind: CONFIG_KIND,
    exportedAt: typeof raw.exportedAt === 'string' ? raw.exportedAt : new Date().toISOString(),
    source: isRecord(raw.source)
      ? {
          projectId: typeof raw.source.projectId === 'string' ? raw.source.projectId : '',
          projectName: typeof raw.source.projectName === 'string' ? raw.source.projectName : '',
        }
      : { projectId: '', projectName: '' },
    project: projectConfig,
    savedViews,
    triageRules,
    automations,
    experts,
    skills,
    taskTemplates: Array.isArray(raw.taskTemplates)
      ? (raw.taskTemplates as ProjectConfigPackage['taskTemplates'])
      : [],
    starterTasks,
  }
  return { pkg, warnings, errors }
}

function validateReferences(
  pkg: ProjectConfigPackage,
  existingSkills: readonly Skill[],
  existingExperts: readonly Expert[],
  orgProjects: Array<{ id: string }>,
): string[] {
  const errors: string[] = []
  const skillNames = new Set([
    ...existingSkills.map((skill) => nameKey(skill.name)),
    ...pkg.skills.map((skill) => nameKey(skill.name)),
  ])
  const expertNames = new Set([
    ...existingExperts.map((expert) => nameKey(expert.name)),
    ...pkg.experts.map((expert) => nameKey(expert.name)),
  ])
  for (const expert of pkg.experts) {
    for (const ref of expert.skillRefs) {
      if (!skillNames.has(nameKey(ref))) {
        errors.push(`Expert「${expert.name}」引用了不存在的 Skill：${ref}`)
      }
    }
  }
  for (const rule of pkg.triageRules) {
    if (
      typeof rule.expertRef === 'string' &&
      rule.expertRef.trim().length > 0 &&
      !expertNames.has(nameKey(rule.expertRef))
    ) {
      errors.push(`Triage 规则「${rule.name}」引用了不存在的 Expert：${rule.expertRef}`)
    }
    const projectRefs = [rule.conditions.projectId, rule.actions.projectId]
    for (const ref of projectRefs) {
      if (typeof ref === 'string' && ref !== '@project' && !orgProjects.some((p) => p.id === ref)) {
        errors.push(`Triage 规则「${rule.name}」引用了不存在的项目：${ref}`)
      }
    }
  }
  for (const automation of pkg.automations) {
    if (automation.expertRef !== null && automation.expertRef !== undefined) {
      if (!expertNames.has(nameKey(automation.expertRef))) {
        errors.push(`Automation「${automation.name}」引用了不存在的 Expert：${automation.expertRef}`)
      }
    }
    const filters = automation.trigger.filters
    if (isRecord(filters)) {
      const projectRef = filters.projectId
      if (typeof projectRef === 'string' && projectRef !== '@project' && !orgProjects.some((p) => p.id === projectRef)) {
        errors.push(`Automation「${automation.name}」引用了不存在的项目：${projectRef}`)
      }
    }
  }
  return errors
}

function decideExisting(existing: boolean, policy: ConfigConflictPolicy): 'create' | 'update' | 'skip' | null {
  if (!existing) return 'create'
  if (policy === 'skip') return 'skip'
  return 'update'
}

function policyReason(policy: ConfigConflictPolicy): string | null {
  return policy === 'skip' ? 'exists_conflict_policy_skip' : policy === 'merge' ? 'merge_existing' : 'overwrite_existing'
}

function rewriteProjectRef(value: unknown, projectId: string): unknown {
  return value === '@project' ? projectId : value
}

function sanitizeTriageConditionsForImport(
  raw: Record<string, unknown>,
  projectId: string,
): Record<string, unknown> {
  const next = { ...raw }
  if (next.projectId !== undefined) next.projectId = rewriteProjectRef(next.projectId, projectId)
  return next
}

function sanitizeTriageActionsForImport(
  raw: Record<string, unknown>,
  projectId: string,
  expertIdByRef: (ref: string) => string | null,
): Record<string, unknown> {
  const next = { ...raw }
  if (next.projectId !== undefined) next.projectId = rewriteProjectRef(next.projectId, projectId)
  const expertRef = next.expertRef
  delete next.expertRef
  if (typeof expertRef === 'string' && expertRef.trim().length > 0) {
    const resolved = expertIdByRef(expertRef.trim())
    if (resolved !== null) next.expertId = resolved
  }
  return next
}

function sanitizeTriggerForImport(
  raw: Record<string, unknown>,
  projectId: string,
): Record<string, unknown> {
  const trigger: Record<string, unknown> = { ...raw }
  if (isRecord(trigger.filters)) {
    const filters = { ...trigger.filters }
    if (filters.projectId !== undefined) {
      filters.projectId = rewriteProjectRef(filters.projectId, projectId)
    }
    trigger.filters = filters
  }
  return trigger
}

function mergeOrOverwrite(
  policy: ConfigConflictPolicy,
  existing: Record<string, unknown>,
  incoming: Record<string, unknown>,
): Record<string, unknown> {
  if (policy === 'merge') {
    return mergeConfigValues(existing, incoming) as Record<string, unknown>
  }
  return incoming
}

/** 导入项目配置（支持 dryRun 与 skip / merge / overwrite；不修改/删除已有任务与活动）。 */
export async function importProjectConfig(
  projectId: string,
  payload: string,
  options: {
    dryRun?: boolean
    conflictPolicy?: string | null
    actor: ProjectConfigImportActor
  },
): Promise<ProjectConfigImportResult> {
  const dryRun = options.dryRun === true
  const conflictPolicy = normalizeConfigConflictPolicy(options.conflictPolicy)
  const org = await getWorkspaceOrg()
  const project = org.projects.find((item) => item.id === projectId)
  if (project === undefined) throw new Error('项目不存在或无权访问')

  const emptyResult = (errors: string[], warnings: string[] = []): ProjectConfigImportResult => ({
    projectId,
    valid: false,
    applied: false,
    dryRun,
    conflictPolicy,
    changes: [],
    warnings,
    errors,
    created: 0,
    updated: 0,
    skipped: 0,
  })

  const parsed = parsePayload(payload)
  if (parsed.errors.length > 0) return emptyResult(parsed.errors)
  const validated = validateConfigObject(parsed.value)
  const existingSkills = await listSkills()
  const existingExperts = await readAllExperts()
  const referenceErrors = validated.errors.length === 0
    ? validateReferences(validated.pkg, existingSkills, existingExperts, org.projects)
    : []
  const errors = [...validated.errors, ...referenceErrors]
  if (errors.length > 0) return emptyResult(errors, validated.warnings)
  const pkg = validated.pkg
  const warnings = [...validated.warnings]

  const existingViews = (await listSavedViews(projectId)).filter(
    (view) => view.scope === 'project' && view.projectId === projectId,
  )
  const existingRules = await listTriageRules()
  const existingAutomations = await listAutomations()
  const existingTasks = await listTasks({})
  const projectTasks = existingTasks.filter((task) => task.projectId === projectId)
  const existingSkillByName = new Map(existingSkills.map((skill) => [nameKey(skill.name), skill]))
  const existingExpertByName = new Map(existingExperts.map((expert) => [nameKey(expert.name), expert]))
  const existingViewByName = new Map(existingViews.map((view) => [nameKey(view.name), view]))
  const existingRuleByName = new Map(existingRules.map((rule) => [nameKey(rule.name), rule]))
  const existingAutomationByName = new Map(
    existingAutomations.map((automation) => [nameKey(automation.name), automation]),
  )
  const taskTitleSet = new Set(projectTasks.map((task) => nameKey(task.title)))

  const changes: ConfigChange[] = []
  const currentWorkflow = await getProjectWorkflowSettings(projectId)
  const currentGuidance = await getProjectGuidance(projectId)

  // Project-level changes (project meta / workflow / guidance).
  if (conflictPolicy === 'skip') {
    changes.push({ resource: 'project', key: 'meta', action: 'skip', reason: 'exists_conflict_policy_skip' })
    changes.push({ resource: 'project', key: 'workflow', action: 'skip', reason: 'exists_conflict_policy_skip' })
    changes.push({ resource: 'project', key: 'guidance', action: 'skip', reason: 'exists_conflict_policy_skip' })
  } else {
    changes.push({
      resource: 'project',
      key: 'meta',
      action: 'update',
      reason: conflictPolicy === 'merge' ? 'fill_empty_only' : 'overwrite_existing',
    })
    changes.push({
      resource: 'project',
      key: 'workflow',
      action: 'update',
      reason: conflictPolicy === 'merge' ? 'merge_existing' : 'overwrite_existing',
    })
    const incomingGuidance = pkg.project.agentGuidance.trim()
    if (incomingGuidance.length > 0) {
      const keepExisting =
        conflictPolicy === 'merge' && (currentGuidance?.body.trim().length ?? 0) > 0
      changes.push({
        resource: 'project',
        key: 'guidance',
        action: keepExisting ? 'skip' : 'update',
        reason: keepExisting ? 'merge_existing' : conflictPolicy === 'merge' ? 'fill_empty_only' : 'overwrite_existing',
      })
    }
  }

  for (const skill of pkg.skills) {
    const existing = existingSkillByName.get(nameKey(skill.name))
    const action = decideExisting(existing !== undefined, conflictPolicy)
    if (action !== null) {
      changes.push({
        resource: 'skill',
        key: skill.name,
        action,
        reason: existing !== undefined ? policyReason(conflictPolicy) : null,
      })
    }
  }
  for (const expert of pkg.experts) {
    const existing = existingExpertByName.get(nameKey(expert.name))
    const action = decideExisting(existing !== undefined, conflictPolicy)
    if (action !== null) {
      changes.push({
        resource: 'expert',
        key: expert.name,
        action,
        reason: existing !== undefined ? policyReason(conflictPolicy) : null,
      })
    }
  }
  for (const rule of pkg.triageRules) {
    const existing = existingRuleByName.get(nameKey(rule.name))
    const action = decideExisting(existing !== undefined, conflictPolicy)
    if (action !== null) {
      changes.push({
        resource: 'triage_rule',
        key: rule.name,
        action,
        reason: existing !== undefined ? policyReason(conflictPolicy) : null,
      })
    }
  }
  for (const automation of pkg.automations) {
    if (automation.trigger.type === 'webhook') {
      warnings.push(`Automation「${automation.name}」为 webhook 触发器，配置包不包含 secret，已跳过导入`)
      changes.push({
        resource: 'automation',
        key: automation.name,
        action: 'skip',
        reason: 'webhook_secret_not_included',
      })
      continue
    }
    const existing = existingAutomationByName.get(nameKey(automation.name))
    const action = decideExisting(existing !== undefined, conflictPolicy)
    if (action !== null) {
      changes.push({
        resource: 'automation',
        key: automation.name,
        action,
        reason: existing !== undefined ? policyReason(conflictPolicy) : null,
      })
    }
  }
  for (const view of pkg.savedViews) {
    const existing = existingViewByName.get(nameKey(view.name))
    const action = decideExisting(existing !== undefined, conflictPolicy)
    if (action !== null) {
      changes.push({
        resource: 'saved_view',
        key: view.name,
        action,
        reason: existing !== undefined ? policyReason(conflictPolicy) : null,
      })
    }
  }
  for (const starter of pkg.starterTasks) {
    const exists = taskTitleSet.has(nameKey(starter.title))
    changes.push({
      resource: 'starter_task',
      key: starter.title,
      action: exists ? 'skip' : 'create',
      reason: exists ? 'runtime_task_exists_not_overwritten' : null,
    })
  }

  const count = (action: ConfigChange['action']): number =>
    changes.filter((change) => change.action === action).length
  const summarize = (valid: boolean, applied: boolean): ProjectConfigImportResult => ({
    projectId,
    valid,
    applied,
    dryRun,
    conflictPolicy,
    changes,
    warnings,
    errors: [],
    created: count('create'),
    updated: count('update'),
    skipped: count('skip'),
  })
  if (dryRun) return summarize(true, false)

  const { workspaceId } = await workspaceInfo()
  const actor = options.actor
  const expertActor: ExpertActor = {
    userId: actor.userId,
    role: actor.role,
    auditActor: actor.auditActor,
  }
  const skillActor: SkillActor = {
    userId: actor.userId,
    role: actor.role,
    auditActor: actor.auditActor,
  }

  // 1. Project meta / workflow / guidance (skip leaves existing unchanged).
  if (conflictPolicy !== 'skip') {
    const metaPatch: { name?: string; description?: string } = {}
    const overviewIncoming = pkg.project.overview
    const estimateIncoming = pkg.project.estimateSystem
    if (conflictPolicy === 'overwrite') {
      if (pkg.project.name.length > 0 && pkg.project.name !== project.name) metaPatch.name = pkg.project.name
      if (pkg.project.description !== project.description) metaPatch.description = pkg.project.description
    } else {
      if (project.name.trim().length === 0 && pkg.project.name.length > 0) metaPatch.name = pkg.project.name
      if (project.description.trim().length === 0 && pkg.project.description.length > 0) {
        metaPatch.description = pkg.project.description
      }
    }
    if (Object.keys(metaPatch).length > 0) await updateProjectDetails(projectId, metaPatch)
    const shouldApplyOverview =
      conflictPolicy === 'overwrite' || project.overview.trim().length === 0
    if (shouldApplyOverview && overviewIncoming !== project.overview) {
      await updateProjectOverview(projectId, overviewIncoming)
    }
    const shouldApplyEstimate =
      conflictPolicy === 'overwrite' || project.estimateSystem === 'none'
    if (shouldApplyEstimate && estimateIncoming !== project.estimateSystem) {
      await updateProjectEstimateSystem(projectId, estimateIncoming)
    }
    // Workflow settings are always applied for merge/overwrite (merge only unions status/fields via imported values).
    const mergedWorkflow =
      conflictPolicy === 'merge'
        ? {
            ...buildWorkflowConfig(currentWorkflow),
            ...pkg.project.workflow,
            statusDisplay: pkg.project.workflow.statusDisplay,
          }
        : pkg.project.workflow
    await updateProjectWorkflowSettings(projectId, {
      triageEnabled: mergedWorkflow.triageEnabled,
      autoCompleteChildrenOnParentDone: mergedWorkflow.autoCompleteChildrenOnParentDone,
      autoCompleteParentOnAllChildrenDone: mergedWorkflow.autoCompleteParentOnAllChildrenDone,
      timeTrackingEnabled: mergedWorkflow.timeTrackingEnabled,
      statusDisplay: mergedWorkflow.statusDisplay,
    })
    const guidanceAction = changes.find(
      (change) => change.resource === 'project' && change.key === 'guidance',
    )
    if (guidanceAction?.action === 'update') {
      const body = normalizeAgentGuidanceBody(pkg.project.agentGuidance)
      if (body.length > 0) {
        await updateAgentGuidance({
          scope: 'project',
          projectId,
          body,
          updatedBy: actor.userId,
        })
      }
    }
  }

  // 2. Skills (before experts so skillRefs resolve).
  const skillIdByName = new Map(existingSkills.map((skill) => [nameKey(skill.name), skill.id]))
  for (const skill of pkg.skills) {
    const existing = existingSkillByName.get(nameKey(skill.name))
    const incomingProjectId = skill.projectScoped ? projectId : null
    if (existing === undefined) {
      const created = await createSkill(
        {
          name: skill.name,
          description: skill.description,
          instructions: skill.instructions,
          projectId: incomingProjectId,
          enabled: skill.enabled,
        },
        skillActor,
        workspaceId,
      )
      skillIdByName.set(nameKey(created.name), created.id)
      continue
    }
    if (conflictPolicy === 'skip') continue
    const merged = mergeOrOverwrite(
      conflictPolicy,
      {
        description: existing.description,
        instructions: existing.instructions,
        projectId: existing.projectId,
        enabled: existing.enabled,
      },
      {
        description: skill.description,
        instructions: skill.instructions,
        projectId: incomingProjectId,
        enabled: skill.enabled,
      },
    )
    const updated = await updateSkill(
      existing.id,
      {
        description: String(merged.description ?? ''),
        instructions: String(merged.instructions ?? existing.instructions),
        projectId: (merged.projectId as string | null | undefined) ?? null,
        enabled: merged.enabled !== false,
      },
      skillActor,
      workspaceId,
    )
    skillIdByName.set(nameKey(updated.name), updated.id)
  }

  // 3. Experts.
  const expertIdByName = new Map(existingExperts.map((expert) => [nameKey(expert.name), expert.id]))
  const resolveSkillIds = (refs: readonly string[]): string[] =>
    refs
      .map((ref) => skillIdByName.get(nameKey(ref)))
      .filter((id): id is string => id !== undefined)
  for (const expert of pkg.experts) {
    const existing = existingExpertByName.get(nameKey(expert.name))
    const skillIds = resolveSkillIds(expert.skillRefs)
    const incomingDraft = {
      avatar: expert.avatar,
      description: expert.description,
      job: expert.job,
      baseRole: expert.baseRole,
      model: expert.model,
      effort: expert.effort,
      tools: expert.tools,
      approvalPolicy: expert.approvalPolicy,
      skills: expert.skills,
      skillIds,
      monthlyTokenBudget: expert.monthlyTokenBudget,
      monthlyCostBudgetUsd: expert.monthlyCostBudgetUsd,
      permissions: {
        editRoles: expert.permissions.editRoles as ExpertWorkspaceRole[],
        useRoles: expert.permissions.useRoles as ExpertWorkspaceRole[],
      },
      enabled: expert.enabled,
    }
    if (existing === undefined) {
      const created = await createExpert(
        { name: expert.name, ...incomingDraft } as Parameters<typeof createExpert>[0],
        expertActor,
        workspaceId,
      )
      expertIdByName.set(nameKey(created.name), created.id)
      continue
    }
    if (conflictPolicy === 'skip') continue
    const existingFields = {
      avatar: existing.avatar,
      description: existing.description,
      job: existing.job,
      baseRole: existing.baseRole,
      model: existing.model,
      effort: existing.effort,
      tools: existing.tools,
      approvalPolicy: existing.approvalPolicy,
      skills: existing.skills,
      skillIds: existing.skillIds,
      monthlyTokenBudget: existing.monthlyTokenBudget,
      monthlyCostBudgetUsd: existing.monthlyCostBudgetUsd,
      permissions: existing.permissions,
      enabled: existing.enabled,
    }
    const merged = mergeOrOverwrite(conflictPolicy, existingFields, incomingDraft)
    const updated = await updateExpert(
      existing.id,
      {
        avatar: String(merged.avatar ?? existing.avatar),
        description: String(merged.description ?? existing.description),
        job: String(merged.job ?? existing.job),
        baseRole: (merged.baseRole as Expert['baseRole']) ?? existing.baseRole,
        model: (merged.model as string | null | undefined) ?? null,
        effort: (merged.effort as string | null | undefined) ?? null,
        tools: merged.tools as string[],
        approvalPolicy: (merged.approvalPolicy as Expert['approvalPolicy']) ?? existing.approvalPolicy,
        skills: merged.skills as string[],
        skillIds: merged.skillIds as string[],
        monthlyTokenBudget: (merged.monthlyTokenBudget as number | null | undefined) ?? null,
        monthlyCostBudgetUsd:
          (merged.monthlyCostBudgetUsd as number | null | undefined) ?? null,
        permissions: merged.permissions as Expert['permissions'],
        enabled: merged.enabled !== false,
      },
      expertActor,
      workspaceId,
    )
    expertIdByName.set(nameKey(updated.name), updated.id)
  }
  const expertIdByRef = (ref: string): string | null => expertIdByName.get(nameKey(ref)) ?? null

  // 4. Triage rules.
  for (const rule of pkg.triageRules) {
    const existing = existingRuleByName.get(nameKey(rule.name))
    const incomingConditions = sanitizeTriageConditionsForImport(rule.conditions, projectId)
    const incomingActions = sanitizeTriageActionsForImport(rule.actions, projectId, expertIdByRef)
    if (typeof rule.expertRef === 'string' && rule.expertRef.trim().length > 0) {
      const id = expertIdByRef(rule.expertRef)
      if (id !== null) incomingActions.expertId = id
    }
    if (existing === undefined) {
      await createTriageRule({
        name: rule.name,
        description: rule.description,
        enabled: rule.enabled,
        order: rule.order,
        conditions: incomingConditions as never,
        actions: incomingActions as never,
      })
      continue
    }
    if (conflictPolicy === 'skip') continue
    const existingFields = {
      description: existing.description,
      enabled: existing.enabled,
      order: existing.order,
      conditions: existing.conditions as Record<string, unknown>,
      actions: existing.actions as Record<string, unknown>,
    }
    const incomingFields = {
      description: rule.description,
      enabled: rule.enabled,
      order: rule.order,
      conditions: incomingConditions,
      actions: incomingActions,
    }
    const merged = mergeOrOverwrite(conflictPolicy, existingFields, incomingFields)
    await updateTriageRule(existing.id, {
      description: String(merged.description ?? existing.description),
      enabled: merged.enabled !== false,
      order: typeof merged.order === 'number' ? merged.order : existing.order,
      conditions: merged.conditions as never,
      actions: merged.actions as never,
    })
  }

  // 5. Automations (webhook skipped above; secrets never present in package).
  const currentExpertEnabledById = new Map(
    (await readAllExperts()).map((expert) => [expert.id, expert.enabled]),
  )
  for (const automation of pkg.automations) {
    if (automation.trigger.type === 'webhook') continue
    const existing = existingAutomationByName.get(nameKey(automation.name))
    let expertId = automation.expertRef ? expertIdByRef(automation.expertRef) : null
    if (expertId !== null && currentExpertEnabledById.get(expertId) === false) {
      warnings.push(
        `Automation「${automation.name}」引用的 Expert「${automation.expertRef}」已停用，已跳过专家绑定`,
      )
      expertId = null
    }
    const incomingTrigger = sanitizeTriggerForImport(automation.trigger, projectId)
    const incomingDraft = {
      description: automation.description,
      enabled: automation.enabled,
      trigger: incomingTrigger,
      role: automation.role,
      expertId,
      instructions: automation.instructions,
      capabilities: automation.capabilities,
    }
    if (existing === undefined) {
      await createAutomation(
        {
          name: automation.name,
          projectId,
          description: automation.description,
          enabled: automation.enabled,
          trigger: incomingTrigger as never,
          role: automation.role,
          expertId,
          instructions: automation.instructions,
          capabilities: automation.capabilities as never,
        },
        actor.userId,
      )
      continue
    }
    if (conflictPolicy === 'skip') continue
    const existingFields = {
      description: existing.description,
      enabled: existing.enabled,
      trigger: existing.trigger as unknown as Record<string, unknown>,
      role: existing.role,
      expertId: existing.expertId,
      instructions: existing.instructions,
      capabilities: existing.capabilities as unknown as Record<string, unknown>,
    }
    const merged = mergeOrOverwrite(conflictPolicy, existingFields, incomingDraft)
    await updateAutomation(existing.id, {
      description: String(merged.description ?? existing.description),
      enabled: merged.enabled === true,
      trigger: merged.trigger as never,
      role: String(merged.role ?? existing.role),
      expertId: (merged.expertId as string | null | undefined) ?? null,
      instructions: String(merged.instructions ?? existing.instructions),
      capabilities: merged.capabilities as never,
    })
  }

  // 6. Saved views.
  for (const view of pkg.savedViews) {
    const existing = existingViewByName.get(nameKey(view.name))
    if (existing === undefined) {
      await createSavedView(
        {
          scope: 'project',
          projectId,
          name: view.name,
          description: view.description,
          filters: view.filters,
          groupBy: view.groupBy as never,
          sortBy: view.sortBy as never,
          sortDirection: view.sortDirection,
          layout: view.layout,
          visibleFields: view.visibleFields,
          isShared: view.isShared,
          pinned: view.pinned,
        },
        actor.userId,
      )
      continue
    }
    if (conflictPolicy === 'skip') continue
    const existingFields = {
      description: existing.description,
      filters: existing.filters as Record<string, unknown>,
      groupBy: existing.groupBy,
      sortBy: existing.sortBy,
      sortDirection: existing.sortDirection,
      layout: existing.layout,
      visibleFields: existing.visibleFields,
      isShared: existing.isShared,
      pinned: existing.pinned,
    }
    const incomingFields = {
      description: view.description,
      filters: view.filters,
      groupBy: view.groupBy,
      sortBy: view.sortBy,
      sortDirection: view.sortDirection,
      layout: view.layout,
      visibleFields: view.visibleFields,
      isShared: view.isShared,
      pinned: view.pinned,
    }
    const merged = mergeOrOverwrite(conflictPolicy, existingFields, incomingFields)
    await updateSavedView(existing.id, {
      description: String(merged.description ?? existing.description),
      filters: merged.filters as never,
      groupBy: merged.groupBy as never,
      sortBy: merged.sortBy as never,
      sortDirection: merged.sortDirection as never,
      layout: merged.layout as never,
      visibleFields: merged.visibleFields as string[],
      isShared: merged.isShared === true,
      pinned: merged.pinned === true,
    })
  }

  // 7. Starter tasks: only create missing titles; never update/delete runtime tasks.
  for (const starter of pkg.starterTasks) {
    if (taskTitleSet.has(nameKey(starter.title))) continue
    await createTask(
      {
        title: starter.title,
        notes: starter.notes ?? '',
        projectId,
        priority: starter.priority,
        bucket: starter.bucket,
        tags: starter.tags ?? [],
        origin: 'import',
      },
      actor.userId,
    )
    taskTitleSet.add(nameKey(starter.title))
  }

  return summarize(true, true)
}

/* --------------------------- 阶段 4：分支配置对比 / 合并 --------------------------- */

export interface BranchConfigDiffEntry {
  path: string
  branchValue: unknown
  mainValue: unknown
}

export interface BranchConfigDiffResult {
  sourceBranchId: string
  targetProjectId: string
  entries: BranchConfigDiffEntry[]
}

function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value)
  if (Array.isArray(value)) return `[${value.map((item) => canonicalJson(item)).join(',')}]`
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, item]) => item !== undefined)
    .sort(([a], [b]) => a.localeCompare(b))
  return `{${entries.map(([key, item]) => `${JSON.stringify(key)}:${canonicalJson(item)}`).join(',')}}`
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function diffConfigValues(
  branchValue: unknown,
  mainValue: unknown,
  path: string,
  out: BranchConfigDiffEntry[],
): void {
  if (canonicalJson(branchValue) === canonicalJson(mainValue)) return
  if (isPlainObject(branchValue) && isPlainObject(mainValue)) {
    const keys = [...new Set([...Object.keys(branchValue), ...Object.keys(mainValue)])].sort()
    for (const key of keys) {
      diffConfigValues(
        branchValue[key],
        mainValue[key],
        path.length > 0 ? `${path}.${key}` : key,
        out,
      )
    }
    return
  }
  out.push({ path, branchValue: branchValue ?? null, mainValue: mainValue ?? null })
}

/** 从分支导出配置并与 main 对比（排除项目身份元信息，聚焦工作流/视图/规则/自动化/专家/Skill）。 */
export async function compareBranchProjectConfig(
  branchId: string,
): Promise<BranchConfigDiffResult> {
  const branchExport = await exportProjectConfig(branchId)
  const org = await getWorkspaceOrg()
  const branch = org.projects.find((project) => project.id === branchId)
  if (branch === undefined || branch.kind !== 'branch' || branch.parentProjectId === null) {
    throw new Error('分支不存在或无权访问')
  }
  const mainExport = await exportProjectConfig(branch.parentProjectId)
  const branchConfig = structuredClone(branchExport.config)
  const mainConfig = structuredClone(mainExport.config)
  // 项目身份元信息（名称/说明/概览/估算）不参与分支配置合并，避免分支名覆盖 main。
  for (const config of [branchConfig, mainConfig]) {
    delete (config.project as Partial<typeof config.project>).name
    delete (config.project as Partial<typeof config.project>).description
    delete (config.project as Partial<typeof config.project>).overview
    delete (config.project as Partial<typeof config.project>).estimateSystem
  }
  const entries: BranchConfigDiffEntry[] = []
  diffConfigValues(branchConfig, mainConfig, '', entries)
  return {
    sourceBranchId: branchId,
    targetProjectId: branch.parentProjectId,
    entries: entries.slice(0, 500),
  }
}

/** 将分支配置安全合并到 main（复用 importProjectConfig；保留 main 项目身份元信息）。 */
export async function mergeBranchProjectConfig(
  branchId: string,
  options: {
    dryRun?: boolean
    conflictPolicy?: string | null
    actor: ProjectConfigImportActor
  },
): Promise<ProjectConfigImportResult> {
  const org = await getWorkspaceOrg()
  const branch = org.projects.find((project) => project.id === branchId)
  if (branch === undefined || branch.kind !== 'branch' || branch.parentProjectId === null) {
    throw new Error('分支不存在或无权访问')
  }
  const [branchExport, mainExport] = await Promise.all([
    exportProjectConfig(branchId),
    exportProjectConfig(branch.parentProjectId),
  ])
  const pkg = structuredClone(branchExport.config)
  pkg.project.name = mainExport.config.project.name
  pkg.project.description = mainExport.config.project.description
  pkg.project.overview = mainExport.config.project.overview
  pkg.project.estimateSystem = mainExport.config.project.estimateSystem
  const payload = stringifyYaml(pkg)
  return importProjectConfig(branch.parentProjectId, payload, {
    dryRun: options.dryRun === true,
    conflictPolicy: options.conflictPolicy ?? 'merge',
    actor: options.actor,
  })
}
