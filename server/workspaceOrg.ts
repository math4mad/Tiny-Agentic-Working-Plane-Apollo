/**
 * 工作区组织信息（Area / Project）的 B/S 服务端存储。
 *
 * 存储位置：`<root>/.agentworkingplane/projects.json`
 * 布局：`{ "areas": Area[], "projects": Project[] }`，与当前工作区数据目录绑定，
 * 同一工作区成员共享；首次缺少文件时返回默认示例项目（与旧版前端种子一致）。
 */
import { join } from 'node:path'
import type { Area, Project, WorkspaceOrganization } from '../src/domain/workspace'
import {
  isValidEstimateSystem,
  normalizeEstimateSystem,
  type EstimateSystem,
} from '../src/domain/estimate'
import {
  normalizeProjectBranchMeta,
  normalizeProjectKind,
} from '../src/domain/projectBranch'
import {
  normalizeProjectOpenCodeUsage,
  type ProjectOpenCodeUsage,
} from '../src/domain/opencodeUsage'
import {
  enqueue,
  getDataDir,
  getDefaultWorkspaceRuntime,
  readJsonOrNull,
  workspaceInfo,
  writeTextAtomic,
} from './storage'

const ORG_FILE = 'projects.json'

const SEED_AREAS: Area[] = [
  { id: 'area-product', name: 'Product', createdAt: '2026-01-01T00:00:00.000Z' },
]

const SEED_PROJECTS: Project[] = [
  {
    id: 'project-working-plane',
    name: 'Tiny-Agentic-Working-Plane',
    areaId: 'area-product',
    description: 'Human-Agent 协作工作台',
    overview: '',
    estimateSystem: 'none',
    kind: 'main',
    parentProjectId: null,
    branch: null,
    createdAt: '2026-01-01T00:00:00.000Z',
  },
]

interface OrgFile {
  areas: Area[]
  projects: Project[]
}

function orgPath(): string {
  return join(getDataDir(), ORG_FILE)
}

function isArea(value: unknown): value is Area {
  if (typeof value !== 'object' || value === null) return false
  const item = value as Partial<Area>
  return typeof item.id === 'string' && typeof item.name === 'string' && typeof item.createdAt === 'string'
}

function isProject(value: unknown): value is Project {
  if (typeof value !== 'object' || value === null) return false
  const item = value as Partial<Project>
  return (
    typeof item.id === 'string' &&
    typeof item.name === 'string' &&
    typeof item.createdAt === 'string' &&
    (item.areaId === null || typeof item.areaId === 'string') &&
    typeof item.description === 'string'
  )
}

/** 兼容旧 projects.json：补齐 overview / estimateSystem 与项目分支字段。 */
function normalizeProject(project: Project): Project {
  const kind = normalizeProjectKind((project as Partial<Project>).kind)
  const parentProjectId =
    typeof project.parentProjectId === 'string' && project.parentProjectId.length > 0
      ? project.parentProjectId
      : null
  const branch = kind === 'branch' ? normalizeProjectBranchMeta(project.branch) : null
  return {
    ...project,
    overview: typeof project.overview === 'string' ? project.overview : '',
    estimateSystem: normalizeEstimateSystem(project.estimateSystem),
    kind: kind === 'branch' && (parentProjectId === null || branch === null) ? 'main' : kind,
    parentProjectId: kind === 'branch' ? parentProjectId : null,
    branch: kind === 'branch' ? branch : null,
    opencodeUsage: normalizeProjectOpenCodeUsage(
      (project as Partial<Project>).opencodeUsage,
    ),
  }
}

