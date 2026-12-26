/**
 * 专家与工作区长期记忆与规则（Job / Background / Lessons / Done）服务。
 *
 * 存储布局：`<workspace dataDir>/agent-memory.json`
 *   { "version": 1, "entries": [MemoryEntry, ...] }
 *
 * 安全与权限：
 * - 工作区共享记忆（scope=workspace）：owner/admin 可写，成员可读；
 * - 专家私有记忆（scope=expert）：按专家 editRoles 可写、按可见性/可使用角色可读；
 * - Agent Token 默认只读；仅允许通过受控入口创建非「常驻规则」且带来源的 lesson / background 条目；
 * - 不保存完整会话 / 代码全文 / 任何密钥；审计 detail 只记录元信息，不写正文。
 */
import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import type { Actor } from '../src/domain/activity'
import type { Task } from '../src/domain/task'
import type { ExpertWorkspaceRole } from '../src/domain/expert'
import {
  MEMORY_CONTENT_LIMITS,
  MEMORY_DONE_MAX,
  MEMORY_MAX_ENTRIES_PER_EXPERT,
  MEMORY_MAX_ENTRIES_PER_WORKSPACE,
  defaultAlwaysInject,
  filterMemoryEntries,
  isMemoryKind,
  isMemoryScope,
  isMemorySourceType,
  searchMemoryEntries,
  type MemoryDraft,
  type MemoryEntry,
  type MemoryKind,
  type MemoryListFilter,
  type MemoryPatch,
  type MemoryProvenance,
  type MemoryScope,
  type MemorySourceType,
} from '../src/domain/memory'
import { appendAuditEvent, systemAuditActor, type AuditActor } from './audit'
import { canEditExpertByRole, getExpertById } from './experts'
import { listAgentRunRecords } from './agent/runs'
import { enqueue, getDataDir, readJsonOrNull, workspaceInfo, writeTextAtomic } from './storage'

const INDEX_FILE = 'agent-memory.json'

export interface MemoryHumanActor {
  kind: 'human'
  userId: string
  role: ExpertWorkspaceRole
  auditActor: AuditActor
}

export type MemoryWriteActor =
  | MemoryHumanActor
  | {
      kind: 'agent'
      agentId: string
      name: string
      modelId: string | null
      auditActor: AuditActor
    }

interface MemoryIndex {
  version: 1
  entries: MemoryEntry[]
}

function memoryPath(): string {
  return join(getDataDir(), INDEX_FILE)
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null
}

function strOrNull(value: unknown): string | null {
  return typeof value === 'string' && value.trim().length > 0 ? value.trim() : null
}

function normalizeActor(value: unknown, fallback: Actor): Actor {
  const record = asRecord(value)
  if (record === null) return fallback
  const kind = record.kind === 'agent' ? 'agent' : 'human'
  const name = typeof record.name === 'string' && record.name.trim().length > 0 ? record.name.trim() : fallback.name
  const modelId = strOrNull(record.modelId)
  return { kind, name, modelId }
}

function normalizeProvenance(raw: unknown): MemoryProvenance {
  const record = asRecord(raw) ?? {}
  const sourceType: MemorySourceType = isMemorySourceType(record.sourceType)
    ? record.sourceType
    : 'human'
  const fallbackActor: Actor = { kind: 'human', name: 'unknown', modelId: null }
  return {
    sourceType,
    sourceActor: normalizeActor(record.sourceActor, fallbackActor),
    sourceTaskId: strOrNull(record.sourceTaskId),
    sourceRunId: strOrNull(record.sourceRunId),
    sourceActivityId: strOrNull(record.sourceActivityId),
    sourceUri: strOrNull(record.sourceUri),
  }
}

