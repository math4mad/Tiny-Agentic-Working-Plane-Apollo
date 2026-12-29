/**
 * Linear P1 客户端 API：Triage / 工作流设置 / 关系 / Automations / 全局搜索与批量更新 /
 * Insights / Documents / Review 队列 / Agent guidance / MCP connectors。
 */
import { gql } from '@apollo/client'
import { apolloClient } from '@/apollo/client'

export interface TriageRule {
  id: string
  name: string
  description: string
  enabled: boolean
  order: number
  conditions: {
    origins?: string[] | null
    priorities?: string[] | null
    tags?: string[] | null
    keywords?: string[] | null
    projectId?: string | null
  }
  actions: {
    assigneeId?: string | null
    addTags?: string[] | null
    priority?: string | null
    projectId?: string | null
    expertId?: string | null
  }
  createdAt: string
  updatedAt: string
  version: number
}

export interface WorkflowSettings {
  projectId: string
  triageEnabled: boolean
  autoCompleteChildrenOnParentDone: boolean
  autoCompleteParentOnAllChildrenDone: boolean
  statusDisplay: Array<{
    status: string
    category: string
    label: string
    color: string
    order: number
  }>
  updatedAt: string
  version: number
}

export interface Automation {
  id: string
  name: string
  description: string
  projectId: string | null
  enabled: boolean
  trigger: {
    type: 'schedule' | 'task_event' | 'webhook'
    cron?: string | null
    timezone?: string | null
    event?: string | null
    filters?: Record<string, unknown> | null
  }
  role: string
  expertId: string | null
  instructions: string
  capabilities: { allowedTools: string[]; approvalPolicy: string; allowedModels: string[] }
  version: number
  createdBy: string
  createdAt: string
  updatedAt: string
  lastRunAt: string | null
  lastRunId: string | null
  lastScheduledFor: string | null
}

export interface SearchResultItem {
  kind: string
  id: string
  title: string
  subtitle: string
  uri: string
  score: number
  projectId: string | null
}

export interface TaskInsights {
  total: number
  open: number
  inProgress: number
  review: number
  completed: number
  pending: number
  blocked: number
  overdue: number
  completionRate: number
  avgLeadTimeHours: number | null
  avgCycleTimeHours: number | null
  avgReviewWaitHours: number | null
  byStatus: Array<{ status: string; count: number }>
  byPriority: Array<{ priority: string; count: number }>
  byDelegate: Array<{ key: string; label: string; kind: string; count: number; completed: number; inProgress: number }>
  byAssignee: Array<{ key: string; count: number; completed: number }>
}

export interface ReviewQueueItem {
  state: 'pending_human' | 'agent_reviewing' | 'approved' | 'changes_requested'
  activeRunId: string | null
  reviewCount: number
  lastReviewAt: string | null
  lastReviewer: { kind: string; name: string; modelId: string | null } | null
  task: { id: string; title: string; status: string; priority: string; reviewStatus: string; projectId: string | null; updatedAt: string }
  latestSubmission: { id: string; hash: string; machine: string; note: string; prUrl: string | null; commitUrl: string | null; branch: string | null; createdAt: string } | null
  codeLinks: { submissionId: string; prUrl: string | null; commitUrl: string | null; branch: string | null; createdAt: string } | null
}

export interface DocumentComment {
  id: string
  authorId: string
  authorName: string
  body: string
  createdAt: string
}

export interface DocumentItem {
  id: string
  scope: 'workspace' | 'project'
  projectId: string | null
  parentId: string | null
  title: string
  body: string
  tags: string[]
  visibility: 'workspace' | 'private'
  visibleUserIds: string[]
  templateId: string | null
  version: number
  createdAt: string
  updatedAt: string
  createdBy: string
  updatedBy: string
  shareToken: string
  publicShareToken: string | null
  publicShareCreatedAt: string | null
  publicShareCreatedBy: string | null
  publicShareViewCount: number
  publicShareLastViewedAt: string | null
  uri: string
  comments: DocumentComment[]
}

export interface DocumentVersion {
  documentId: string
  version: number
  title: string
  body: string
  updatedBy: string
  updatedAt: string
}

export interface DocumentDiffLine {
  type: 'equal' | 'added' | 'removed'
  oldLine: number | null
  newLine: number | null
  text: string
}

