import { mkdirSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest'

const testHome = vi.hoisted(() => {
  const base =
    process.env.TMPDIR?.replace(/\/$/, '') ||
    '/private/var/folders/f4/z0n_1n4x4pjc_v9hddtvx14r0000gp/T/opencode'
  return `${base}/wp-saved-views-test-${process.pid}-${Math.random().toString(36).slice(2)}`
})
vi.mock('node:os', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:os')>()
  return { ...actual, homedir: () => testHome }
})

import {
  initWorkspaceData,
  setDefaultWorkspaceRuntime,
  type WorkspaceRuntime,
} from '../../server/storage'
import { createProject } from '../../server/workspaceOrg'
import {
  canManageSavedView,
  canViewSavedView,
  createSavedView,
  deleteSavedView,
  getSavedView,
  listSavedViews,
  updateSavedView,
} from '../../server/savedViews'

let runtime: WorkspaceRuntime
let projectId: string

beforeEach(async () => {
  rmSync(testHome, { recursive: true, force: true })
  mkdirSync(testHome, { recursive: true })
  runtime = await initWorkspaceData(join(testHome, 'default-ws'), {
    workspaceId: `ws-saved-${Math.random().toString(36).slice(2)}`,
    name: 'Saved Views Test',
  })
  setDefaultWorkspaceRuntime(runtime)
  projectId = (await createProject({ name: 'Project A' })).id
})

afterAll(() => {
  rmSync(testHome, { recursive: true, force: true })
})

describe('SavedView storage', () => {
  it('creates, lists, updates with optimistic lock and deletes', async () => {
    const created = await createSavedView(
      {
        scope: 'project',
        projectId,
        name: '  我的待办  ',
        filters: { statuses: ['open', 'in_progress'], tag: 'Bug' },
        groupBy: 'priority',
        sortBy: 'dueDate',
        sortDirection: 'asc',
        pinned: true,
        isShared: true,
      },
      'user-1',
    )
    expect(created.name).toBe('我的待办')
    expect(created.filters).toEqual({ statuses: ['open', 'in_progress'], tag: 'Bug' })
    expect(created.ownerId).toBe('user-1')

    const workspaceView = await createSavedView(
      { name: '全局视图', filters: { query: 'agent' } },
      'user-2',
    )
    expect(workspaceView.scope).toBe('workspace')
    expect((await listSavedViews(projectId)).map((v) => v.id).sort()).toEqual(
      [created.id, workspaceView.id].sort(),
    )

    const updated = await updateSavedView(
      created.id,
      { name: '重命名', isShared: false, filters: { priorities: ['high'] } },
      { expectedVersion: 1 },
    )
    expect(updated.name).toBe('重命名')
    expect(updated.isShared).toBe(false)
    expect(updated.filters).toEqual({ priorities: ['high'] })
    expect(updated.version).toBe(2)

    await expect(
      updateSavedView(created.id, { name: '冲突' }, { expectedVersion: 1 }),
    ).rejects.toThrow('视图版本冲突')

    expect((await getSavedView(created.id))?.name).toBe('重命名')
    await deleteSavedView(created.id)
    expect(await getSavedView(created.id)).toBeNull()
    await expect(deleteSavedView(created.id)).rejects.toThrow('保存视图不存在')
  })

  it('rejects invalid input and unknown projects; visibility helpers work', async () => {
    await expect(createSavedView({ name: ' ' }, 'u1')).rejects.toThrow('视图名称不能为空')
    await expect(
      createSavedView({ name: 'x', scope: 'project', projectId: null }, 'u1'),
    ).rejects.toThrow('必须指定 projectId')
    await expect(
      createSavedView({ name: 'x', scope: 'project', projectId: 'missing' }, 'u1'),
    ).rejects.toThrow('项目不存在')

    const personal = await createSavedView({ name: 'personal', isShared: false }, 'u1')
    expect(canViewSavedView(personal, 'u1')).toBe(true)
    expect(canViewSavedView(personal, 'u2')).toBe(false)
    expect(canViewSavedView(personal, null)).toBe(false)
    expect(canViewSavedView({ ...personal, isShared: true }, 'u2')).toBe(true)
    expect(canManageSavedView(personal, 'u1', false)).toBe(true)
    expect(canManageSavedView(personal, 'u2', false)).toBe(false)
    expect(canManageSavedView(personal, 'u2', true)).toBe(true)
  })
})
