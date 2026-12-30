/**
 * 远程 MCP 端点（Linear P1-8）：在 `WORKING_PLANE_PUBLIC_URL` 同源 HTTP 服务上暴露：
 * - `POST /mcp`：按 Agent Token scope 过滤工具的远程 MCP（Streamable HTTP, stateless JSON）；
 * - `POST /readonly/mcp`：仅暴露 Query 工具（只读端点）。
 *
 * 复用现有 `mcp/operations/*.graphql` 与 Apollo GraphQL schema；不引入 OAuth 2.1（后置）。
 * 支持 Agent Token（Bearer wp_agent_...，项目范围 / 只读限制生效）与 Human Cookie 会话。
 */
import type { IncomingMessage, ServerResponse } from 'node:http'
import {
  GraphQLEnumType,
  GraphQLInputObjectType,
  GraphQLList,
  GraphQLNonNull,
  GraphQLScalarType,
  execute,
  parse,
  type DocumentNode,
  type GraphQLSchema,
  type GraphQLType,
} from 'graphql'
import { AGENT_SCOPES, type AgentScope } from './agents'
import { resolveContextParts } from './context'
import type { GraphQLContext } from './context'
import { REMOTE_MCP_OPERATIONS } from './remoteMcpOperations.generated'
import { runWithWorkspace } from './storage'
import { resolveRequestWorkspace } from './workspaces'

/** 仅 Human Cookie 会话可用、不暴露给远程 Agent 的操作（Inbox / 专家管理等）。 */
const HUMAN_ONLY_TOOLS = new Set<string>([
  'Inbox',
  'InboxUnreadCount',
  'TaskSubscriptions',
  'MarkNotificationRead',
  'MarkAllNotificationsRead',
  'SnoozeNotification',
  'SubscribeTask',
  'UnsubscribeTask',
  'CreateExpert',
  'UpdateExpert',
  'DeleteExpert',
  'AddExpertFromTemplate',
  'UpdateMemory',
  'SetMemoryEnabled',
  'DeleteMemory',
  'SetUserRole',
  'SetUserDisabled',
  'UpdateAgentTokenBudget',
  'ImportProjectConfig',
  'CreateProjectFromTemplate',
  'ListIntakeForms',
  'GetIntakeForm',
  'CreateIntakeForm',
  'UpdateIntakeForm',
  'DeleteIntakeForm',
  'RotateIntakeFormToken',
  'ProjectMembers',
  'SetProjectMember',
  'RemoveProjectMember',
  'WorkspaceAuditLog',
  'ExportAuditLog',
  'CreateDocumentPublicLink',
  'RotateDocumentPublicLink',
  'RevokeDocumentPublicLink',
  'CreateInitiative',
  'UpdateInitiative',
  'DeleteInitiative',
  'CreateGoal',
  'UpdateGoal',
  'DeleteGoal',
  'ApproveMergeRequest',
  'RejectMergeRequest',
  'MergeProjectBranch',
  'RollbackProjectMerge',
  'RestoreProjectSnapshot',
  'MergeBranchProjectConfig',
  'UpdateDecisionEvidence',
  'UpdateTrashSettings',
])

const WRITE_SCOPES: readonly AgentScope[] = ['TASKS_WRITE', 'ACTIVITY_WRITE', 'WORKSPACE_WRITE']

