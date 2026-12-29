/**
 * 项目级工作流设置存储：`<workspace dataDir>/project-workflow.json`
 * 布局：`{ settings: Record<projectId, ProjectWorkflowSettings> }`。
 */
import { join } from 'node:path'
import {
  applyProjectWorkflowSettingsPatch,
  defaultProjectWorkflowSettings,
  normalizeProjectWorkflowSettings,
  type ProjectWorkflowSettings,
  type ProjectWorkflowSettingsPatch,
} from '../src/domain/workflowSettings'
import { enqueue, getDataDir, readJsonOrNull, writeTextAtomic } from './storage'
import { getWorkspaceOrg } from './workspaceOrg'

const SETTINGS_FILE = 'project-workflow.json'

interface WorkflowSettingsIndex {
  settings: Record<string, ProjectWorkflowSettings>
}

function indexPath(): string {
  return join(getDataDir(), SETTINGS_FILE)
}

async function readIndex(): Promise<WorkflowSettingsIndex> {
  const parsed = (await readJsonOrNull(indexPath())) as Partial<WorkflowSettingsIndex> | null
  const raw =
    parsed !== null && typeof parsed === 'object' && typeof parsed.settings === 'object' && parsed.settings !== null
      ? parsed.settings
      : {}
  const settings: Record<string, ProjectWorkflowSettings> = {}
  for (const [projectId, value] of Object.entries(raw)) {
    settings[projectId] = normalizeProjectWorkflowSettings(projectId, value)
  }
  return { settings }
}

async function writeIndex(index: WorkflowSettingsIndex): Promise<void> {
  await writeTextAtomic(indexPath(), `${JSON.stringify(index, null, 2)}\n`)
}

/** 读取某项目的工作流设置；未保存时返回默认值（不写盘）。 */
export async function getProjectWorkflowSettings(
  projectId: string,
): Promise<ProjectWorkflowSettings> {
  const index = await readIndex()
  return index.settings[projectId] ?? defaultProjectWorkflowSettings(projectId)
}

/** 项目是否开启 Triage 分诊；projectId 为空返回 false。 */
export async function isProjectTriageEnabled(projectId: string | null): Promise<boolean> {
  if (projectId === null || projectId.trim().length === 0) return false
  const settings = await getProjectWorkflowSettings(projectId)
  return settings.triageEnabled
}

/** 项目是否开启轻量 Time Tracking（默认关闭）。 */
export async function isProjectTimeTrackingEnabled(projectId: string | null): Promise<boolean> {
  if (projectId === null || projectId.trim().length === 0) return false
  const settings = await getProjectWorkflowSettings(projectId)
  return settings.timeTrackingEnabled
}

/** 更新项目工作流设置（支持 expectedVersion 乐观锁）。 */
export async function updateProjectWorkflowSettings(
  projectId: string,
  patch: ProjectWorkflowSettingsPatch,
  options: { expectedVersion?: number | null } = {},
): Promise<ProjectWorkflowSettings> {
  const org = await getWorkspaceOrg()
  if (!org.projects.some((project) => project.id === projectId)) {
    throw new Error('项目不存在或无权访问')
  }
  return enqueue(async () => {
    const index = await readIndex()
    const current = index.settings[projectId] ?? defaultProjectWorkflowSettings(projectId)
    if (
      options.expectedVersion !== undefined &&
      options.expectedVersion !== null &&
      options.expectedVersion !== current.version
    ) {
      throw new Error(
        `项目工作流设置版本冲突：当前版本为 ${current.version}，请刷新后重试`,
      )
    }
    const next: ProjectWorkflowSettings = {
      ...applyProjectWorkflowSettingsPatch(current, patch),
      updatedAt: new Date().toISOString(),
      version: current.version + 1,
    }
    index.settings[projectId] = next
    await writeIndex(index)
    return next
  })
}

/** 列出所有已保存的项目工作流设置（测试 / 管理用）。 */
export async function listProjectWorkflowSettings(): Promise<ProjectWorkflowSettings[]> {
  const index = await readIndex()
  return Object.values(index.settings).sort((a, b) => a.projectId.localeCompare(b.projectId))
}
