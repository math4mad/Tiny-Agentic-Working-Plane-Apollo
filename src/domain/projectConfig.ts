/**
 * Plane 吸纳 P1-4：项目配置即代码（workingplane.yaml / JSON 导出包）领域模型与纯函数。
 *
 * - 导出包包含：schemaVersion / kind / project 元信息与工作流设置 / 项目 Agent guidance /
 *   SavedView / Triage 规则 / Automation 定义（不含 webhook secret）/ Expert / Skill /
 *   内置 Task 模板参考 / 可选 starterTasks；
 * - 不包含运行时数据（任务、活动、评论、运行记录、usage 账本）与任何敏感字段；
 * - importProjectConfig 默认仅做 dry-run 计划；冲突策略 skip / merge / overwrite 作用于命名配置资源。
 */
import type { EstimateSystem } from './estimate'
import type { TaskPriority, TaskBucket } from './task'
import type { StatusDisplayConfig } from './workflowSettings'

export const CONFIG_SCHEMA_VERSION = 1
export const CONFIG_KIND = 'workingplane.project-config'

export const CONFIG_CONFLICT_POLICIES = ['skip', 'merge', 'overwrite'] as const
export type ConfigConflictPolicy = (typeof CONFIG_CONFLICT_POLICIES)[number]

export function isValidConfigConflictPolicy(value: unknown): value is ConfigConflictPolicy {
  return (
    typeof value === 'string' &&
    (CONFIG_CONFLICT_POLICIES as readonly string[]).includes(value)
  )
}

export function normalizeConfigConflictPolicy(value: unknown): ConfigConflictPolicy {
  return isValidConfigConflictPolicy(value) ? value : 'merge'
}

export interface ProjectConfigWorkflow {
  triageEnabled: boolean
  autoCompleteChildrenOnParentDone: boolean
  autoCompleteParentOnAllChildrenDone: boolean
  timeTrackingEnabled: boolean
  statusDisplay: Record<'open' | 'in_progress' | 'review' | 'completed', StatusDisplayConfig>
}

export interface ProjectConfigSavedView {
  name: string
  description: string
  filters: Record<string, unknown>
  groupBy: string
  sortBy: string
  sortDirection: 'asc' | 'desc'
  layout: 'list' | 'board'
  visibleFields: string[]
  isShared: boolean
  pinned: boolean
}

export interface ProjectConfigTriageRule {
  name: string
  description: string
  enabled: boolean
  order: number
  conditions: Record<string, unknown>
  actions: Record<string, unknown>
  /** 导出时若 expertId 对应可导出的专家，使用专家名称引用；导入时解析为 id。 */
  expertRef?: string | null
}

export interface ProjectConfigAutomation {
  name: string
  description: string
  enabled: boolean
  trigger: Record<string, unknown>
  role: string
  expertRef?: string | null
  instructions: string
  capabilities: Record<string, unknown>
}

export interface ProjectConfigSkill {
  name: string
  description: string
  instructions: string
  /** true 表示项目专属；导入时绑定到目标项目；false 为工作区级。 */
  projectScoped: boolean
  enabled: boolean
}

export interface ProjectConfigExpert {
  name: string
  avatar: string
  description: string
  job: string
  baseRole: string
  model: string | null
  effort: string | null
  tools: string[]
  approvalPolicy: string
  skills: string[]
  skillRefs: string[]
  monthlyTokenBudget: number | null
  monthlyCostBudgetUsd: number | null
  permissions: { editRoles: string[]; useRoles: string[] }
  enabled: boolean
}

export interface ProjectConfigStarterTask {
  title: string
  notes?: string
  priority?: TaskPriority
  bucket?: TaskBucket
  tags?: string[]
}

export interface ProjectConfigTaskTemplate {
  id: string
  name: string
  description: string
  category: string
  defaultPriority: TaskPriority
  defaultTags: string[]
}

export interface ProjectConfigPackage {
  schemaVersion: number
  kind: typeof CONFIG_KIND
  exportedAt: string
  source: { projectId: string; projectName: string }
  project: {
    name: string
    description: string
    overview: string
    estimateSystem: EstimateSystem
    workflow: ProjectConfigWorkflow
    agentGuidance: string
  }
  savedViews: ProjectConfigSavedView[]
  triageRules: ProjectConfigTriageRule[]
  automations: ProjectConfigAutomation[]
  experts: ProjectConfigExpert[]
  skills: ProjectConfigSkill[]
  taskTemplates: ProjectConfigTaskTemplate[]
  starterTasks: ProjectConfigStarterTask[]
}