export interface DocumentDiff {
  documentId: string
  fromVersion: number
  toVersion: number
  additions: number
  deletions: number
  unchanged: number
  lines: DocumentDiffLine[]
}

export interface DocumentExport {
  documentId: string
  format: 'markdown' | 'html'
  filename: string
  contentType: string
  content: string
}

export interface DocumentTemplate {
  id: string
  name: string
  description: string
  title: string
  body: string
}

export interface AgentGuidanceEntry {
  scope: 'workspace' | 'project'
  projectId: string | null
  body: string
  version: number
  updatedBy: string
  updatedAt: string
  history: Array<{ version: number; body: string; updatedBy: string; updatedAt: string }>
}

export interface AgentGuidanceData {
  workspace: AgentGuidanceEntry | null
  project: AgentGuidanceEntry | null
  effective: { body: string; source: string; version: number | null; updatedBy: string | null; updatedAt: string | null }
}

export interface McpConnector {
  id: string
  name: string
  url: string
  description: string
  enabled: boolean
  allowedTools: string[]
  readOnly: boolean
  approvalPolicy: string
  allowedRoles: string[]
  createdAt: string
  updatedAt: string
  version: number
  createdBy: string
}

export interface McpConnectorProbe {
  allowed: string[]
  denied: Array<{ name: string; reason: string }>
  tools: Array<{ name: string; description: string; inputSchema: string; readOnlyHint: boolean | null }>
}

function errorText(cause: unknown, fallback: string): string {
  const errors = (cause as { graphQLErrors?: Array<{ message?: string }> }).graphQLErrors
  if (Array.isArray(errors) && typeof errors[0]?.message === 'string') return errors[0].message
  return cause instanceof Error ? cause.message : fallback
}

async function query<T, V extends Record<string, unknown>>(
  document: ReturnType<typeof gql>,
  variables: V,
  fallback: string,
): Promise<T> {
  try {
    const result = await apolloClient.query<T, V>({
      query: document,
      variables,
      fetchPolicy: 'network-only',
    })
    return result.data as T
  } catch (cause) {
    throw new Error(errorText(cause, fallback))
  }
}

async function mutate<T, V extends Record<string, unknown>>(
  document: ReturnType<typeof gql>,
  variables: V,
  fallback: string,
): Promise<T> {
  try {
    const result = await apolloClient.mutate<T, V>({ mutation: document, variables })
    if (!result.data) throw new Error(fallback)
    return result.data
  } catch (cause) {
    throw new Error(errorText(cause, fallback))
  }
}

const TASK_MINI_FIELDS = gql`
  fragment TriageTaskFields on Task {
    id
    title
    notes
    status
    priority
    projectId
    origin
    triageState
    triageReason
    duplicateOf
    triageSnoozedUntil
    tags
    assigneeId
    updatedAt
    version
  }
`

const TRIAGE_RULES_QUERY = gql`
  query TriageRules {
    triageRules {
      id
      name
      description
      enabled
      order
      version
      conditions { origins priorities tags keywords projectId }
      actions { assigneeId addTags priority projectId expertId }
      createdAt
      updatedAt
    }
  }
`

const TRIAGE_QUEUE_QUERY = gql`
  ${TASK_MINI_FIELDS}
  query TriageQueue($projectId: ID) {
    triageQueue(projectId: $projectId) {
      ...TriageTaskFields
    }
  }
`

const WORKFLOW_SETTINGS_QUERY = gql`
  query ProjectWorkflowSettings($projectId: ID!) {
    projectWorkflowSettings(projectId: $projectId) {
      projectId
      triageEnabled
      autoCompleteChildrenOnParentDone
      autoCompleteParentOnAllChildrenDone
      statusDisplay { status category label color order }
      updatedAt
      version
    }
  }
`

export async function fetchTriageQueue(projectId: string | null): Promise<Array<Record<string, unknown>>> {
  const data = await query<{ triageQueue: Array<Record<string, unknown>> }, { projectId: string | null }>(
    TRIAGE_QUEUE_QUERY,
    { projectId },
    '加载 Triage 队列失败',
  )
  return data.triageQueue
}

export async function fetchTriageRules(): Promise<TriageRule[]> {
  const data = await query<{ triageRules: TriageRule[] }, Record<string, never>>(
    TRIAGE_RULES_QUERY,
    {},
    '加载 Triage 规则失败',
  )
  return data.triageRules
}