/** 归一化旧 / 损坏记录；缺少关键字段返回 null。 */
export function normalizeMemoryEntry(raw: unknown): MemoryEntry | null {
  const record = asRecord(raw)
  if (record === null) return null
  const id = strOrNull(record.id)
  const content = typeof record.content === 'string' ? record.content.trim() : ''
  if (id === null || content.length === 0 || !isMemoryScope(record.scope) || !isMemoryKind(record.kind)) {
    return null
  }
  const scope: MemoryScope = record.scope
  const kind: MemoryKind = record.kind
  const expertId = scope === 'expert' ? strOrNull(record.expertId) : null
  if (scope === 'expert' && expertId === null) return null
  const limit = MEMORY_CONTENT_LIMITS[kind]
  const clippedContent = content.length > limit ? content.slice(0, limit) : content
  const createdAt = strOrNull(record.createdAt) ?? new Date(0).toISOString()
  const updatedAt = strOrNull(record.updatedAt) ?? createdAt
  const version =
    typeof record.version === 'number' && Number.isFinite(record.version) && record.version > 0
      ? Math.trunc(record.version)
      : 1
  const alwaysInject =
    kind === 'rule' ? true : typeof record.alwaysInject === 'boolean' ? record.alwaysInject : false
  return {
    id,
    scope,
    expertId,
    kind,
    content: clippedContent,
    enabled: record.enabled !== false,
    alwaysInject,
    provenance: normalizeProvenance(record.provenance),
    createdBy: typeof record.createdBy === 'string' ? record.createdBy : '',
    createdAt,
    updatedAt,
    version,
  }
}

function normalizeIndex(raw: unknown): MemoryIndex {
  const record = asRecord(raw)
  const list = Array.isArray(record?.entries) ? record.entries : []
  const entries: MemoryEntry[] = []
  for (const item of list) {
    const normalized = normalizeMemoryEntry(item)
    if (normalized !== null) entries.push(normalized)
  }
  return { version: 1, entries }
}

async function readIndex(): Promise<MemoryIndex> {
  return normalizeIndex(await readJsonOrNull(memoryPath()))
}

async function writeIndex(entries: MemoryEntry[]): Promise<void> {
  await writeTextAtomic(memoryPath(), `${JSON.stringify({ version: 1, entries }, null, 2)}\n`)
}

function taskUri(workspaceId: string, taskId: string): string {
  return `workingplane://workspace/${encodeURIComponent(workspaceId)}/task/${encodeURIComponent(taskId)}`
}

function auditDetail(entry: MemoryEntry): string {
  return JSON.stringify({
    scope: entry.scope,
    expertId: entry.expertId,
    kind: entry.kind,
    enabled: entry.enabled,
    alwaysInject: entry.alwaysInject,
    version: entry.version,
    sourceType: entry.provenance.sourceType,
    sourceTaskId: entry.provenance.sourceTaskId,
    sourceRunId: entry.provenance.sourceRunId,
    sourceActivityId: entry.provenance.sourceActivityId,
    sourceUri: entry.provenance.sourceUri,
  })
}

async function audit(
  actor: AuditActor,
  action: string,
  entry: MemoryEntry,
  workspaceId: string,
): Promise<void> {
  await appendAuditEvent({
    actor,
    action,
    targetType: 'memory',
    targetId: entry.id,
    workspaceId,
    detail: auditDetail(entry),
  })
}

function validateContent(kind: MemoryKind, raw: unknown): string {
  if (typeof raw !== 'string') throw new Error('记忆内容必须为字符串')
  const content = raw.trim()
  if (content.length === 0) throw new Error('记忆内容不能为空')
  const limit = MEMORY_CONTENT_LIMITS[kind]
  if (content.length > limit) {
    throw new Error(`记忆内容不能超过 ${limit} 个字符（当前 ${kind}）`)
  }
  return content
}

function validateKind(value: unknown): MemoryKind {
  if (!isMemoryKind(value)) {
    throw new Error('记忆类型不合法（可用：background / lesson / done / rule）')
  }
  return value
}

function validateScopeAndExpert(
  scope: unknown,
  expertIdRaw: unknown,
): { scope: MemoryScope; expertId: string | null } {
  if (!isMemoryScope(scope)) throw new Error('记忆作用域不合法（可用：workspace / expert）')
  const expertId = strOrNull(expertIdRaw)
  if (scope === 'workspace') {
    if (expertId !== null) throw new Error('工作区共享记忆不能指定 expertId')
    return { scope: 'workspace', expertId: null }
  }
  if (expertId === null) throw new Error('专家私有记忆必须指定 expertId')
  return { scope: 'expert', expertId }
}