function normalizedKey(key: string): string {
  return key.toLowerCase().replace(/[^a-z0-9]/g, '')
}

const SENSITIVE_KEYS = new Set([
  'password',
  'passwd',
  'passwordhash',
  'passwordsalt',
  'secret',
  'secrets',
  'clientsecret',
  'webhooksecret',
  'secretkey',
  'token',
  'tokenhash',
  'tokenprefix',
  'authtoken',
  'accesstoken',
  'refreshtoken',
  'bearertoken',
  'apikey',
  'accesskey',
  'privatekey',
  'secretaccesskey',
  'authorization',
  'cookie',
  'cookieheader',
  'credential',
  'credentials',
  'bearer',
])

/** 判断字段名是否属于敏感字段（密码 / Token / secret / API Key 等；不误伤 monthlyTokenBudget 等合法字段）。 */
export function isSensitiveConfigKey(key: string): boolean {
  const normalized = normalizedKey(key)
  // 仅表示「需要凭证」的布尔元数据，不包含任何密钥值。
  if (normalized === 'requiressecret') return false
  if (SENSITIVE_KEYS.has(normalized)) return true
  if (normalized.includes('secret')) return true
  if (normalized.includes('password')) return true
  if (normalized.includes('apikey')) return true
  if (normalized.includes('privatekey')) return true
  if (normalized.endsWith('token')) return true
  return false
}

/** 递归查找配置对象中的敏感字段路径（用于导出前断言 / 导入拒绝）。 */
export function findSensitiveConfigFields(value: unknown, path = '$'): string[] {
  if (Array.isArray(value)) {
    const paths: string[] = []
    value.forEach((item, index) => {
      paths.push(...findSensitiveConfigFields(item, `${path}[${index}]`))
    })
    return paths
  }
  if (typeof value !== 'object' || value === null) return []
  const paths: string[] = []
  for (const [key, child] of Object.entries(value as Record<string, unknown>)) {
    const childPath = `${path}.${key}`
    if (isSensitiveConfigKey(key)) paths.push(childPath)
    paths.push(...findSensitiveConfigFields(child, childPath))
  }
  return paths
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/**
 * merge 冲突策略的通用深合并：
 * - 数组：保留已有项，并追加 incoming 中不存在的项（按 JSON 稳定键去重）；
 * - 对象：递归合并；
 * - 标量：已有非空值优先，已有为空（undefined / null / 空串）时采用 incoming。
 */
export function mergeConfigValues(existing: unknown, incoming: unknown): unknown {
  if (Array.isArray(existing) && Array.isArray(incoming)) {
    const seen = new Set(existing.map((item) => JSON.stringify(item)))
    const merged = [...existing]
    for (const item of incoming) {
      const key = JSON.stringify(item)
      if (!seen.has(key)) {
        seen.add(key)
        merged.push(item)
      }
    }
    return merged
  }
  if (isPlainObject(existing) && isPlainObject(incoming)) {
    const merged: Record<string, unknown> = { ...existing }
    for (const [key, value] of Object.entries(incoming)) {
      merged[key] = key in merged ? mergeConfigValues(merged[key], value) : value
    }
    return merged
  }
  if (existing === undefined || existing === null || existing === '') return incoming
  return existing
}

/** 校验 starter task 基本结构（仅结构校验；任务创建时仍走 createTask 校验）。 */
export function normalizeStarterTask(raw: unknown): ProjectConfigStarterTask | null {
  if (!isPlainObject(raw)) return null
  if (typeof raw.title !== 'string' || raw.title.trim().length === 0) return null
  const priority =
    raw.priority === 'high' || raw.priority === 'medium' || raw.priority === 'low'
      ? raw.priority
      : undefined
  const bucket =
    raw.bucket === 'inbox' ||
    raw.bucket === 'today' ||
    raw.bucket === 'anytime' ||
    raw.bucket === 'someday' ||
    raw.bucket === 'pending'
      ? raw.bucket
      : undefined
  return {
    title: raw.title.trim(),
    ...(typeof raw.notes === 'string' ? { notes: raw.notes } : {}),
    ...(priority !== undefined ? { priority } : {}),
    ...(bucket !== undefined ? { bucket } : {}),
    ...(Array.isArray(raw.tags)
      ? { tags: raw.tags.filter((tag): tag is string => typeof tag === 'string') }
      : {}),
  }
}