export async function createTriageRule(input: {
  name: string
  description?: string
  enabled?: boolean
  conditions?: Record<string, unknown>
  actions?: Record<string, unknown>
}): Promise<TriageRule> {
  const data = await mutate<{ createTriageRule: TriageRule }, { input: typeof input }>(
    gql`
      mutation CreateTriageRule($input: CreateTriageRuleInput!) {
        createTriageRule(input: $input) {
          id
          name
          description
          enabled
          order
          version
          conditions { origins priorities tags keywords projectId }
          actions { assigneeId addTags priority projectId expertId }
          createdAt
          updatedAt
        }
      }
    `,
    { input },
    '创建 Triage 规则失败',
  )
  return data.createTriageRule
}

export async function deleteTriageRule(id: string): Promise<void> {
  await mutate(gql`mutation DeleteTriageRule($id: ID!) { deleteTriageRule(id: $id) }`, { id }, '删除规则失败')
}

const TRIAGE_ACTION_MUTATIONS = {
  accept: gql`
    ${TASK_MINI_FIELDS}
    mutation AcceptTriageTask($id: ID!) { acceptTriageTask(id: $id) { ...TriageTaskFields } }
  `,
  decline: gql`
    ${TASK_MINI_FIELDS}
    mutation DeclineTriageTask($id: ID!, $reason: String!) {
      declineTriageTask(id: $id, reason: $reason) { ...TriageTaskFields }
    }
  `,
  duplicate: gql`
    ${TASK_MINI_FIELDS}
    mutation MarkTriageDuplicate($id: ID!, $primaryTaskId: ID!) {
      markTriageDuplicate(id: $id, primaryTaskId: $primaryTaskId) { ...TriageTaskFields }
    }
  `,
  snooze: gql`
    ${TASK_MINI_FIELDS}
    mutation SnoozeTriageTask($id: ID!, $until: String!) {
      snoozeTriageTask(id: $id, until: $until) { ...TriageTaskFields }
    }
  `,
}

export async function triageAction(
  action: 'accept' | 'decline' | 'duplicate' | 'snooze',
  id: string,
  extra?: { reason?: string; primaryTaskId?: string; until?: string },
): Promise<void> {
  if (action === 'accept') {
    await mutate(TRIAGE_ACTION_MUTATIONS.accept, { id }, '接受分诊任务失败')
  } else if (action === 'decline') {
    await mutate(TRIAGE_ACTION_MUTATIONS.decline, { id, reason: extra?.reason ?? '' }, '拒绝任务失败')
  } else if (action === 'duplicate') {
    await mutate(TRIAGE_ACTION_MUTATIONS.duplicate, { id, primaryTaskId: extra?.primaryTaskId ?? '' }, '标记重复失败')
  } else {
    await mutate(TRIAGE_ACTION_MUTATIONS.snooze, { id, until: extra?.until ?? '' }, '稍后处理失败')
  }
}

export async function fetchWorkflowSettings(projectId: string): Promise<WorkflowSettings> {
  const data = await query<{ projectWorkflowSettings: WorkflowSettings }, { projectId: string }>(
    WORKFLOW_SETTINGS_QUERY,
    { projectId },
    '加载项目工作流设置失败',
  )
  return data.projectWorkflowSettings
}

export async function updateWorkflowSettings(input: {
  projectId: string
  triageEnabled?: boolean
  autoCompleteChildrenOnParentDone?: boolean
  autoCompleteParentOnAllChildrenDone?: boolean
  expectedVersion?: number
}): Promise<WorkflowSettings> {
  const data = await mutate<{ updateProjectWorkflowSettings: WorkflowSettings }, { input: typeof input }>(
    gql`
      mutation UpdateProjectWorkflowSettings($input: UpdateProjectWorkflowSettingsInput!) {
        updateProjectWorkflowSettings(input: $input) {
          projectId
          triageEnabled
          autoCompleteChildrenOnParentDone
          autoCompleteParentOnAllChildrenDone
          statusDisplay { status category label color order }
          updatedAt
          version
        }
      }
    `,
    { input },
    '更新工作流设置失败',
  )
  return data.updateProjectWorkflowSettings
}