async function validateProvenance(
  workspaceId: string,
  raw: Partial<MemoryProvenance> | undefined,
  defaults: { sourceType: MemorySourceType; sourceActor: Actor },
): Promise<MemoryProvenance> {
  const input = asRecord(raw) ?? {}
  const sourceType = isMemorySourceType(input.sourceType)
    ? input.sourceType
    : defaults.sourceType
  const sourceActor = normalizeActor(input.sourceActor, defaults.sourceActor)
  const sourceTaskId = strOrNull(input.sourceTaskId)
  const sourceRunId = strOrNull(input.sourceRunId)
  const sourceActivityId = strOrNull(input.sourceActivityId)
  const sourceUri = strOrNull(input.sourceUri)
  for (const [label, value] of [
    ['sourceTaskId', sourceTaskId],
    ['sourceRunId', sourceRunId],
    ['sourceActivityId', sourceActivityId],
  ] as const) {
    if (value !== null && value.length > 200) throw new Error(`${label} 不能超过 200 个字符`)
  }
  if (sourceUri !== null) {
    if (sourceUri.length > 500) throw new Error('来源 URI 不能超过 500 个字符')
    const prefix = `workingplane://workspace/${encodeURIComponent(workspaceId)}/`
    if (!sourceUri.startsWith(prefix)) {
      throw new Error('来源 URI 必须属于当前工作区（跨工作区链接被拒绝）')
    }
  }
  return { sourceType, sourceActor, sourceTaskId, sourceRunId, sourceActivityId, sourceUri }
}

async function assertExpertInWorkspace(expertId: string) {
  const expert = await getExpertById(expertId)
  if (expert === null) throw new Error('专家不存在或已被删除')
  return expert
}

async function assertCanWriteScope(
  scope: MemoryScope,
  expertId: string | null,
  actor: MemoryWriteActor,
): Promise<void> {
  if (scope === 'expert' && expertId !== null) {
    await assertExpertInWorkspace(expertId)
  }
  if (actor.kind === 'agent') {
    if (scope === 'expert' && expertId !== null) {
      const expert = await assertExpertInWorkspace(expertId)
      if (!expert.enabled) throw new Error('专家已停用，不能写入其私有记忆')
    }
    return
  }
  if (scope === 'workspace') {
    if (actor.role !== 'owner' && actor.role !== 'admin') {
      throw new Error('只有工作区所有者或管理员可以写入工作区共享记忆')
    }
    return
  }
  const expert = await assertExpertInWorkspace(expertId as string)
  if (!canEditExpertByRole(expert, actor.role)) {
    throw new Error('没有编辑该专家记忆的权限')
  }
}

async function assertCanWriteEntry(entry: MemoryEntry, actor: MemoryWriteActor): Promise<void> {
  if (actor.kind === 'agent') {
    throw new Error('Agent Token 不能修改或删除已有记忆（仅可通过受控入口添加带来源的 lesson / background）')
  }
  await assertCanWriteScope(entry.scope, entry.expertId, actor)
}

function assertAgentControlledWrite(
  actor: MemoryWriteActor,
  kind: MemoryKind,
  alwaysInject: boolean,
  provenance: MemoryProvenance,
): void {
  if (actor.kind !== 'agent') return
  if (kind !== 'lesson' && kind !== 'background') {
    throw new Error('Agent Token 只能写入 lesson / background 类型的受控记忆')
  }
  if (alwaysInject) {
    throw new Error('Agent Token 不能写入常驻规则（alwaysInject）')
  }
  if (
    provenance.sourceTaskId === null &&
    provenance.sourceRunId === null &&
    provenance.sourceActivityId === null &&
    provenance.sourceUri === null
  ) {
    throw new Error('Agent 写入记忆必须提供来源（task / run / activity / URI）')
  }
}