const TASK_READ_TOOLS = new Set([
  'ListTasks',
  'GetTask',
  'TaskAgentPrompt',
  'ListSavedViews',
  'GetTaskAgentSession',
  'TaskRelations',
  'AgentRoles',
  'AgentRuns',
  'GetAgentRun',
  'ListAgentRuns',
  'AgentRunTrace',
  'AgentRunEvents',
  'ListExperts',
  'GetExpert',
  'ListExpertTemplates',
  'ListSkills',
  'GetSkill',
  'ListMemories',
  'GetMemory',
  'GetEntityLinks',
  'GetEntityBacklinks',
  'ResolveEntity',
  'GetUsageSummary',
  'GetUsageBreakdown',
  'GetUsageSeries',
  'ListUsageCalls',
  'ExportUsageCsv',
  'GetUsageMeta',
  'SearchWorkspace',
  'GetInsights',
  'ListReviewQueue',
  'ListTrash',
  'GetTrashSettings',
  'ListTriageQueue',
  'TaskRelations',
  'RagStatus',
  'RagSearch',
  'Workload',
])
const ACTIVITY_READ_TOOLS = new Set([
  'GetActivity',
  'ReadMemoBody',
  'ReadReviewBody',
  'GetTaskAcceptances',
  'ListTaskComments',
  'ListDecisionEvidence',
  'ListRunDecisionEvidence',
])
const WORKSPACE_READ_TOOLS = new Set([
  'ListWorkspaceOrg',
  'ListProposals',
  'GetProposal',
  'ProjectMilestones',
  'ProjectCycles',
  'GetCycle',
  'ProjectModules',
  'GetModule',
  'ProjectTaskTypes',
  'GetTaskType',
  'ProjectCustomFields',
  'GetProjectCustomField',
  'ListProjectUpdates',
  'ListResearchReports',
  'GetResearch',
  'ListAttachments',
  'ListReferences',
  'ListRetroEntries',
  'GetTriageRules',
  'GetProjectWorkflowSettings',
  'ListWorklogs',
  'ActiveTimer',
  'WorklogReport',
  'ExportWorklogsCsv',
  'ExportProjectConfig',
  'ListDocuments',
  'DocumentDiff',
  'DocumentExport',
  'GetDocument',
  'GetDocumentByShareToken',
  'ListDocumentVersions',
  'DocumentTemplates',
  'GetAgentGuidance',
  'ListAutomations',
  'GetAutomation',
  'ListAutomationRuns',
  'ListMcpConnectors',
  'GetMcpConnector',
  'ProbeMcpConnector',
  'ListWebhookEndpoints',
  'GetWebhookEndpoint',
  'ListWebhookDeliveries',
  'ListShareLinks',
  'ListIntakeForms',
  'GetIntakeForm',
  'ProjectMembers',
  'Initiatives',
  'GetInitiative',
  'WorkspaceAuditLog',
  'ExportAuditLog',
  'CreateDocumentPublicLink',
  'RotateDocumentPublicLink',
  'RevokeDocumentPublicLink',
  'CreateInitiative',
  'UpdateInitiative',
  'DeleteInitiative',
  'ListProjectBranches',
  'ListProjectRevisions',
  'ListMergeRequests',
  'GetMergeRequest',
  'ListMergeRecords',
  'ListRollbackRecords',
  'GetMergeDiff',
  'CompareBranchProjectConfig',
  'WorkloadCapacity',
  'Portfolio',
  'Goals',
  'Dashboards',
  'GetDashboard',
  'DashboardData',
  'ProjectTimeline',
  'PortfolioTimeline',
  'RecordTables',
  'Records',
  'GetGoal',
  'ListProjectTemplates',
  'GetProjectTemplate',
  'GetProjectUpdateDraft',
  'GetProjectUpdateReminder',
])
const TASK_WRITE_TOOLS = new Set([
  'CreateTask',
  'UpdateTask',
  'ClaimTask',
  'ReleaseTask',
  'RescheduleTimelineTask',
  'ExtractMeetingCapture',
  'AcceptMeetingSuggestions',
  'CreateTaskRecurrence',
  'UpdateTaskRecurrence',
  'DeleteTaskRecurrence',
  'RunTaskRecurrence',
  'CreateRule',
  'CreateRuleFromTemplate',
  'UpdateRule',
  'DeleteRule',
  'DeleteTask',
  'RestoreTask',
  'PurgeTrashTask',
  'SubmitTaskForReview',
  'CreateSavedView',
  'UpdateSavedView',
  'DeleteSavedView',
  'BatchUpdateTasks',
  'AcceptTriageTask',
  'DeclineTriageTask',
  'MarkTriageDuplicate',
  'SnoozeTriageTask',
  'CreateTaskRelation',
  'DeleteTaskRelation',
  'MergeDuplicateTasks',
  'CreateMemory',
  'RememberMemory',
  'CreateWorklog',
  'UpdateWorklog',
  'DeleteWorklog',
  'StartTimer',
  'StopTimer',
  'CancelTimer',
])
const ACTIVITY_WRITE_TOOLS = new Set([
  'CreateMemo',
  'CreateSubmission',
  'CreateReview',
  'DeleteActivity',
  'CreateTaskComment',
  'UpdateTaskComment',
  'DeleteTaskComment',
  'CreateDecisionEvidence',
])
const BOTH_RUN_SCOPES_TOOLS = new Set([
  'RunDelegatedAgent',
  'RunAgent',
  'RunPlanAgent',
  'RunTeamPipeline',
  'SubmitTaskAcceptance',
  'RequestAgentInput',
  'SubmitAgentInput',
])
const WORKSPACE_WRITE_TOOLS = new Set([
  'CreateArea',
  'CreateProject',
  'UpdateProjectOverview',
  'UpdateProjectEstimateSystem',
  'ImportProjectConfig',
  'UpdateWorkloadCapacity',
  'CreateProjectFromTemplate',
  'CreateGoal',
  'UpdateGoal',
  'DeleteGoal',
  'UpdateProjectUpdateReminder',
  'CreateDashboard',
  'UpdateDashboard',
  'DeleteDashboard',
  'CreateRecordTable',
  'CreateRecord',
  'UpdateRecord',
  'ImportRecordsCsv',
  'CreateSkill',
  'UpdateSkill',
  'SetSkillEnabled',
  'DeleteSkill',
  'CreateProposal',
  'UpdateProposal',
  'DeleteProposal',
  'CreateReference',
  'UpdateReference',
  'DeleteReference',
  'CreateRetroEntry',
  'UpdateRetroEntry',
  'DeleteRetroEntry',
  'CreateMilestone',
  'UpdateMilestone',
  'DeleteMilestone',
  'CreateCycle',
  'UpdateCycle',
  'DeleteCycle',
  'CompleteCycle',
  'CreateModule',
  'UpdateModule',
  'DeleteModule',
  'CreateTaskType',
  'UpdateTaskType',
  'DeleteTaskType',
  'CreateProjectCustomField',
  'UpdateProjectCustomField',
  'DeleteProjectCustomField',
  'CreateProjectUpdate',
  'UpdateProjectUpdate',
  'DeleteProjectUpdate',
  'UpdateProjectWorkflowSettings',
  'CreateTriageRule',
  'UpdateTriageRule',
  'DeleteTriageRule',
  'CreateAutomation',
  'UpdateAutomation',
  'DeleteAutomation',
  'RunAutomation',
  'UpdateAgentGuidance',
  'CreateMcpConnector',
  'UpdateMcpConnector',
  'DeleteMcpConnector',
  'ProbeMcpConnector',
  'CreateWebhookEndpoint',
  'UpdateWebhookEndpoint',
  'DeleteWebhookEndpoint',
  'RotateWebhookSecret',
  'TestWebhookEndpoint',
  'RedeliverWebhookDelivery',
  'CreateShareLink',
  'RevokeShareLink',
  'RotateShareLinkToken',
  'CreateIntakeForm',
  'UpdateIntakeForm',
  'DeleteIntakeForm',
  'RotateIntakeFormToken',
  'SetProjectMember',
  'RemoveProjectMember',
  'CreateDocument',
  'UpdateDocument',
  'RestoreDocumentVersion',
  'DeleteDocument',
  'AddDocumentComment',
  'RotateDocumentShareToken',
  'RagSync',
  'ClipReference',
  'CreateProjectBranch',
  'AbandonProjectBranch',
  'CreateMergeRequest',
  'RefreshMergeRequest',
  'ResolveMergeConflict',
  'UpdateMergeSelection',
  'ReopenProjectBranch',
  'RebaseProjectBranch',
  'ApproveMergeRequest',
  'RejectMergeRequest',
  'MergeProjectBranch',
  'RollbackProjectMerge',
  'RestoreProjectSnapshot',
  'MergeBranchProjectConfig',
])

