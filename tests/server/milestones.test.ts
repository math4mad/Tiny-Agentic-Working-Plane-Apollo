import { mkdirSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest'

const testHome = vi.hoisted(() => {
  const base =
    process.env.TMPDIR?.replace(/\/$/, '') ||
    '/private/var/folders/f4/z0n_1n4x4pjc_v9hddtvx14r0000gp/T/opencode'
  return `${base}/wp-milestones-test-${process.pid}-${Math.random().toString(36).slice(2)}`
})
vi.mock('node:os', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:os')>()
  return { ...actual, homedir: () => testHome }
})

import {
  initWorkspaceData,
  readTasks,
  setDefaultWorkspaceRuntime,
  type WorkspaceRuntime,
} from '../../server/storage'
import { createProject } from '../../server/workspaceOrg'
import { createTask } from '../../server/tasks'
import {
  assertMilestoneForTask,
  createMilestone,
  createProjectUpdate,
  deleteMilestone,
  deleteProjectUpdate,
  listMilestones,
  listProjectUpdates,
  updateMilestone,
  updateProjectUpdate,
} from '../../server/milestones'

let runtime: WorkspaceRuntime
let projectId: string
let otherProjectId: string

beforeEach(async () => {
  rmSync(testHome, { recursive: true, force: true })
  mkdirSync(testHome, { recursive: true })
  runtime = await initWorkspaceData(join(testHome, 'default-ws'), {
    workspaceId: `ws-ms-${Math.random().toString(36).slice(2)}`,
    name: 'Milestones Test',
  })
  setDefaultWorkspaceRuntime(runtime)
  projectId = (await createProject({ name: 'Project A' })).id
  otherProjectId = (await createProject({ name: 'Project B' })).id
})

afterAll(() => {
  rmSync(testHome, { recursive: true, force: true })
})

describe('Milestones storage', () => {
  it('creates, orders, updates with lock and deletes clearing tasks association', async () => {
    const m1 = await createMilestone({ projectId, title: '  M1 ', targetDate: '2026-02-01' })
    const m2 = await createMilestone({ projectId, title: 'M2', description: 'desc' })
    const other = await createMilestone({ projectId: otherProjectId, title: 'Other' })
    expect(m1.title).toBe('M1')
    expect(m1.order).toBe(0)
    expect(m2.order).toBe(1)
    expect((await listMilestones(projectId)).map((m) => m.id)).toEqual([m1.id, m2.id])

    const task = await createTask({
      title: 'Task in milestone',
      projectId,
      milestoneId: m1.id,
    })
    expect(task.milestoneId).toBe(m1.id)
    await assertMilestoneForTask(m1.id, projectId)
    await expect(assertMilestoneForTask(other.id, projectId)).rejects.toThrow('不属于当前项目')
    await expect(assertMilestoneForTask(m1.id, null)).rejects.toThrow('必须先为任务指定项目')

    const updated = await updateMilestone(m1.id, { title: 'M1 updated', targetDate: null }, { expectedVersion: 1 })
    expect(updated.title).toBe('M1 updated')
    expect(updated.targetDate).toBeNull()
    expect(updated.version).toBe(2)
    await expect(updateMilestone(m1.id, { title: 'x' }, { expectedVersion: 1 })).rejects.toThrow('版本冲突')

    await deleteMilestone(m1.id)
    expect(await listMilestones(projectId)).toHaveLength(1)
    expect((await readTasks())[0].milestoneId).toBeNull()
    await expect(deleteMilestone(m1.id)).rejects.toThrow('里程碑不存在')
  })

  it('rejects invalid milestone input', async () => {
    await expect(createMilestone({ projectId, title: ' ' })).rejects.toThrow('名称不能为空')
    await expect(createMilestone({ projectId: 'missing', title: 'x' })).rejects.toThrow('项目不存在')
    await expect(createMilestone({ projectId, title: 'x', targetDate: '2026/01/01' })).rejects.toThrow('yyyy-mm-dd')
  })
})

describe('Project updates storage', () => {
  it('creates, lists newest first, updates and deletes', async () => {
    const first = await createProjectUpdate(
      { projectId, health: 'on_track', body: '开局顺利' },
      { id: 'u1', name: 'Alice' },
    )
    const second = await createProjectUpdate(
      { projectId, health: 'at_risk', body: '有风险' },
      { id: 'u2', name: 'Bob' },
    )
    await createProjectUpdate({ projectId: otherProjectId, health: 'off_track', body: 'other' }, { id: 'u3', name: 'C' })
    expect(first.authorName).toBe('Alice')
    expect((await listProjectUpdates(projectId)).map((u) => u.id)).toEqual([second.id, first.id])

    const updated = await updateProjectUpdate(first.id, { health: 'off_track', body: '更新' }, { expectedVersion: 1 })
    expect(updated.health).toBe('off_track')
    expect(updated.body).toBe('更新')
    expect(updated.version).toBe(2)
    await expect(updateProjectUpdate(first.id, { body: 'x' }, { expectedVersion: 1 })).rejects.toThrow('版本冲突')
    await expect(createProjectUpdate({ projectId, health: 'bad', body: 'x' }, { id: null, name: 'A' })).rejects.toThrow('健康度不合法')
    await expect(createProjectUpdate({ projectId, health: 'on_track', body: ' ' }, { id: null, name: 'A' })).rejects.toThrow('内容不能为空')

    await deleteProjectUpdate(first.id)
    expect(await listProjectUpdates(projectId)).toHaveLength(1)
    await expect(deleteProjectUpdate(first.id)).rejects.toThrow('项目更新不存在')
  })
})