/** 无 projects.json 时的初始组织信息：默认工作区沿用示例，新工作区使用工作区名称作为默认项目。 */
async function defaultOrgFile(): Promise<OrgFile> {
  const info = await workspaceInfo()
  if (info.workspaceId === getDefaultWorkspaceRuntime().workspaceId) {
    return { areas: [...SEED_AREAS], projects: [...SEED_PROJECTS] }
  }
  const meta = (await readJsonOrNull(join(getDataDir(), 'workspace.json'))) as {
    createdAt?: unknown
  } | null
  const createdAt =
    meta !== null && typeof meta.createdAt === 'string'
      ? meta.createdAt
      : new Date().toISOString()
  return {
    areas: [],
    projects: [
      {
        id: `project-${info.workspaceId}`,
        name: info.name,
        areaId: null,
        description: '',
        overview: '',
        estimateSystem: 'none',
        kind: 'main',
        parentProjectId: null,
        branch: null,
        createdAt,
      },
    ],
  }
}

async function readOrgFile(): Promise<OrgFile> {
  const parsed = (await readJsonOrNull(orgPath())) as Partial<OrgFile> | null
  if (parsed === null || typeof parsed !== 'object') {
    return defaultOrgFile()
  }
  return {
    areas: Array.isArray(parsed.areas) ? parsed.areas.filter(isArea) : [],
    projects: Array.isArray(parsed.projects)
      ? parsed.projects.filter(isProject).map(normalizeProject)
      : [],
  }
}

async function writeOrgFile(file: OrgFile): Promise<void> {
  await writeTextAtomic(orgPath(), `${JSON.stringify(file, null, 2)}\n`)
}

/**
 * 原始组织文件读写（供需要跨文件原子写的事务型服务在 enqueue 内使用；
 * 调用方负责串行化，不要在 enqueue 外直接调用写入）。
 */
export async function readWorkspaceOrgFile(): Promise<OrgFile> {
  return readOrgFile()
}

export async function writeWorkspaceOrgFile(file: OrgFile): Promise<void> {
  await writeOrgFile(file)
}

/** 读取当前工作区的 Area / Project（含服务端 workspaceId 与工作区名称）。 */
export async function getWorkspaceOrg(): Promise<WorkspaceOrganization> {
  const [{ workspaceId, name }, file] = await Promise.all([workspaceInfo(), readOrgFile()])
  return { workspaceId, name, areas: file.areas, projects: file.projects }
}

/** 新建 Area；名称去空白后 1–64 字符。 */
export async function createArea(nameInput: string): Promise<Area> {
  const name = nameInput.trim()
  if (name.length === 0) throw new Error('Area 名称不能为空')
  if (name.length > 64) throw new Error('Area 名称不能超过 64 个字符')
  return enqueue(async () => {
    const file = await readOrgFile()
    const area: Area = {
      id: crypto.randomUUID(),
      name,
      createdAt: new Date().toISOString(),
    }
    file.areas.push(area)
    await writeOrgFile(file)
    return area
  })
}

/** 新建 Project（可选归属 Area）；名称 1–64 字符，说明 ≤200 字符。 */
export async function createProject(input: {
  name: string
  areaId?: string | null
  description?: string | null
  estimateSystem?: string | null
}): Promise<Project> {
  const name = input.name.trim()
  const description = (input.description ?? '').trim()
  if (name.length === 0) throw new Error('项目名称不能为空')
  if (name.length > 64) throw new Error('项目名称不能超过 64 个字符')
  if (description.length > 200) throw new Error('项目说明不能超过 200 个字符')
  let estimateSystem: EstimateSystem = 'none'
  if (input.estimateSystem !== undefined && input.estimateSystem !== null) {
    if (!isValidEstimateSystem(input.estimateSystem)) {
      throw new Error('Estimate 估算系统不合法（可用：none / points / categories / time）')
    }
    estimateSystem = input.estimateSystem
  }

  return enqueue(async () => {
    const file = await readOrgFile()
    let areaId = input.areaId ?? null
    if (areaId !== null && !file.areas.some((area) => area.id === areaId)) {
      // 引用了不存在的 Area 时退化为未分组，避免脏引用。
      areaId = null
    }
    const project: Project = {
      id: crypto.randomUUID(),
      name,
      areaId,
      description,
      overview: '',
      estimateSystem,
      kind: 'main',
      parentProjectId: null,
      branch: null,
      createdAt: new Date().toISOString(),
    }
    file.projects.push(project)
    await writeOrgFile(file)
    return project
  })
}