/** 返回某操作需要的 scope 列表（基于 resolver 权限约定）。 */
export function requiredScopesForTool(name: string): AgentScope[] {
  if (BOTH_RUN_SCOPES_TOOLS.has(name)) return ['TASKS_WRITE', 'ACTIVITY_WRITE']
  if (TASK_READ_TOOLS.has(name)) return ['TASKS_READ']
  if (ACTIVITY_READ_TOOLS.has(name)) return ['ACTIVITY_READ']
  if (WORKSPACE_READ_TOOLS.has(name)) return ['WORKSPACE_READ']
  if (TASK_WRITE_TOOLS.has(name)) return ['TASKS_WRITE']
  if (ACTIVITY_WRITE_TOOLS.has(name)) return ['ACTIVITY_WRITE']
  if (WORKSPACE_WRITE_TOOLS.has(name)) return ['WORKSPACE_WRITE']
  return ['TASKS_READ']
}

function typeToJsonSchema(type: GraphQLType): { schema: Record<string, unknown>; required: boolean } {
  if (type instanceof GraphQLNonNull) {
    const inner = typeToJsonSchema(type.ofType)
    return { schema: inner.schema, required: true }
  }
  if (type instanceof GraphQLList) {
    return { schema: { type: 'array', items: typeToJsonSchema(type.ofType).schema }, required: false }
  }
  if (type instanceof GraphQLScalarType) {
    const name = type.name
    if (name === 'Int') return { schema: { type: 'integer' }, required: false }
    if (name === 'Float') return { schema: { type: 'number' }, required: false }
    if (name === 'Boolean') return { schema: { type: 'boolean' }, required: false }
    return { schema: { type: 'string', ...(name !== 'String' && name !== 'ID' ? { description: name } : {}) }, required: false }
  }
  if (type instanceof GraphQLEnumType) {
    return {
      schema: { type: 'string', enum: type.getValues().map((value) => value.name) },
      required: false,
    }
  }
  if (type instanceof GraphQLInputObjectType) {
    const properties: Record<string, unknown> = {}
    const required: string[] = []
    for (const field of Object.values(type.getFields())) {
      const converted = typeToJsonSchema(field.type)
      properties[field.name] = {
        ...converted.schema,
        ...(field.description ? { description: field.description } : {}),
      }
      if (converted.required) required.push(field.name)
    }
    return {
      schema: {
        type: 'object',
        properties,
        ...(required.length > 0 ? { required } : {}),
        additionalProperties: false,
      },
      required: false,
    }
  }
  return { schema: {}, required: false }
}

