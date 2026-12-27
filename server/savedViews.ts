/**
 * 自定义保存视图（Saved View）的 B/S 服务端存储：
 * `<workspace dataDir>/saved-views.json`。
 *
 * - SavedView 只保存视图配置（筛选/分组/排序/展示/共享），不保存任务副本；
 * - 共享视图（isShared）对工作区成员可见；个人视图仅 ownerId 可见；
 * - 列表读取时调用方按可见性过滤；写操作由 resolver 做身份校验后传入 actorId。
 */
import { join } from 'node:path'
import {
  normalizeSavedViewGroupBy,
  normalizeSavedViewLayout,
  normalizeSavedViewScope,
  normalizeSavedViewSortBy,
  normalizeSavedViewSortDirection,
  normalizeTaskViewFilters,
  normalizeVisibleFields,
  type SavedView,
  type SavedViewDraft,
  type SavedViewPatch,
} from '../src/domain/savedView'
import {
  enqueue,
  getDataDir,
  readJsonOrNull,
  writeTextAtomic,
} from './storage'
import { getWorkspaceOrg } from './workspaceOrg'

const INDEX_FILE = 'saved-views.json'
const MAX_NAME_LENGTH = 80
const MAX_DESCRIPTION_LENGTH = 300

interface SavedViewsIndex {
  views: SavedView[]
}

function indexPath(): string {
  return join(getDataDir(), INDEX_FILE)
}

function isSavedView(value: unknown): value is SavedView {
  if (typeof value !== 'object' || value === null) return false
  const item = value as Partial<SavedView>
  return (
    typeof item.id === 'string' &&
    typeof item.name === 'string' &&
    (item.scope === 'workspace' || item.scope === 'project') &&
    (item.projectId === null || typeof item.projectId === 'string') &&
    typeof item.createdAt === 'string' &&
    typeof item.updatedAt === 'string' &&
    typeof item.version === 'number'
  )
}

async function readIndex(): Promise<SavedViewsIndex> {
  const parsed = (await readJsonOrNull(indexPath())) as Partial<SavedViewsIndex> | null
  if (parsed === null || typeof parsed !== 'object' || !Array.isArray(parsed.views)) {
    return { views: [] }
  }
  return {
    views: parsed.views
      .filter(isSavedView)
      .map((view) => ({
        ...view,
        description: typeof view.description === 'string' ? view.description : '',
        visibleFields: normalizeVisibleFields(view.visibleFields),
        filters: normalizeTaskViewFilters(view.filters),
        groupBy: normalizeSavedViewGroupBy(view.groupBy),
        sortBy: normalizeSavedViewSortBy(view.sortBy),
        sortDirection: normalizeSavedViewSortDirection(view.sortDirection),
        layout: normalizeSavedViewLayout(view.layout),
        isShared: view.isShared === true,
        pinned: view.pinned === true,
        ownerId: typeof view.ownerId === 'string' ? view.ownerId : null,
        version: view.version > 0 ? Math.floor(view.version) : 1,
      })),
  }
}

async function writeIndex(index: SavedViewsIndex): Promise<void> {
  await writeTextAtomic(indexPath(), `${JSON.stringify(index, null, 2)}\n`)
}

function validateName(raw: unknown): string {
  if (typeof raw !== 'string') throw new Error('视图名称不能为空')
  const name = raw.trim()
  if (name.length === 0) throw new Error('视图名称不能为空')
  if (name.length > MAX_NAME_LENGTH) throw new Error(`视图名称不能超过 ${MAX_NAME_LENGTH} 个字符`)
  return name
}

function validateDescription(raw: unknown): string {
  if (raw === undefined || raw === null) return ''
  if (typeof raw !== 'string') throw new Error('视图说明不合法')
  const description = raw.trim()
  if (description.length > MAX_DESCRIPTION_LENGTH) {
    throw new Error(`视图说明不能超过 ${MAX_DESCRIPTION_LENGTH} 个字符`)
  }
  return description
}

function validateScopeProject(
  scope: SavedView['scope'],
  projectId: string | null,
): string | null {
  if (scope === 'workspace') return null
  if (projectId === null || projectId.trim().length === 0) {
    throw new Error('项目视图必须指定 projectId')
  }
  return projectId.trim()
}

async function requireProject(projectId: string): Promise<void> {
  const org = await getWorkspaceOrg()
  if (!org.projects.some((project) => project.id === projectId)) {
    throw new Error('项目不存在或无权访问')
  }
}

/** 列出全部 SavedView（按 pinned 降序、更新时间降序）；projectId 传入时包含 workspace 视图与该项目视图。 */
export async function listSavedViews(projectId?: string | null): Promise<SavedView[]> {
  const index = await readIndex()
  const filtered = index.views.filter((view) => {
    if (projectId === undefined || projectId === null) return true
    return view.scope === 'workspace' || view.projectId === projectId
  })
  return filtered.sort(
    (a, b) =>
      Number(b.pinned) - Number(a.pinned) ||
      b.updatedAt.localeCompare(a.updatedAt) ||
      a.name.localeCompare(b.name),
  )
}

/** 按 id 读取 SavedView。 */
export async function getSavedView(id: string): Promise<SavedView | null> {
  const index = await readIndex()
  return index.views.find((view) => view.id === id) ?? null
}