/** 创建记忆（Human 按权限；Agent Token 受控且必须带来源）。 */
export async function createMemory(
  input: MemoryDraft,
  actor: MemoryWriteActor,
): Promise<MemoryEntry> {
  const { workspaceId } = await workspaceInfo()
  const { scope, expertId } = validateScopeAndExpert(input.scope, input.expertId)
  const kind = validateKind(input.kind)
  const content = validateContent(kind, input.content)
  const alwaysInject = kind === 'rule' ? true : input.alwaysInject === true
  const defaultActor: Actor =
    actor.kind === 'human'
      ? { kind: 'human', name: actor.auditActor.name, modelId: null }
      : { kind: 'agent', name: actor.name, modelId: actor.modelId }
  const provenance = await validateProvenance(workspaceId, input.provenance, {
    sourceType: actor.kind === 'human' ? 'human' : 'agent',
    sourceActor: defaultActor,
  })
  if (actor.kind === 'agent') {
    provenance.sourceActor = defaultActor
  }
  assertAgentControlledWrite(actor, kind, alwaysInject, provenance)

  return enqueue(async () => {
    await assertCanWriteScope(scope, expertId, actor)
    const index = await readIndex()
    if (index.entries.length >= MEMORY_MAX_ENTRIES_PER_WORKSPACE) {
      throw new Error(`工作区记忆数量已达上限（${MEMORY_MAX_ENTRIES_PER_WORKSPACE} 条）`)
    }
    if (scope === 'expert') {
      const count = index.entries.filter((entry) => entry.expertId === expertId).length
      if (count >= MEMORY_MAX_ENTRIES_PER_EXPERT) {
        throw new Error(`该专家记忆数量已达上限（${MEMORY_MAX_ENTRIES_PER_EXPERT} 条）`)
      }
    }
    const now = new Date().toISOString()
    const entry: MemoryEntry = {
      id: randomUUID(),
      scope,
      expertId,
      kind,
      content,
      enabled: input.enabled !== false,
      alwaysInject,
      provenance,
      createdBy: actor.kind === 'human' ? actor.userId : actor.agentId,
      createdAt: now,
      updatedAt: now,
      version: 1,
    }
    index.entries.push(entry)
    await writeIndex(index.entries)
    await audit(actor.auditActor, 'memory.created', entry, workspaceId)
    return entry
  })
}

/** 更新记忆正文 / 类型 / 启停（Human 按作用域权限；支持乐观锁）。 */
export async function updateMemory(
  id: string,
  patch: MemoryPatch,
  actor: MemoryWriteActor,
  options: { expectedVersion?: number } = {},
): Promise<MemoryEntry> {
  const { workspaceId } = await workspaceInfo()
  return enqueue(async () => {
    const index = await readIndex()
    const current = index.entries.find((entry) => entry.id === id)
    if (current === undefined) throw new Error('记忆不存在或已被删除')
    await assertCanWriteEntry(current, actor)
    if (options.expectedVersion !== undefined && options.expectedVersion !== current.version) {
      throw new Error(`记忆版本冲突：当前版本为 ${current.version}，请刷新后重试`)
    }
    const nextKind = patch.kind !== undefined ? validateKind(patch.kind) : current.kind
    const nextContent =
      patch.content !== undefined ? validateContent(nextKind, patch.content) : current.content
    if (patch.content === undefined && nextKind !== current.kind) {
      // 类型变化时按新类型上限重新校验现有正文
      if (current.content.length > MEMORY_CONTENT_LIMITS[nextKind]) {
        throw new Error(`当前内容超过 ${nextKind} 类型的长度上限 ${MEMORY_CONTENT_LIMITS[nextKind]}`)
      }
    }
    if (patch.enabled !== undefined && typeof patch.enabled !== 'boolean') {
      throw new Error('enabled 必须为布尔值')
    }
    if (patch.alwaysInject !== undefined && typeof patch.alwaysInject !== 'boolean') {
      throw new Error('alwaysInject 必须为布尔值')
    }
    const alwaysInject =
      nextKind === 'rule'
        ? true
        : patch.alwaysInject !== undefined
          ? patch.alwaysInject
          : current.alwaysInject
    const updated: MemoryEntry = {
      ...current,
      kind: nextKind,
      content: nextContent,
      enabled: patch.enabled !== undefined ? patch.enabled : current.enabled,
      alwaysInject,
      updatedAt: new Date().toISOString(),
      version: current.version + 1,
    }
    index.entries = index.entries.map((entry) => (entry.id === id ? updated : entry))
    await writeIndex(index.entries)
    await audit(actor.auditActor, 'memory.updated', updated, workspaceId)
    return updated
  })
}

