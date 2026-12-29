/**
 * Working Plane 统一稳定实体 URI 与 Web 深链映射。
 *
 * 既有格式保持兼容：
 * - Task：workingplane://workspace/<workspaceId>/task/<taskId>
 * - Proposal：workingplane://workspace/<workspaceId>/proposal/<proposalId>
 * - Activity：workingplane://workspace/<workspaceId>/task/<taskId>/<memo|submission|review>/<id>
 * - Research：workingplane://workspace/<workspaceId>/research/<researchId>
 *
 * 新增：
 * - Workspace：workingplane://workspace/<workspaceId>
 * - Area / Project / Stage / Attachment / Expert / AgentRun / Memory：
 *   workingplane://workspace/<workspaceId>/<kind>/<id>
 *
 * 本模块为纯函数：不访问网络、不执行脚本、不抓取外链；跨工作区由调用方用
 * `isUriInWorkspace` / `parseWorkingPlaneUri(...).workspaceId` 拒绝。
 */

export const WORKING_PLANE_URI_PREFIX = 'workingplane://workspace/'
export const MAX_WORKING_PLANE_URI_LENGTH = 600

export type EntityUriKind =
  | 'workspace'
  | 'area'
  | 'project'
  | 'proposal'
  | 'task'
  | 'activity'
  | 'research'
  | 'stage'
  | 'attachment'
  | 'expert'
  | 'run'
  | 'memory'
  | 'document'

export type ActivityUriKind = 'memo' | 'submission' | 'review'
export const ACTIVITY_URI_KINDS: readonly ActivityUriKind[] = ['memo', 'submission', 'review']

export interface ParsedEntityUri {
  workspaceId: string
  kind: EntityUriKind
  id: string
  /** 仅 kind='activity'：所属任务 id。 */
  taskId?: string
  /** 仅 kind='activity'：memo / submission / review。 */
  activityKind?: ActivityUriKind
}

function enc(value: string): string {
  return encodeURIComponent(value)
}

function dec(value: string): string | null {
  try {
    return decodeURIComponent(value)
  } catch {
    return null
  }
}

export function workspaceUri(workspaceId: string): string {
  return `${WORKING_PLANE_URI_PREFIX}${enc(workspaceId)}`
}

export function areaUri(workspaceId: string, id: string): string {
  return `${workspaceUri(workspaceId)}/area/${enc(id)}`
}

export function projectUri(workspaceId: string, id: string): string {
  return `${workspaceUri(workspaceId)}/project/${enc(id)}`
}

export function proposalEntityUri(workspaceId: string, id: string): string {
  return `${workspaceUri(workspaceId)}/proposal/${enc(id)}`
}

export function taskEntityUri(workspaceId: string, id: string): string {
  return `${workspaceUri(workspaceId)}/task/${enc(id)}`
}

export function activityEntityUri(
  workspaceId: string,
  taskId: string,
  activityKind: ActivityUriKind,
  id: string,
): string {
  return `${taskEntityUri(workspaceId, taskId)}/${activityKind}/${enc(id)}`
}

export function researchEntityUri(workspaceId: string, id: string): string {
  return `${workspaceUri(workspaceId)}/research/${enc(id)}`
}

/** Stage 文档（仓库 .agentworkingplane/Stage/<name>.md）稳定 URI；name 含路径分隔时编码。 */
export function stageEntityUri(workspaceId: string, name: string): string {
  return `${workspaceUri(workspaceId)}/stage/${enc(name)}`
}

export function attachmentEntityUri(workspaceId: string, id: string): string {
  return `${workspaceUri(workspaceId)}/attachment/${enc(id)}`
}

export function expertEntityUri(workspaceId: string, id: string): string {
  return `${workspaceUri(workspaceId)}/expert/${enc(id)}`
}

export function agentRunEntityUri(workspaceId: string, runId: string): string {
  return `${workspaceUri(workspaceId)}/run/${enc(runId)}`
}

export function memoryEntityUri(workspaceId: string, id: string): string {
  return `${workspaceUri(workspaceId)}/memory/${enc(id)}`
}

/** 知识库文档稳定 URI：workingplane://workspace/<workspaceId>/document/<documentId>。 */
export function documentEntityUri(workspaceId: string, id: string): string {
  return `${workspaceUri(workspaceId)}/document/${enc(id)}`
}

/** 由解析结果或参数重建规范 URI（用于规范化）。 */
export function formatEntityUri(parsed: ParsedEntityUri): string {
  if (parsed.kind === 'workspace') return workspaceUri(parsed.workspaceId)
  if (parsed.kind === 'activity') {
    return activityEntityUri(
      parsed.workspaceId,
      parsed.taskId ?? '',
      parsed.activityKind ?? 'memo',
      parsed.id,
    )
  }
  switch (parsed.kind) {
    case 'area':
      return areaUri(parsed.workspaceId, parsed.id)
    case 'project':
      return projectUri(parsed.workspaceId, parsed.id)
    case 'proposal':
      return proposalEntityUri(parsed.workspaceId, parsed.id)
    case 'task':
      return taskEntityUri(parsed.workspaceId, parsed.id)
    case 'research':
      return researchEntityUri(parsed.workspaceId, parsed.id)
    case 'stage':
      return stageEntityUri(parsed.workspaceId, parsed.id)
    case 'attachment':
      return attachmentEntityUri(parsed.workspaceId, parsed.id)
    case 'expert':
      return expertEntityUri(parsed.workspaceId, parsed.id)
    case 'run':
      return agentRunEntityUri(parsed.workspaceId, parsed.id)
    case 'memory':
      return memoryEntityUri(parsed.workspaceId, parsed.id)
    case 'document':
      return documentEntityUri(parsed.workspaceId, parsed.id)
  }
}