interface BuiltTool {
  name: string
  description: string
  inputSchema: Record<string, unknown>
  kind: 'query' | 'mutation'
  scopes: AgentScope[]
  document: DocumentNode
}

function buildTools(schema: GraphQLSchema): BuiltTool[] {
  const tools: BuiltTool[] = []
  for (const operation of REMOTE_MCP_OPERATIONS) {
    if (HUMAN_ONLY_TOOLS.has(operation.name)) continue
    let document: DocumentNode
    try {
      document = parse(operation.source)
    } catch {
      continue
    }
    const definition = document.definitions.find((def) => def.kind === 'OperationDefinition')
    if (!definition || definition.kind !== 'OperationDefinition') continue
    const kind = definition.operation === 'mutation' ? 'mutation' : 'query'
    const firstSelection = definition.selectionSet.selections.find(
      (selection) => selection.kind === 'Field',
    )
    if (!firstSelection || firstSelection.kind !== 'Field') continue
    const rootField = firstSelection.name.value
    const rootType = kind === 'mutation' ? schema.getMutationType() : schema.getQueryType()
    const field = rootType?.getFields()[rootField]
    const properties: Record<string, unknown> = {}
    const required: string[] = []
    for (const variable of definition.variableDefinitions ?? []) {
      const varName = variable.variable.name.value
      const arg = field?.args.find((item) => item.name === varName)
      const type = arg?.type
      if (!type) continue
      const converted = typeToJsonSchema(type)
      properties[varName] = {
        ...converted.schema,
        ...(arg?.description ? { description: arg.description } : {}),
      }
      const hasDefault =
        variable.defaultValue !== undefined ||
        (arg?.defaultValue !== undefined && arg?.defaultValue !== null)
      if (converted.required && !hasDefault) required.push(varName)
    }
    tools.push({
      name: operation.name,
      description: `${kind === 'mutation' ? '修改' : '查询'} Working Plane：${rootField}（操作 ${operation.name}）`,
      inputSchema: {
        type: 'object',
        properties,
        ...(required.length > 0 ? { required } : {}),
        additionalProperties: false,
      },
      kind,
      scopes: requiredScopesForTool(operation.name),
      document,
    })
  }
  return tools
}