/** 启用 / 停用记忆（Human，支持 expectedVersion；相同状态不递增版本）。 */
export async function setMemoryEnabled(
  id: string,
  enabled: boolean,
  actor: MemoryWriteActor,
  options: { expectedVersion?: number } = {},
): Promise<MemoryEntry> {
  const { workspaceId } = await workspaceInfo()
  return enqueue(async () => {
    const index = await readIndex()
    const current = index.entries.find((entry) => entry.id === id)
    if (current === undefined) throw new Error('记忆不存在或已被删除')
    await assertCanWriteEntry(current, actor)
    if (options.expectedVersion !== undefined && options.expectedVersion !== current.version) {
      throw new Error(`记忆版本冲突：当前版本为 ${current.version}，请刷新后重试`)
    }
    if (current.enabled === enabled) return current
    const updated: MemoryEntry = {
      ...current,
      enabled,
      updatedAt: new Date().toISOString(),
      version: current.version + 1,
    }
    index.entries = index.entries.map((entry) => (entry.id === id ? updated : entry))
    await writeIndex(index.entries)
    await audit(actor.auditActor, enabled ? 'memory.enabled' : 'memory.disabled', updated, workspaceId)
    return updated
  })
}

/** 删除记忆（Human，按作用域权限）。 */
export async function deleteMemory(id: string, actor: MemoryWriteActor): Promise<void> {
  const { workspaceId } = await workspaceInfo()
  await enqueue(async () => {
    const index = await readIndex()
    const current = index.entries.find((entry) => entry.id === id)
    if (current === undefined) throw new Error('记忆不存在或已被删除')
    await assertCanWriteEntry(current, actor)
    index.entries = index.entries.filter((entry) => entry.id !== id)
    await writeIndex(index.entries)
    await audit(actor.auditActor, 'memory.deleted', current, workspaceId)
  })
}

/** 读取全部原始记忆（运行时 / 测试 / 权限层过滤前）。 */
export async function readAllMemoryEntries(): Promise<MemoryEntry[]> {
  return (await readIndex()).entries
}

/** 按过滤条件列出记忆（按更新时间倒序；search 使用关键词匹配）。 */
export async function listMemoryEntries(filter: MemoryListFilter = {}): Promise<MemoryEntry[]> {
  const entries = await readAllMemoryEntries()
  const limit =
    filter.limit !== undefined && filter.limit !== null && Number.isFinite(filter.limit)
      ? Math.max(1, Math.min(500, Math.trunc(filter.limit)))
      : 200
  const base = filterMemoryEntries(entries, {
    scope: filter.scope ?? null,
    expertId: filter.expertId,
    kind: filter.kind ?? null,
    enabled: filter.enabled,
  })
  const search = typeof filter.search === 'string' ? filter.search.trim() : ''
  if (search.length > 0) {
    return searchMemoryEntries(base, search, { includeDisabled: true, limit })
  }
  return [...base]
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt) || a.id.localeCompare(b.id))
    .slice(0, limit)
}

/** 读取单条记忆原始记录（权限层自行校验）。 */
export async function getMemoryById(id: string): Promise<MemoryEntry | null> {
  return (await readIndex()).entries.find((entry) => entry.id === id) ?? null
}