/** 解析 workingplane:// 稳定 URI；非法 / 外链 / 未知 kind / 缺字段返回 null。 */
export function parseWorkingPlaneUri(raw: string): ParsedEntityUri | null {
  if (typeof raw !== 'string') return null
  const trimmed = raw.trim()
  if (trimmed.length === 0 || trimmed.length > MAX_WORKING_PLANE_URI_LENGTH) return null
  if (/[\u0000-\u001f\u007f\s]/.test(trimmed)) return null
  if (trimmed.includes('?') || trimmed.includes('#')) return null
  if (!trimmed.startsWith(WORKING_PLANE_URI_PREFIX)) return null
  const withoutTrailingSlash = trimmed.replace(/\/+$/, '')
  const remainder = withoutTrailingSlash.slice('workingplane://'.length)
  const rawSegments = remainder.split('/')
  if (rawSegments[0] !== 'workspace') return null
  const segments = rawSegments.map((segment) => dec(segment))
  if (segments.some((segment) => segment === null || segment.length === 0)) return null
  const parts = segments as string[]
  // 仅 `workingplane://workspace/`（无 workspaceId）等残缺 URI 在尾部斜杠裁剪后只剩一段。
  if (parts.length < 2) return null
  const workspaceId = parts[1]
  if (workspaceId.length === 0) return null
  if (parts.length === 2) {
    return { workspaceId, kind: 'workspace', id: workspaceId }
  }
  if (parts.length === 4) {
    const kind = parts[2]
    const allowed: readonly EntityUriKind[] = [
      'area',
      'project',
      'proposal',
      'task',
      'research',
      'stage',
      'attachment',
      'expert',
      'run',
      'memory',
      'document',
    ]
    if (!(allowed as readonly string[]).includes(kind)) return null
    return { workspaceId, kind: kind as EntityUriKind, id: parts[3] }
  }
  if (parts.length === 6 && parts[2] === 'task') {
    const activityKind = parts[4]
    if (!(ACTIVITY_URI_KINDS as readonly string[]).includes(activityKind)) return null
    return {
      workspaceId,
      kind: 'activity',
      taskId: parts[3],
      activityKind: activityKind as ActivityUriKind,
      id: parts[5],
    }
  }
  return null
}

/** 规范化 URI：去空白、统一编码；非法返回 null。 */
export function normalizeWorkingPlaneUri(raw: string): string | null {
  const parsed = parseWorkingPlaneUri(raw)
  if (parsed === null) return null
  return formatEntityUri(parsed)
}

/** URI 是否属于指定工作区（解析失败 / 跨工作区返回 false）。 */
export function isUriInWorkspace(raw: string, workspaceId: string): boolean {
  const parsed = parseWorkingPlaneUri(raw)
  return parsed !== null && parsed.workspaceId === workspaceId
}

export interface WebPathContext {
  projectId?: string | null
  /** 部分实体（如 activity）可从 URI 自身推导 taskId；外部可补充。 */
  taskId?: string | null
}

/**
 * 稳定 URI → 站内 Web 深链（纯函数）。
 * 需要 projectId 的实体（Task / Proposal / Research 附件 / Attachment / Stage 附件 / Activity）
 * 由调用方根据元数据传入；无法确定时返回 null（界面降级展示 URI，不猜路由）。
 */
export function toWebPath(raw: string, context: WebPathContext = {}): string | null {
  const parsed = parseWorkingPlaneUri(raw)
  if (parsed === null) return null
  const projectId = context.projectId?.trim()
  const projectPath = (search: string): string =>
    `/projects/${encodeURIComponent(projectId as string)}${search}`
  switch (parsed.kind) {
    case 'workspace':
      return '/'
    case 'project':
      return `/projects/${encodeURIComponent(parsed.id)}`
    case 'area':
      return null
    case 'task': {
      if (!projectId) return null
      return projectPath(`?task=${encodeURIComponent(parsed.id)}&tab=board`)
    }
    case 'proposal': {
      if (!projectId) return null
      return projectPath(`?tab=proposals&proposal=${encodeURIComponent(parsed.id)}`)
    }
    case 'research': {
      if (!projectId) return null
      return projectPath(`?tab=research&research=${encodeURIComponent(parsed.id)}`)
    }
    case 'attachment': {
      if (!projectId) return null
      return projectPath('?tab=attachments')
    }
    case 'stage': {
      if (!projectId) return null
      return projectPath('?tab=stage')
    }
    case 'activity': {
      if (!projectId) return null
      const taskId = parsed.taskId ?? context.taskId
      if (!taskId) return null
      return projectPath(
        `?task=${encodeURIComponent(taskId)}&tab=board&activity=${encodeURIComponent(parsed.id)}`,
      )
    }
    case 'run': {
      if (!projectId) return null
      return projectPath(`?tab=runs&run=${encodeURIComponent(parsed.id)}`)
    }
    case 'document': {
      if (!projectId) return null
      return projectPath(`?tab=documents&document=${encodeURIComponent(parsed.id)}`)
    }
    case 'expert':
    case 'memory':
      return null
  }
}

/** 合并多个 URI 列表去重（保留首次出现顺序）。 */
export function uniqueWorkingPlaneUris(uris: readonly string[]): string[] {
  const seen = new Set<string>()
  const result: string[] = []
  for (const raw of uris) {
    const normalized = normalizeWorkingPlaneUri(raw)
    if (normalized === null || seen.has(normalized)) continue
    seen.add(normalized)
    result.push(normalized)
  }
  return result
}