const AUTOMATION_FIELDS = gql`
  fragment AutomationFields on Automation {
    id
    name
    description
    projectId
    enabled
    role
    expertId
    instructions
    version
    createdBy
    createdAt
    updatedAt
    lastRunAt
    lastRunId
    lastScheduledFor
    trigger { type cron timezone event filters { projectId fromStatus toStatus priority tag } }
    capabilities { allowedTools approvalPolicy allowedModels }
  }
`

export async function fetchAutomations(): Promise<Automation[]> {
  const data = await query<{ automations: Automation[] }, Record<string, never>>(
    gql`${AUTOMATION_FIELDS} query Automations { automations { ...AutomationFields } }`,
    {},
    '加载 Automations 失败',
  )
  return data.automations
}

export async function createAutomation(input: Record<string, unknown>): Promise<Automation> {
  const data = await mutate<{ createAutomation: Automation }, { input: Record<string, unknown> }>(
    gql`${AUTOMATION_FIELDS} mutation CreateAutomation($input: CreateAutomationInput!) {
      createAutomation(input: $input) { ...AutomationFields }
    }`,
    { input },
    '创建 Automation 失败',
  )
  return data.createAutomation
}

export async function updateAutomation(input: Record<string, unknown>): Promise<Automation> {
  const data = await mutate<{ updateAutomation: Automation }, { input: Record<string, unknown> }>(
    gql`${AUTOMATION_FIELDS} mutation UpdateAutomation($input: UpdateAutomationInput!) {
      updateAutomation(input: $input) { ...AutomationFields }
    }`,
    { input },
    '更新 Automation 失败',
  )
  return data.updateAutomation
}

export async function deleteAutomation(id: string): Promise<void> {
  await mutate(gql`mutation DeleteAutomation($id: ID!) { deleteAutomation(id: $id) }`, { id }, '删除 Automation 失败')
}

export async function runAutomationNow(id: string): Promise<void> {
  await mutate(
    gql`mutation RunAutomation($id: ID!) { runAutomation(id: $id) { runId role model durationMs } }`,
    { id },
    '运行 Automation 失败',
  )
}

export interface AutomationRunItem {
  runId: string
  taskId: string
  projectId: string | null
  role: string
  status: string
  lifecycleState: string
  automationId: string | null
  startedAt: string
  endedAt: string | null
}

export async function fetchAutomationRuns(automationId: string): Promise<AutomationRunItem[]> {
  const data = await query<{ automationRuns: AutomationRunItem[] }, { automationId: string }>(
    gql`
      query AutomationRuns($automationId: ID!) {
        automationRuns(automationId: $automationId) {
          runId
          taskId
          projectId
          role
          status
          lifecycleState
          automationId
          startedAt
          endedAt
        }
      }
    `,
    { automationId },
    '加载运行历史失败',
  )
  return data.automationRuns
}

export async function searchWorkspace(queryText: string, limit = 30): Promise<SearchResultItem[]> {
  if (queryText.trim().length === 0) return []
  const data = await query<{ search: SearchResultItem[] }, { query: string; limit: number }>(
    gql`
      query SearchWorkspace($query: String!, $limit: Int) {
        search(query: $query, limit: $limit) {
          kind id title subtitle uri score projectId
        }
      }
    `,
    { query: queryText, limit },
    '搜索失败',
  )
  return data.search
}

export async function batchUpdateTasks(input: {
  ids: string[]
  patch: Record<string, unknown>
  expectedVersions?: Array<{ id: string; version: number }>
}): Promise<{ updated: Array<{ id: string }>; failed: Array<{ id: string; error: string }> }> {
  const data = await mutate<
    { batchUpdateTasks: { updated: Array<{ id: string }>; failed: Array<{ id: string; error: string }> } },
    { input: typeof input }
  >(
    gql`
      mutation BatchUpdateTasks($input: BatchUpdateTasksInput!) {
        batchUpdateTasks(input: $input) {
          updated { id status priority assigneeId projectId tags version }
          failed { id error }
        }
      }
    `,
    { input },
    '批量更新失败',
  )
  return data.batchUpdateTasks
}