/** 运行时收集：启用中的工作区共享记忆 +（可选）指定专家私有记忆。 */
export async function collectMemoryEntriesForRun(options: {
  expertId?: string | null
}): Promise<MemoryEntry[]> {
  const entries = await readAllMemoryEntries()
  const expertId = options.expertId ?? null
  return entries.filter((entry) => {
    if (!entry.enabled) return false
    if (entry.scope === 'workspace') return true
    return expertId !== null && entry.expertId === expertId
  })
}

function doneEnabled(): boolean {
  const raw = process.env.WORKING_PLANE_AGENT_MEMORY_DONE_ENABLED?.trim().toLowerCase()
  if (raw === undefined || raw.length === 0) return true
  return !['0', 'false', 'off', 'no', 'disabled'].includes(raw)
}

/**
 * 任务完成 / 人工评审通过后追加一行 Done（可开关；同一任务幂等去重）。
 * - 若运行记录存在 expertId 或 options.expertId 指定，则追加到该专家私有 Done；
 *   否则追加到工作区共享 Done；
 * - 只写标题摘要与稳定来源 URI，不复制任务 notes 全文；失败由调用方处理不影响任务完成。
 */
export async function appendDoneForTask(
  task: Task,
  options: {
    actor?: Actor
    createdBy?: string
    auditActor?: AuditActor
    expertId?: string | null
    sourceRunId?: string | null
    sourceActivityId?: string | null
    sourceType?: MemorySourceType
  } = {},
): Promise<MemoryEntry | null> {
  if (!doneEnabled()) return null
  const { workspaceId } = await workspaceInfo()
  let expertId: string | null = options.expertId ?? null
  if (options.expertId === undefined) {
    try {
      const runs = await listAgentRunRecords(task.id, 20)
      const runWithExpert = runs.find((run) => typeof run.expertId === 'string' && run.expertId.length > 0)
      expertId = runWithExpert?.expertId ?? null
    } catch {
      expertId = null
    }
  }
  if (expertId !== null) {
    const expert = await getExpertById(expertId)
    if (expert === null) expertId = null
  }
  const actor: Actor = options.actor ?? { kind: 'human', name: 'system', modelId: null }
  const sourceRunId = options.sourceRunId ?? null
  const sourceActivityId = options.sourceActivityId ?? null
  const rawTitle = task.title.trim() || '未命名任务'
  const titlePart = rawTitle.length > 280 ? `${rawTitle.slice(0, 280)}…` : rawTitle
  const content = validateContent('done', `已完成：${titlePart}（任务 ${task.id}）`).slice(
    0,
    MEMORY_DONE_MAX,
  )

  return enqueue(async () => {
    const index = await readIndex()
    const duplicate = index.entries.find(
      (entry) => entry.kind === 'done' && entry.provenance.sourceTaskId === task.id,
    )
    if (duplicate !== undefined) return null
    const now = new Date().toISOString()
    const entry: MemoryEntry = {
      id: randomUUID(),
      scope: expertId === null ? 'workspace' : 'expert',
      expertId,
      kind: 'done',
      content,
      enabled: true,
      alwaysInject: false,
      provenance: {
        sourceType: options.sourceType ?? 'task_completed',
        sourceActor: actor,
        sourceTaskId: task.id,
        sourceRunId,
        sourceActivityId,
        sourceUri: taskUri(workspaceId, task.id),
      },
      createdBy: options.createdBy ?? (actor.kind === 'agent' ? actor.name : 'system'),
      createdAt: now,
      updatedAt: now,
      version: 1,
    }
    index.entries.push(entry)
    await writeIndex(index.entries)
    await audit(
      options.auditActor ?? systemAuditActor('memory'),
      'memory.done_appended',
      entry,
      workspaceId,
    )
    return entry
  })
}

/** 完成任务时的安全包装：追加失败只告警，不影响任务完成主流程。 */
export async function appendDoneForTaskSafe(task: Task, options?: Parameters<typeof appendDoneForTask>[1]): Promise<void> {
  try {
    await appendDoneForTask(task, options)
  } catch (cause) {
    console.warn(
      `[memory] Done 追加失败（task ${task.id.slice(0, 8)}）:`,
      cause instanceof Error ? cause.message : String(cause),
    )
  }
}

export { defaultAlwaysInject }
