/**
 * Asana 吸纳 P0-4：Project Templates / Workflow Bundles 画廊服务。
 *
 * - 读取内置模板摘要与预览（YAML / JSON / Project Config 包）；
 * - 一键从模板创建项目：createProject + importProjectConfig（merge，安全应用配置与 starter tasks）；
 * - 不新增存储文件，模板定义在 src/domain/projectTemplate.ts。
 */
import { stringify as stringifyYaml } from 'yaml'
import {
  buildProjectTemplatePackage,
  getProjectTemplateDef,
  listProjectTemplateDefs,
  summarizeProjectTemplate,
  type ProjectTemplateDef,
} from '../src/domain/projectTemplate'
import {
  importProjectConfig,
  type ProjectConfigImportActor,
  type ProjectConfigImportResult,
} from './projectConfig'
import { createProject } from './workspaceOrg'
import type { Project } from '../src/domain/workspace'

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
  package: ReturnType<typeof buildProjectTemplatePackage>
  yaml: string
  json: string
}

export interface CreateProjectFromTemplateInput {
  templateId: string
  name?: string | null
  description?: string | null
  areaId?: string | null
}

export interface CreateProjectFromTemplateResult {
  project: Project
  importResult: ProjectConfigImportResult
}

export function listProjectTemplates(): ProjectTemplateSummary[] {
  return listProjectTemplateDefs().map(summarizeProjectTemplate)
}

export function getProjectTemplatePreview(id: string): ProjectTemplatePreview | null {
  const template = getProjectTemplateDef(id)
  if (template === null) return null
  const pkg = buildProjectTemplatePackage(template)
  return {
    template: summarizeProjectTemplate(template),
    package: pkg,
    yaml: stringifyYaml(pkg),
    json: JSON.stringify(pkg, null, 2),
  }
}

function requireTemplate(id: string): ProjectTemplateDef {
  const template = getProjectTemplateDef(id)
  if (template === null) throw new Error('项目模板不存在')
  return template
}

/** 从模板创建项目并应用配置包（Human owner/admin 由 resolver 校验）。 */
export async function createProjectFromTemplate(
  input: CreateProjectFromTemplateInput,
  actor: ProjectConfigImportActor,
): Promise<CreateProjectFromTemplateResult> {
  const template = requireTemplate(input.templateId)
  const name =
    typeof input.name === 'string' && input.name.trim().length > 0
      ? input.name.trim()
      : template.name
  const project = await createProject({
    name,
    areaId: input.areaId ?? null,
    description:
      typeof input.description === 'string' && input.description.trim().length > 0
        ? input.description.trim()
        : template.description,
    estimateSystem: template.estimateSystem,
  })
  const pkg = buildProjectTemplatePackage(template, { projectName: project.name })
  const importResult = await importProjectConfig(project.id, JSON.stringify(pkg), {
    dryRun: false,
    conflictPolicy: 'merge',
    actor,
  })
  return { project, importResult }
}
