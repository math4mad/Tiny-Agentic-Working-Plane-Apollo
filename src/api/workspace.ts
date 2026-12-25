/**
 * 工作区 / 上下文地图 / 研究报告 API（客户端契约层，Apollo Client）。
 *
 * 数据来自 Node Apollo Server 与 `<root>/.agentworkingplane/`，浏览器直接可用。
 */
import { apolloClient } from '@/apollo/client'
import {
  CONTEXT_MAP_QUERY,
  CREATE_RESEARCH_MUTATION,
  RESEARCH_BODY_QUERY,
  RESEARCH_REPORTS_QUERY,
  WORKSPACE_QUERY,
} from '@/apollo/workspaceGraphql'
import type {
  ContextEntry,
  ContextKind,
  ContextMap,
  ResearchCreateInput,
  ResearchReport,
  WorkspaceInfo,
} from '@/shared/workspaceApi'

interface WorkspaceData {
  workspace: WorkspaceInfo
}

interface ContextMapData {
  contextMap: {
    version: number
    generatedAt: string
    entries: Array<Omit<ContextEntry, 'kind'> & { kind: string }>
  }
}

interface ResearchListData {
  researchReports: ResearchReport[]
}

interface ResearchCreateData {
  createResearch: ResearchReport
}

interface ResearchBodyData {
  researchBody: string
}

/** 把 GraphQL 枚举 task_note 映射回领域层的 task-note。 */
function normalizeContextKind(kind: string): ContextKind {
  return kind === 'task_note' ? 'task-note' : (kind as ContextKind)
}

/** 读取工作区信息。 */
export async function fetchWorkspaceInfo(): Promise<WorkspaceInfo | null> {
  const result = await apolloClient.query<WorkspaceData>({
    query: WORKSPACE_QUERY,
    fetchPolicy: 'network-only',
  })
  return result.data?.workspace ?? null
}

/** 读取（并重建）上下文地图。 */
export async function fetchContextMap(): Promise<ContextMap | null> {
  const result = await apolloClient.query<ContextMapData>({
    query: CONTEXT_MAP_QUERY,
    fetchPolicy: 'network-only',
  })
  const context = result.data?.contextMap
  if (!context) return null
  return {
    version: context.version,
    generatedAt: context.generatedAt,
    entries: context.entries.map((entry) => ({
      ...entry,
      kind: normalizeContextKind(entry.kind),
    })),
  }
}

/** 读取研究报告列表。 */
export async function fetchResearchReports(): Promise<ResearchReport[]> {
  const result = await apolloClient.query<ResearchListData>({
    query: RESEARCH_REPORTS_QUERY,
    fetchPolicy: 'network-only',
  })
  return result.data?.researchReports ?? []
}

/** 新建研究报告。 */
export async function createResearchReport(
  input: ResearchCreateInput,
): Promise<ResearchReport> {
  const result = await apolloClient.mutate<ResearchCreateData, { input: ResearchCreateInput }>({
    mutation: CREATE_RESEARCH_MUTATION,
    variables: { input },
  })
  const report = result.data?.createResearch
  if (!report) throw new Error('新建研究报告失败：服务端未返回结果')
  return report
}

/** 读取报告正文。 */
export async function fetchResearchBody(id: string): Promise<string> {
  const result = await apolloClient.query<ResearchBodyData, { id: string }>({
    query: RESEARCH_BODY_QUERY,
    variables: { id },
    fetchPolicy: 'network-only',
  })
  const body = result.data?.researchBody
  if (body === undefined) throw new Error('读取研究报告正文失败')
  return body
}