/** 创建 SavedView。 */
export async function createSavedView(
  input: SavedViewDraft,
  ownerId: string | null,
): Promise<SavedView> {
  const name = validateName(input.name)
  const description = validateDescription(input.description)
  const scope = normalizeSavedViewScope(input.scope)
  const projectId = validateScopeProject(
    scope,
    typeof input.projectId === 'string' && input.projectId.trim().length > 0
      ? input.projectId.trim()
      : null,
  )
  if (projectId !== null) await requireProject(projectId)

  const now = new Date().toISOString()
  const view: SavedView = {
    id: crypto.randomUUID(),
    scope,
    projectId,
    name,
    description,
    filters: normalizeTaskViewFilters(input.filters),
    groupBy: normalizeSavedViewGroupBy(input.groupBy),
    sortBy: normalizeSavedViewSortBy(input.sortBy),
    sortDirection: normalizeSavedViewSortDirection(input.sortDirection),
    layout: normalizeSavedViewLayout(input.layout),
    visibleFields: normalizeVisibleFields(input.visibleFields),
    isShared: input.isShared === true,
    pinned: input.pinned === true,
    ownerId,
    createdAt: now,
    updatedAt: now,
    version: 1,
  }
  return enqueue(async () => {
    const index = await readIndex()
    index.views.push(view)
    await writeIndex(index)
    return view
  })
}

/** 更新 SavedView（仅修改传入字段）；支持 expectedVersion 乐观锁。 */
export async function updateSavedView(
  id: string,
  patch: SavedViewPatch,
  options: { expectedVersion?: number } = {},
): Promise<SavedView> {
  const cleaned: SavedViewPatch = {}
  if (patch.name !== undefined) cleaned.name = validateName(patch.name)
  if (patch.description !== undefined) cleaned.description = validateDescription(patch.description)
  if (patch.filters !== undefined) cleaned.filters = normalizeTaskViewFilters(patch.filters)
  if (patch.groupBy !== undefined) cleaned.groupBy = normalizeSavedViewGroupBy(patch.groupBy)
  if (patch.sortBy !== undefined) cleaned.sortBy = normalizeSavedViewSortBy(patch.sortBy)
  if (patch.sortDirection !== undefined) {
    cleaned.sortDirection = normalizeSavedViewSortDirection(patch.sortDirection)
  }
  if (patch.layout !== undefined) cleaned.layout = normalizeSavedViewLayout(patch.layout)
  if (patch.visibleFields !== undefined) {
    cleaned.visibleFields = normalizeVisibleFields(patch.visibleFields)
  }
  if (patch.isShared !== undefined) cleaned.isShared = patch.isShared === true
  if (patch.pinned !== undefined) cleaned.pinned = patch.pinned === true
  if (patch.scope !== undefined) cleaned.scope = normalizeSavedViewScope(patch.scope)
  if (patch.projectId !== undefined) {
    cleaned.projectId =
      typeof patch.projectId === 'string' && patch.projectId.trim().length > 0
        ? patch.projectId.trim()
        : null
  }

  return enqueue(async () => {
    const index = await readIndex()
    const current = index.views.find((view) => view.id === id)
    if (current === undefined) throw new Error('保存视图不存在或已被删除')
    if (options.expectedVersion !== undefined && options.expectedVersion !== current.version) {
      throw new Error(`视图版本冲突：当前版本为 ${current.version}，请刷新后重试`)
    }
    const scope = cleaned.scope ?? current.scope
    const nextProjectId =
      cleaned.projectId !== undefined ? cleaned.projectId : current.projectId
    const projectId = validateScopeProject(scope, nextProjectId)
    if (projectId !== null) await requireProject(projectId)
    const updated: SavedView = {
      ...current,
      name: cleaned.name ?? current.name,
      description: cleaned.description ?? current.description,
      filters: cleaned.filters ?? current.filters,
      groupBy: cleaned.groupBy ?? current.groupBy,
      sortBy: cleaned.sortBy ?? current.sortBy,
      sortDirection: cleaned.sortDirection ?? current.sortDirection,
      layout: cleaned.layout ?? current.layout,
      visibleFields: cleaned.visibleFields ?? current.visibleFields,
      isShared: cleaned.isShared ?? current.isShared,
      pinned: cleaned.pinned ?? current.pinned,
      scope,
      projectId,
      updatedAt: new Date().toISOString(),
      version: current.version + 1,
    }
    index.views = index.views.map((view) => (view.id === id ? updated : view))
    await writeIndex(index)
    return updated
  })
}

/** 删除 SavedView。 */
export async function deleteSavedView(id: string): Promise<void> {
  await enqueue(async () => {
    const index = await readIndex()
    if (!index.views.some((view) => view.id === id)) {
      throw new Error('保存视图不存在或已被删除')
    }
    index.views = index.views.filter((view) => view.id !== id)
    await writeIndex(index)
  })
}

/** 共享视图对工作区成员可见；个人视图仅 owner 可见；owner 始终可见自己的视图。 */
export function canViewSavedView(
  view: Pick<SavedView, 'isShared' | 'ownerId'>,
  principalId: string | null,
): boolean {
  return view.isShared || (principalId !== null && view.ownerId === principalId)
}

/** 视图所有者或工作区管理者可编辑 / 删除。 */
export function canManageSavedView(
  view: Pick<SavedView, 'ownerId'>,
  principalId: string | null,
  isWorkspaceManager: boolean,
): boolean {
  return isWorkspaceManager || (principalId !== null && view.ownerId === principalId)
}
