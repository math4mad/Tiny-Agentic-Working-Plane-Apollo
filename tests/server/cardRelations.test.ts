/**
 * 关联卡片（parentId）存储测试：
 * - 任务 / 提案创建子卡并继承父卡关系；
 * - 拒绝不存在的父卡、自关联与环形关联；
 * - 更新可重新挂载或解除关联；
 * - 删除父卡时子卡自动提升为顶层卡（解除关联但保留）。
 */
import { mkdirSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest'

const testHome = vi.hoisted(() => {
  const base =
    process.env.TMPDIR?.replace(/\/$/, '') ||
    '/private/var/folders/f4/z0n_1n4x4pjc_v9hddtvx14r0000gp/T/opencode'
  return `${base}/wp-card-relations-test-${process.pid}-${Math.random().toString(36).slice(2)}`
})

vi.mock('node:os', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:os')>()
  return { ...actual, homedir: () => testHome }
})

import { createProposal, deleteProposal, getProposal, updateProposal } from '../../server/proposals'
import {
  initWorkspaceData,
  setDefaultWorkspaceRuntime,
  type WorkspaceRuntime,
} from '../../server/storage'
import { createTask, deleteTask, getTask, updateTask } from '../../server/tasks'
import { createProject } from '../../server/workspaceOrg'

let runtime: WorkspaceRuntime
let projectId: string
let otherProjectId: string

beforeEach(async () => {
  rmSync(testHome, { recursive: true, force: true })
  mkdirSync(testHome, { recursive: true })
  runtime = await initWorkspaceData(join(testHome, 'default-ws'), {
    workspaceId: `ws-card-rel-${Math.random().toString(36).slice(2)}`,
    name: 'Card Relations Test',
  })
  setDefaultWorkspaceRuntime(runtime)
  projectId = (await createProject({ name: 'Project A' })).id
  otherProjectId = (await createProject({ name: 'Project B' })).id
})

afterAll(() => {
  rmSync(testHome, { recursive: true, force: true })
})

describe('task parent relations', () => {
  it('creates child task linked to parent and allows re-link / detach', async () => {
    const parent = await createTask({ title: 'Parent', projectId }, 'user-1')
    const child = await createTask({ title: 'Child', projectId, parentId: parent.id }, 'user-1')
    expect(child.parentId).toBe(parent.id)

    const other = await createTask({ title: 'Other', projectId }, 'user-1')
    const relinked = await updateTask(child.id, { parentId: other.id })
    expect(relinked.parentId).toBe(other.id)
    expect(relinked.version).toBe(child.version + 1)

    const detached = await updateTask(child.id, { parentId: null })
    expect(detached.parentId).toBeNull()
  })

  it('rejects missing parents, self parents and cycles', async () => {
    await expect(
      createTask({ title: 'Orphan', projectId, parentId: 'missing-task' }, 'user-1'),
    ).rejects.toThrow('关联的父任务不存在或已被删除')

    const a = await createTask({ title: 'A', projectId }, 'user-1')
    const b = await createTask({ title: 'B', projectId, parentId: a.id }, 'user-1')
    await expect(updateTask(a.id, { parentId: a.id })).rejects.toThrow('任务不能关联为自己')
    await expect(updateTask(a.id, { parentId: b.id })).rejects.toThrow('任务关联不能形成环')
  })

  it('promotes children to root when parent is deleted', async () => {
    const parent = await createTask({ title: 'Parent', projectId }, 'user-1')
    const child = await createTask({ title: 'Child', projectId, parentId: parent.id }, 'user-1')
    await deleteTask(parent.id)
    const after = await getTask(child.id)
    expect(after).not.toBeNull()
    expect(after?.parentId).toBeNull()
    expect(after?.version).toBe(child.version + 1)
  })
})

describe('proposal parent relations', () => {
  it('creates sub-proposal, re-links and detaches it', async () => {
    const parent = await createProposal({ projectId, title: 'Parent proposal' })
    const child = await createProposal({ projectId, title: 'Child proposal', parentId: parent.id })
    expect(child.parentId).toBe(parent.id)

    const other = await createProposal({ projectId, title: 'Other proposal' })
    const relinked = await updateProposal(child.id, { parentId: other.id })
    expect(relinked.parentId).toBe(other.id)
    expect(relinked.version).toBe(child.version + 1)

    const detached = await updateProposal(child.id, { parentId: null })
    expect(detached.parentId).toBeNull()
  })

  it('rejects missing / cross-project parents, self parents and cycles', async () => {
    await expect(
      createProposal({ projectId, title: 'Orphan', parentId: 'missing-proposal' }),
    ).rejects.toThrow('关联的父提案不存在或已被删除')

    const foreign = await createProposal({ projectId: otherProjectId, title: 'Foreign' })
    await expect(
      createProposal({ projectId, title: 'Cross project', parentId: foreign.id }),
    ).rejects.toThrow('父提案必须属于同一项目')

    const a = await createProposal({ projectId, title: 'A' })
    const b = await createProposal({ projectId, title: 'B', parentId: a.id })
    await expect(updateProposal(a.id, { parentId: a.id })).rejects.toThrow('提案不能关联为自己')
    await expect(updateProposal(a.id, { parentId: b.id })).rejects.toThrow('提案关联不能形成环')
  })

  it('promotes sub-proposals to root when parent proposal is deleted', async () => {
    const parent = await createProposal({ projectId, title: 'Parent' })
    const child = await createProposal({ projectId, title: 'Child', parentId: parent.id })
    await deleteProposal(parent.id)
    const after = await getProposal(child.id)
    expect(after?.parentId).toBeNull()
    expect(after?.version).toBe(child.version + 1)
  })
})