export async function fetchTaskAgentPrompt(taskId: string, maxChars?: number): Promise<string> {
  const data = await query<
    { taskAgentPrompt: string },
    { taskId: string; maxChars?: number }
  >(
    gql`
      query TaskAgentPrompt($taskId: ID!, $maxChars: Int) {
        taskAgentPrompt(taskId: $taskId, maxChars: $maxChars)
      }
    `,
    { taskId, ...(maxChars !== undefined ? { maxChars } : {}) },
    '生成 Agent prompt 失败',
  )
  return data.taskAgentPrompt
}

export async function fetchInsights(projectId: string | null): Promise<TaskInsights> {
  const data = await query<{ insights: TaskInsights }, { filter: Record<string, unknown> }>(
    gql`
      query GetInsights($filter: TaskViewFiltersInput) {
        insights(filter: $filter) {
          total open inProgress review completed pending blocked overdue completionRate
          avgLeadTimeHours avgCycleTimeHours avgReviewWaitHours
          byStatus { status count }
          byPriority { priority count }
          byDelegate { key label kind count completed inProgress }
          byAssignee { key count completed }
        }
      }
    `,
    { filter: projectId !== null ? { projectId } : {} },
    '加载 Insights 失败',
  )
  return data.insights
}

export async function fetchReviewQueue(filter: {
  state?: string | null
  projectId?: string | null
}): Promise<ReviewQueueItem[]> {
  const data = await query<{ reviewQueue: ReviewQueueItem[] }, { filter: typeof filter }>(
    gql`
      query ReviewQueue($filter: ReviewQueueFilterInput) {
        reviewQueue(filter: $filter) {
          state
          activeRunId
          reviewCount
          lastReviewAt
          lastReviewer { kind name modelId }
          task { id title status priority reviewStatus projectId updatedAt }
          latestSubmission { id hash machine note prUrl commitUrl branch createdAt }
          codeLinks { submissionId prUrl commitUrl branch createdAt }
        }
      }
    `,
    { filter },
    '加载 Review 队列失败',
  )
  return data.reviewQueue
}

const DOCUMENT_FIELDS = gql`
  fragment DocumentFields on Document {
    id
    scope
    projectId
    parentId
    title
    body
    tags
    visibility
    visibleUserIds
    templateId
    version
    createdAt
    updatedAt
    createdBy
    updatedBy
    shareToken
    publicShareToken
    publicShareCreatedAt
    publicShareCreatedBy
    publicShareViewCount
    publicShareLastViewedAt
    uri
    comments { id authorId authorName body createdAt }
  }
`

export async function fetchDocuments(projectId: string | null): Promise<DocumentItem[]> {
  const data = await query<{ documents: DocumentItem[] }, { projectId: string | null }>(
    gql`${DOCUMENT_FIELDS} query ListDocuments($projectId: ID) {
      documents(projectId: $projectId) { ...DocumentFields }
    }`,
    { projectId },
    '加载文档失败',
  )
  return data.documents
}

export async function fetchDocumentTemplates(): Promise<DocumentTemplate[]> {
  const data = await query<{ documentTemplates: DocumentTemplate[] }, Record<string, never>>(
    gql`query DocumentTemplates { documentTemplates { id name description title body } }`,
    {},
    '加载文档模板失败',
  )
  return data.documentTemplates
}

export async function createDocument(input: Record<string, unknown>): Promise<DocumentItem> {
  const data = await mutate<{ createDocument: DocumentItem }, { input: Record<string, unknown> }>(
    gql`${DOCUMENT_FIELDS} mutation CreateDocument($input: CreateDocumentInput!) {
      createDocument(input: $input) { ...DocumentFields }
    }`,
    { input },
    '创建文档失败',
  )
  return data.createDocument
}

export async function updateDocument(input: Record<string, unknown>): Promise<DocumentItem> {
  const data = await mutate<{ updateDocument: DocumentItem }, { input: Record<string, unknown> }>(
    gql`${DOCUMENT_FIELDS} mutation UpdateDocument($input: UpdateDocumentInput!) {
      updateDocument(input: $input) { ...DocumentFields }
    }`,
    { input },
    '保存文档失败',
  )
  return data.updateDocument
}

export async function deleteDocument(id: string): Promise<void> {
  await mutate(gql`mutation DeleteDocument($id: ID!) { deleteDocument(id: $id) }`, { id }, '删除文档失败')
}

