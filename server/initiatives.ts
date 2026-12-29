/**
 * Plane P2-3a：轻量 Initiative 存储（`<dataDir>/initiatives.json`，additive）。
 */
import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import {
  normalizeInitiativeDescription,
  normalizeInitiativePriority,
  normalizeInitiativeProjectIds,
  normalizeInitiativeStatus,
  normalizeInitiativeStored,
  normalizeInitiativeTargetDate,
  validateInitiativeTitle,
  type Initiative,
} from '../src/domain/initiative'
import { enqueue, getDataDir, readJsonOrNull, writeTextAtomic } from './storage'
import { getWorkspaceOrg } from './workspaceOrg'
import { getWorkspaceRecord } from './workspaces'

const INITIATIVES_FILE = 'initiatives.json'

interface InitiativesIndex {
  initiatives: Initiative[]
}

function indexPath(): string {
  return join(getDataDir(), INITIATIVES_FILE)
}

async function readIndex(): Promise<InitiativesIndex> {
  const parsed = (await readJsonOrNull(indexPath())) as Partial<InitiativesIndex> | null
  if (parsed === null || typeof parsed !== 'object' || !Array.isArray(parsed.initiatives)) {
    return { initiatives: [] }
  }
  return {
    initiatives: parsed.initiatives
      .map(normalizeInitiativeStored)
      .filter((item): item is Initiative => item !== null),
  }
}

async function writeIndex(index: InitiativesIndex): Promise<void> {
  await writeTextAtomic(indexPath(), `${JSON.stringify(index, null, 2)}\n`)
}

async function validateProjectIds(projectIds: string[]): Promise<void> {
  const org = await getWorkspaceOrg()
  for (const id of projectIds) {
    if (!org.projects.some((project) => project.id === id)) {
      throw new Error(`关联项目不存在：${id}`)
    }
  }
}

async function validateOwner(ownerId: string | null): Promise<void> {
  if (ownerId === null) return
  const org = await getWorkspaceOrg()
  const record = await getWorkspaceRecord(org.workspaceId)
  if (record === null || !record.members.includes(ownerId)) {
    throw new Error('负责人必须是当前工作区成员')
  }
}

function validateParent(
  initiatives: readonly Initiative[],
  selfId: string | null,
  parentId: string | null | undefined,
): string | null {
  if (parentId === undefined || parentId === null) return null
  const normalized = parentId.trim()
  if (normalized.length === 0) return null
  if (selfId !== null && normalized === selfId) throw new Error('Initiative 不能关联自己为父级')
  const parent = initiatives.find((item) => item.id === normalized)
  if (!parent) throw new Error('父 Initiative 不存在')
  if (parent.parentId !== null) throw new Error('Initiative 仅支持单层父级')
  return normalized
}

export async function listInitiatives(): Promise<Initiative[]> {
  const index = await readIndex()
  return [...index.initiatives].sort(
    (a, b) => b.updatedAt.localeCompare(a.updatedAt) || a.title.localeCompare(b.title),
  )
}

export async function getInitiative(id: string): Promise<Initiative | null> {
  const index = await readIndex()
  return index.initiatives.find((item) => item.id === id) ?? null
}

export async function createInitiative(
  input: {
    title: string
    description?: string | null
    status?: string | null
    priority?: string | null
    ownerId?: string | null
    targetDate?: string | null
    projectIds?: string[] | null
    parentId?: string | null
  },
  createdBy: string,
): Promise<Initiative> {
  const title = validateInitiativeTitle(input.title)
  const description = normalizeInitiativeDescription(input.description)
  const status = normalizeInitiativeStatus(input.status)
  const priority = normalizeInitiativePriority(input.priority)
  const ownerId = typeof input.ownerId === 'string' && input.ownerId.trim().length > 0 ? input.ownerId.trim() : null
  const targetDate = normalizeInitiativeTargetDate(input.targetDate)
  const projectIds = normalizeInitiativeProjectIds(input.projectIds)
  await validateProjectIds(projectIds)
  await validateOwner(ownerId)
  const now = new Date().toISOString()
  return enqueue(async () => {
    const index = await readIndex()
    const parentId = validateParent(index.initiatives, null, input.parentId)
    const initiative: Initiative = {
      id: randomUUID(),
      title,
      description,
      status,
      priority,
      ownerId,
      targetDate,
      projectIds,
      parentId,
      version: 1,
      createdAt: now,
      updatedAt: now,
      createdBy,
    }
    index.initiatives.push(initiative)
    await writeIndex(index)
    return initiative
  })
}

export async function updateInitiative(
  id: string,
  patch: {
    title?: string | null
    description?: string | null
    status?: string | null
    priority?: string | null
    ownerId?: string | null
    targetDate?: string | null
    projectIds?: string[] | null
    parentId?: string | null
    expectedVersion?: number | null
  },
): Promise<Initiative> {
  return enqueue(async () => {
    const index = await readIndex()
    const position = index.initiatives.findIndex((item) => item.id === id)
    if (position < 0) throw new Error('Initiative 不存在')
    const current = index.initiatives[position]
    if (
      patch.expectedVersion !== undefined &&
      patch.expectedVersion !== null &&
      patch.expectedVersion !== current.version
    ) {
      throw new Error(`Initiative 版本冲突：当前版本为 ${current.version}，请刷新后重试`)
    }
    const nextProjectIds =
      patch.projectIds !== undefined ? normalizeInitiativeProjectIds(patch.projectIds) : current.projectIds
    await validateProjectIds(nextProjectIds)
    const nextOwnerId =
      patch.ownerId !== undefined
        ? typeof patch.ownerId === 'string' && patch.ownerId.trim().length > 0
          ? patch.ownerId.trim()
          : null
        : current.ownerId
    await validateOwner(nextOwnerId)
    const next: Initiative = {
      ...current,
      title: patch.title !== undefined && patch.title !== null ? validateInitiativeTitle(patch.title) : current.title,
      description: patch.description !== undefined ? normalizeInitiativeDescription(patch.description) : current.description,
      status: patch.status !== undefined && patch.status !== null ? normalizeInitiativeStatus(patch.status) : current.status,
      priority: patch.priority !== undefined && patch.priority !== null ? normalizeInitiativePriority(patch.priority) : current.priority,
      ownerId: nextOwnerId,
      targetDate: patch.targetDate !== undefined ? normalizeInitiativeTargetDate(patch.targetDate) : current.targetDate,
      projectIds: nextProjectIds,
      parentId: patch.parentId !== undefined ? validateParent(index.initiatives, id, patch.parentId) : current.parentId,
      version: current.version + 1,
      updatedAt: new Date().toISOString(),
    }
    index.initiatives[position] = next
    await writeIndex(index)
    return next
  })
}

export async function deleteInitiative(id: string): Promise<boolean> {
  return enqueue(async () => {
    const index = await readIndex()
    const exists = index.initiatives.some((item) => item.id === id)
    if (!exists) throw new Error('Initiative 不存在')
    const next = index.initiatives
      .filter((item) => item.id !== id)
      .map((item) =>
        item.parentId === id ? { ...item, parentId: null, version: item.version + 1, updatedAt: new Date().toISOString() } : item,
      )
    await writeIndex({ initiatives: next })
    return true
  })
}