const toolCache = new WeakMap<GraphQLSchema, BuiltTool[]>()

function getTools(schema: GraphQLSchema): BuiltTool[] {
  const cached = toolCache.get(schema)
  if (cached !== undefined) return cached
  const built = buildTools(schema)
  toolCache.set(schema, built)
  return built
}

interface ToolVisibility {
  availableScopes: readonly AgentScope[]
  readOnly: boolean
}

function visibleTools(schema: GraphQLSchema, visibility: ToolVisibility): BuiltTool[] {
  const scopeSet = new Set(visibility.availableScopes)
  return getTools(schema).filter((tool) => {
    if (visibility.readOnly && (tool.kind !== 'query' || tool.scopes.some((scope) => WRITE_SCOPES.includes(scope)))) {
      return false
    }
    return tool.scopes.every((scope) => scopeSet.has(scope))
  })
}

function sendJson(res: ServerResponse, status: number, payload: unknown): void {
  res.statusCode = status
  res.setHeader('content-type', 'application/json; charset=utf-8')
  res.setHeader('cache-control', 'no-store')
  res.end(JSON.stringify(payload))
}

/** 处理远程 MCP HTTP 请求；`schema` 为主 GraphQL schema。 */
export async function handleRemoteMcpRequest(
  req: IncomingMessage,
  res: ServerResponse,
  url: URL,
  schema: GraphQLSchema,
): Promise<void> {
  const readOnlyPath = url.pathname === '/readonly/mcp' || url.searchParams.get('readonly') === '1'
  if (url.pathname !== '/mcp' && url.pathname !== '/readonly/mcp') {
    sendJson(res, 404, { error: 'Not found（远程 MCP 端点为 /mcp 与 /readonly/mcp）' })
    return
  }
  if (req.method !== 'POST') {
    res.setHeader('allow', 'POST')
    sendJson(res, 405, { jsonrpc: '2.0', id: null, error: { code: -32600, message: 'Method not allowed；请使用 POST' } })
    return
  }

  const chunks: Buffer[] = []
  let size = 0
  for await (const chunk of req) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as Uint8Array)
    size += buffer.length
    if (size > 2 * 1024 * 1024) {
      sendJson(res, 413, { jsonrpc: '2.0', id: null, error: { code: -32600, message: 'Request body too large' } })
      return
    }
    chunks.push(buffer)
  }
  let body: unknown
  try {
    body = chunks.length > 0 ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {}
  } catch {
    sendJson(res, 400, { jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } })
    return
  }

  const runtime = await resolveRequestWorkspace(req)
  await runWithWorkspace(runtime, async () => {
    const parts = await resolveContextParts(req)
    if (parts.user === null && parts.agent === null) {
      sendJson(res, 401, {
        jsonrpc: '2.0',
        id: null,
        error: { code: -32001, message: 'UNAUTHENTICATED：请提供 Authorization: Bearer wp_agent_... 或登录会话' },
      })
      return
    }
    const agent = parts.agent
    const availableScopes: readonly AgentScope[] =
      agent !== null ? agent.scopes : [...AGENT_SCOPES]
    const readOnly = readOnlyPath || (agent !== null && agent.readOnly === true)
    const visibility: ToolVisibility = { availableScopes, readOnly }
    const context: GraphQLContext = {
      account: parts.account,
      user: parts.user,
      agent: parts.agent,
      actor: parts.actor,
      workspaceId: parts.workspaceId,
      req,
      res: null,
    }

    const handleOne = async (message: unknown): Promise<unknown | null> => {
      if (typeof message !== 'object' || message === null) {
        return { jsonrpc: '2.0', id: null, error: { code: -32600, message: 'Invalid Request' } }
      }
      const request = message as {
        jsonrpc?: string
        id?: string | number | null
        method?: string
        params?: Record<string, unknown>
      }
      const hasId = request.id !== undefined && request.id !== null
      const id = request.id ?? null
      const method = request.method ?? ''
      if (!hasId && method.startsWith('notifications/')) return null
      if (method === 'initialize') {
        const requested = typeof request.params?.protocolVersion === 'string' ? request.params.protocolVersion : '2025-03-26'
        return {
          jsonrpc: '2.0',
          id,
          result: {
            protocolVersion: requested,
            capabilities: { tools: { listChanged: false } },
            serverInfo: { name: 'working-plane-remote-mcp', version: '1.0.0' },
          },
        }
      }
      if (method === 'ping') return { jsonrpc: '2.0', id, result: {} }
      if (method === 'tools/list') {
        const tools = visibleTools(schema, visibility).map((tool) => ({
          name: tool.name,
          description: tool.description,
          inputSchema: tool.inputSchema,
        }))
        return { jsonrpc: '2.0', id, result: { tools } }
      }
      if (method === 'tools/call') {
        const params = request.params ?? {}
        const name = typeof params.name === 'string' ? params.name : ''
        const args =
          typeof params.arguments === 'object' && params.arguments !== null
            ? (params.arguments as Record<string, unknown>)
            : {}
        const tool = visibleTools(schema, visibility).find((item) => item.name === name)
        if (!tool) {
          return {
            jsonrpc: '2.0',
            id,
            result: {
              content: [{ type: 'text', text: `FORBIDDEN 或未知工具：${name || '(empty)'}` }],
              isError: true,
            },
          }
        }
        const result = await execute({
          schema,
          document: tool.document,
          variableValues: args,
          contextValue: context,
          operationName: tool.name,
        })
        const text = JSON.stringify(result, null, 2)
        return {
          jsonrpc: '2.0',
          id,
          result: {
            content: [{ type: 'text', text }],
            isError: Array.isArray(result.errors) && result.errors.length > 0,
          },
        }
      }
      return { jsonrpc: '2.0', id, error: { code: -32601, message: `Method not found: ${method}` } }
    }

    const messages = Array.isArray(body) ? body : [body]
    const responses: unknown[] = []
    for (const message of messages) {
      const response = await handleOne(message)
      if (response !== null) responses.push(response)
    }
    if (responses.length === 0) {
      res.statusCode = 202
      res.setHeader('cache-control', 'no-store')
      res.end()
      return
    }
    sendJson(res, 200, Array.isArray(body) ? responses : responses[0])
  })
}