export async function addDocumentComment(documentId: string, body: string): Promise<DocumentItem> {
  const data = await mutate<{ addDocumentComment: DocumentItem }, { documentId: string; body: string }>(
    gql`${DOCUMENT_FIELDS} mutation AddDocumentComment($documentId: ID!, $body: String!) {
      addDocumentComment(documentId: $documentId, body: $body) { ...DocumentFields }
    }`,
    { documentId, body },
    '添加评论失败',
  )
  return data.addDocumentComment
}

export async function rotateDocumentShareToken(id: string): Promise<DocumentItem> {
  const data = await mutate<{ rotateDocumentShareToken: DocumentItem }, { id: string }>(
    gql`${DOCUMENT_FIELDS} mutation RotateDocumentShareToken($id: ID!) {
      rotateDocumentShareToken(id: $id) { ...DocumentFields }
    }`,
    { id },
    '刷新分享链接失败',
  )
  return data.rotateDocumentShareToken
}

export async function createDocumentPublicLink(documentId: string): Promise<DocumentItem> {
  const data = await mutate<{ createDocumentPublicLink: DocumentItem }, { documentId: string }>(
    gql`${DOCUMENT_FIELDS} mutation CreateDocumentPublicLink($documentId: ID!) {
      createDocumentPublicLink(documentId: $documentId) { ...DocumentFields }
    }`,
    { documentId },
    '创建文档公开链接失败',
  )
  return data.createDocumentPublicLink
}

export async function rotateDocumentPublicLink(documentId: string): Promise<DocumentItem> {
  const data = await mutate<{ rotateDocumentPublicLink: DocumentItem }, { documentId: string }>(
    gql`${DOCUMENT_FIELDS} mutation RotateDocumentPublicLink($documentId: ID!) {
      rotateDocumentPublicLink(documentId: $documentId) { ...DocumentFields }
    }`,
    { documentId },
    '轮换文档公开链接失败',
  )
  return data.rotateDocumentPublicLink
}

export async function revokeDocumentPublicLink(documentId: string): Promise<DocumentItem> {
  const data = await mutate<{ revokeDocumentPublicLink: DocumentItem }, { documentId: string }>(
    gql`${DOCUMENT_FIELDS} mutation RevokeDocumentPublicLink($documentId: ID!) {
      revokeDocumentPublicLink(documentId: $documentId) { ...DocumentFields }
    }`,
    { documentId },
    '撤销文档公开链接失败',
  )
  return data.revokeDocumentPublicLink
}

export async function fetchDocumentVersions(documentId: string): Promise<DocumentVersion[]> {
  const data = await query<{ documentVersions: DocumentVersion[] }, { documentId: string }>(
    gql`
      query ListDocumentVersions($documentId: ID!) {
        documentVersions(documentId: $documentId) {
          documentId version title body updatedBy updatedAt
        }
      }
    `,
    { documentId },
    '加载版本历史失败',
  )
  return data.documentVersions
}

export async function fetchDocumentDiff(
  documentId: string,
  fromVersion: number,
  toVersion: number,
): Promise<DocumentDiff> {
  const data = await query<
    { documentDiff: DocumentDiff },
    { documentId: string; fromVersion: number; toVersion: number }
  >(
    gql`
      query DocumentDiff($documentId: ID!, $fromVersion: Int!, $toVersion: Int!) {
        documentDiff(documentId: $documentId, fromVersion: $fromVersion, toVersion: $toVersion) {
          documentId fromVersion toVersion additions deletions unchanged
          lines { type oldLine newLine text }
        }
      }
    `,
    { documentId, fromVersion, toVersion },
    '对比文档版本失败',
  )
  return data.documentDiff
}

export async function restoreDocumentVersion(
  documentId: string,
  version: number,
  expectedVersion?: number,
): Promise<DocumentItem> {
  const data = await mutate<
    { restoreDocumentVersion: DocumentItem },
    { documentId: string; version: number; expectedVersion?: number }
  >(
    gql`${DOCUMENT_FIELDS} mutation RestoreDocumentVersion($documentId: ID!, $version: Int!, $expectedVersion: Int) {
      restoreDocumentVersion(documentId: $documentId, version: $version, expectedVersion: $expectedVersion) { ...DocumentFields }
    }`,
    { documentId, version, ...(expectedVersion !== undefined ? { expectedVersion } : {}) },
    '恢复文档版本失败',
  )
  return data.restoreDocumentVersion
}

