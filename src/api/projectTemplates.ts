/**
 * Project Templates / Workflow Bundles 客户端 API（Asana P0-4）。
 */
import { apolloClient } from '@/apollo/client'
import {
  CREATE_PROJECT_FROM_TEMPLATE_MUTATION,
  PROJECT_TEMPLATES_QUERY,
  PROJECT_TEMPLATE_QUERY,
} from '@/apollo/projectTemplateGraphql'
import type { Project } from '@/domain/workspace'

export interface ProjectTemplateSummary {
  id: string
  name: string
  category: string
  icon: string
  description: string
  highlights: string[]
  estimateSystem: string
  starterTaskCount: number
  savedViewCount: number
  skillCount: number
  workflowSummary: string
}

export interface ProjectTemplatePreview {
  template: ProjectTemplateSummary
  package: Record<string, unknown>
  yaml: string
  json: string
}

export async function fetchProjectTemplates(): Promise<ProjectTemplateSummary[]> {
  const result = await apolloClient.query<{ projectTemplates: ProjectTemplateSummary[] }>({
    query: PROJECT_TEMPLATES_QUERY,
    fetchPolicy: 'network-only',
  })
  return result.data?.projectTemplates ?? []
}

export async function fetchProjectTemplate(id: string): Promise<ProjectTemplatePreview> {
  const result = await apolloClient.query<
    { projectTemplate: ProjectTemplatePreview | null },
    { id: string }
  >({
    query: PROJECT_TEMPLATE_QUERY,
    variables: { id },
    fetchPolicy: 'network-only',
  })
  const preview = result.data?.projectTemplate
  if (!preview) throw new Error('加载项目模板失败')
  return preview
}

export async function createProjectFromTemplate(input: {
  templateId: string
  name?: string | null
  description?: string | null
  areaId?: string | null
}): Promise<{ project: Project; importResult: unknown }> {
  const result = await apolloClient.mutate<
    { createProjectFromTemplate: { project: Project; importResult: unknown } },
    { input: typeof input }
  >({
    mutation: CREATE_PROJECT_FROM_TEMPLATE_MUTATION,
    variables: { input },
  })
  const created = result.data?.createProjectFromTemplate
  if (!created) throw new Error('从模板创建项目失败：服务端未返回结果')
  return created
}