/** 更新项目的 Overview 概览文字（Markdown）；上限 20000 字符。 */
export async function updateProjectOverview(
  projectId: string,
  overviewInput: string,
): Promise<Project> {
  const overview = overviewInput.trim()
  if (overview.length > 20000) throw new Error('项目概览文字不能超过 20000 个字符')
  return enqueue(async () => {
    const file = await readOrgFile()
    const current = file.projects.find((project) => project.id === projectId)
    if (!current) throw new Error('项目不存在或无权访问')
    const updated: Project = { ...current, overview }
    file.projects = file.projects.map((project) => (project.id === projectId ? updated : project))
    await writeOrgFile(file)
    return updated
  })
}

/** 更新项目名称 / 说明（供配置即代码导入等内部调用）。 */
export async function updateProjectDetails(
  projectId: string,
  patch: { name?: string; description?: string },
): Promise<Project> {
  const nameInput = patch.name !== undefined ? patch.name.trim() : undefined
  const descriptionInput = patch.description !== undefined ? patch.description.trim() : undefined
  if (nameInput !== undefined) {
    if (nameInput.length === 0) throw new Error('项目名称不能为空')
    if (nameInput.length > 64) throw new Error('项目名称不能超过 64 个字符')
  }
  if (descriptionInput !== undefined && descriptionInput.length > 200) {
    throw new Error('项目说明不能超过 200 个字符')
  }
  return enqueue(async () => {
    const file = await readOrgFile()
    const current = file.projects.find((project) => project.id === projectId)
    if (!current) throw new Error('项目不存在或无权访问')
    const updated: Project = {
      ...current,
      ...(nameInput !== undefined ? { name: nameInput } : {}),
      ...(descriptionInput !== undefined ? { description: descriptionInput } : {}),
    }
    file.projects = file.projects.map((project) => (project.id === projectId ? updated : project))
    await writeOrgFile(file)
    return updated
  })
}

/** 更新项目级 Estimate 估算系统（none 关闭 / points / categories / time）。 */
/** 写入/清空项目上的 OpenCode Go 用量快照（供 Recurring Task 同步动作调用）。 */
export async function updateProjectOpenCodeUsage(
  projectId: string,
  usage: ProjectOpenCodeUsage | null,
): Promise<Project> {
  return enqueue(async () => {
    const file = await readOrgFile()
    const current = file.projects.find((project) => project.id === projectId)
    if (!current) throw new Error('项目不存在或无权访问')
    const normalized = normalizeProjectOpenCodeUsage(usage)
    const updated: Project = {
      ...current,
      opencodeUsage: normalized,
    }
    file.projects = file.projects.map((project) => (project.id === projectId ? updated : project))
    await writeOrgFile(file)
    return updated
  })
}

export async function updateProjectEstimateSystem(
  projectId: string,
  estimateSystemInput: string,
): Promise<Project> {
  if (!isValidEstimateSystem(estimateSystemInput)) {
    throw new Error('Estimate 估算系统不合法（可用：none / points / categories / time）')
  }
  const estimateSystem: EstimateSystem = estimateSystemInput
  return enqueue(async () => {
    const file = await readOrgFile()
    const current = file.projects.find((project) => project.id === projectId)
    if (!current) throw new Error('项目不存在或无权访问')
    const updated: Project = {
      ...current,
      estimateSystem: normalizeEstimateSystem(estimateSystem),
    }
    file.projects = file.projects.map((project) => (project.id === projectId ? updated : project))
    await writeOrgFile(file)
    return updated
  })
}