export async function exportDocument(
  documentId: string,
  format: 'markdown' | 'html',
): Promise<DocumentExport> {
  const data = await query<
    { documentExport: DocumentExport },
    { documentId: string; format: 'markdown' | 'html' }
  >(
    gql`
      query DocumentExport($documentId: ID!, $format: DocumentExportFormat!) {
        documentExport(documentId: $documentId, format: $format) {
          documentId format filename contentType content
        }
      }
    `,
    { documentId, format },
    '导出文档失败',
  )
  return data.documentExport
}

const GUIDANCE_FIELDS = gql`
  fragment GuidanceFields on AgentGuidanceEntry {
    scope projectId body version updatedBy updatedAt
    history { version body updatedBy updatedAt }
  }
`

export async function fetchAgentGuidance(projectId: string | null): Promise<AgentGuidanceData> {
  const data = await query<{ agentGuidance: AgentGuidanceData }, { projectId: string | null }>(
    gql`${GUIDANCE_FIELDS} query GetAgentGuidance($projectId: ID) {
      agentGuidance(projectId: $projectId) {
        workspace { ...GuidanceFields }
        project { ...GuidanceFields }
        effective { body source version updatedBy updatedAt }
      }
    }`,
    { projectId },
    '加载 Agent guidance 失败',
  )
  return data.agentGuidance
}

export async function updateAgentGuidance(input: {
  scope: 'workspace' | 'project'
  projectId?: string | null
  body: string
  expectedVersion?: number
}): Promise<AgentGuidanceEntry> {
  const data = await mutate<{ updateAgentGuidance: AgentGuidanceEntry }, { input: typeof input }>(
    gql`${GUIDANCE_FIELDS} mutation UpdateAgentGuidance($input: UpdateAgentGuidanceInput!) {
      updateAgentGuidance(input: $input) { ...GuidanceFields }
    }`,
    { input },
    '保存 Agent guidance 失败',
  )
  return data.updateAgentGuidance
}

const CONNECTOR_FIELDS = gql`
  fragment ConnectorFields on McpConnector {
    id name url description enabled allowedTools readOnly approvalPolicy allowedRoles
    createdAt updatedAt version createdBy
  }
`

export async function fetchMcpConnectors(): Promise<McpConnector[]> {
  const data = await query<{ mcpConnectors: McpConnector[] }, Record<string, never>>(
    gql`${CONNECTOR_FIELDS} query ListMcpConnectors { mcpConnectors { ...ConnectorFields } }`,
    {},
    '加载 MCP connectors 失败',
  )
  return data.mcpConnectors
}

export async function createMcpConnector(input: Record<string, unknown>): Promise<McpConnector> {
  const data = await mutate<{ createMcpConnector: McpConnector }, { input: Record<string, unknown> }>(
    gql`${CONNECTOR_FIELDS} mutation CreateMcpConnector($input: CreateMcpConnectorInput!) {
      createMcpConnector(input: $input) { ...ConnectorFields }
    }`,
    { input },
    '创建 MCP connector 失败',
  )
  return data.createMcpConnector
}

export async function updateMcpConnector(input: Record<string, unknown>): Promise<McpConnector> {
  const data = await mutate<{ updateMcpConnector: McpConnector }, { input: Record<string, unknown> }>(
    gql`${CONNECTOR_FIELDS} mutation UpdateMcpConnector($input: UpdateMcpConnectorInput!) {
      updateMcpConnector(input: $input) { ...ConnectorFields }
    }`,
    { input },
    '更新 MCP connector 失败',
  )
  return data.updateMcpConnector
}

export async function deleteMcpConnector(id: string): Promise<void> {
  await mutate(gql`mutation DeleteMcpConnector($id: ID!) { deleteMcpConnector(id: $id) }`, { id }, '删除 MCP connector 失败')
}

export async function probeMcpConnector(id: string): Promise<McpConnectorProbe> {
  const data = await query<{ probeMcpConnector: McpConnectorProbe }, { id: string }>(
    gql`
      query ProbeMcpConnector($id: ID!) {
        probeMcpConnector(id: $id) {
          allowed
          denied { name reason }
          tools { name description inputSchema readOnlyHint }
        }
      }
    `,
    { id },
    '探测 MCP connector 失败',
  )
  return data.probeMcpConnector
}
