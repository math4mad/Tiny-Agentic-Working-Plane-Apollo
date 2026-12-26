/**
 * 任务卡互动计数（Human / Agent 点击与阅读次数）测试：
 * - 计数归一化与默认值；
 * - human* / agent* 分别累加，点击与阅读互不混淆；
 * - 并发递增通过存储队列串行、不丢计数；
 * - 工作区数据目录隔离；
 * - 删除任务时清理计数；
 * - 损坏/旧文件兼容。
 */
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  emptyTaskEngagement,
  normalizeTaskEngagement,
} from '../../src/domain/task'
import {
  deleteTaskEngagement,
  getTaskEngagement,
  incrementTaskEngagement,
  readTaskEngagementMap,
  TASK_ENGAGEMENT_FILE,
} from '../../server/taskEngagement'
import { createTask, deleteTask } from '../../server/tasks'
import {
  getDataDir,
  initWorkspaceData,
  runWithWorkspace,
  setDefaultWorkspaceRuntime,
  type WorkspaceRuntime,
} from '../../server/storage'

let testHome: string
let runtime: WorkspaceRuntime

beforeEach(async () => {
  testHome = mkdtempSync(join(tmpdir(), 'wp-task-engagement-test-'))
  runtime = await initWorkspaceData(join(testHome, 'default-ws'), {
    workspaceId: 'ws-engagement',
    name: 'Engagement Test',
  })
  setDefaultWorkspaceRuntime(runtime)
})

afterEach(() => {
  rmSync(testHome, { recursive: true, force: true })
})

describe('normalizeTaskEngagement', () => {
  it('normalizes missing / non-numeric / negative values to zero', () => {
    expect(normalizeTaskEngagement(null)).toEqual(emptyTaskEngagement())
    expect(normalizeTaskEngagement({ humanClicks: '3', agentReads: -2 })).toEqual({
      humanClicks: 0,
      humanReads: 0,
      agentClicks: 0,
      agentReads: 0,
    })
    expect(
      normalizeTaskEngagement({
        humanClicks: 2.9,
        humanReads: -1,
        agentClicks: Number.NaN,
        agentReads: 4,
      }),
    ).toEqual({ humanClicks: 2, humanReads: 0, agentClicks: 0, agentReads: 4 })
  })
})

describe('task engagement storage', () => {
  it('returns zeros when no record exists and does not create a file', async () => {
    expect(await getTaskEngagement('task-missing')).toEqual(emptyTaskEngagement())
    expect(await readTaskEngagementMap()).toEqual({})
    const fs = await import('node:fs/promises')
    await expect(fs.access(join(getDataDir(), TASK_ENGAGEMENT_FILE))).rejects.toThrow()
  })

  it('increments human and agent clicks / reads independently', async () => {
    const taskId = 'task-1'
    expect(
      await incrementTaskEngagement(taskId, 'human', { clicks: 1 }),
    ).toEqual({ humanClicks: 1, humanReads: 0, agentClicks: 0, agentReads: 0 })
    expect(
      await incrementTaskEngagement(taskId, 'human', { reads: 1 }),
    ).toEqual({ humanClicks: 1, humanReads: 1, agentClicks: 0, agentReads: 0 })
    expect(
      await incrementTaskEngagement(taskId, 'agent', { clicks: 2, reads: 1 }),
    ).toEqual({ humanClicks: 1, humanReads: 1, agentClicks: 2, agentReads: 1 })
    expect(await getTaskEngagement(taskId)).toEqual({
      humanClicks: 1,
      humanReads: 1,
      agentClicks: 2,
      agentReads: 1,
    })
  })

  it('serializes concurrent increments without losing counts', async () => {
    const taskId = 'task-concurrent'
    await Promise.all(
      Array.from({ length: 20 }, () => incrementTaskEngagement(taskId, 'human', { clicks: 1 })),
    )
    await Promise.all(
      Array.from({ length: 10 }, () => incrementTaskEngagement(taskId, 'agent', { reads: 1 })),
    )
    expect(await getTaskEngagement(taskId)).toEqual({
      humanClicks: 20,
      humanReads: 0,
      agentClicks: 0,
      agentReads: 10,
    })
  })

  it('ignores zero deltas and clamps negative deltas', async () => {
    const before = await getTaskEngagement('task-zero')
    expect(await incrementTaskEngagement('task-zero', 'human', {})).toEqual(before)
    expect(
      await incrementTaskEngagement('task-zero', 'human', { clicks: -5, reads: 0 }),
    ).toEqual(before)
  })

  it('recovers from malformed or legacy files', async () => {
    const path = join(getDataDir(), TASK_ENGAGEMENT_FILE)
    writeFileSync(path, '{ broken json', 'utf8')
    expect(await readTaskEngagementMap()).toEqual({})
    expect(await incrementTaskEngagement('task-a', 'human', { clicks: 1 })).toEqual({
      humanClicks: 1,
      humanReads: 0,
      agentClicks: 0,
      agentReads: 0,
    })
    writeFileSync(
      path,
      JSON.stringify({
        version: 1,
        tasks: {
          'task-legacy': { humanClicks: 3, humanReads: 'bad' },
          '': { humanClicks: 9 },
        },
      }),
      'utf8',
    )
    expect(await readTaskEngagementMap()).toEqual({
      'task-legacy': { humanClicks: 3, humanReads: 0, agentClicks: 0, agentReads: 0 },
    })
    const raw = readFileSync(path, 'utf8')
    expect(raw).toContain('task-legacy')
  })

  it('isolates counters by workspace runtime', async () => {
    await incrementTaskEngagement('shared-id', 'human', { clicks: 2 })
    const other = await initWorkspaceData(join(testHome, 'other-ws'), {
      workspaceId: 'ws-other',
      name: 'Other',
    })
    const otherEngagement = await runWithWorkspace(other, () =>
      incrementTaskEngagement('shared-id', 'agent', { reads: 5 }),
    )
    expect(otherEngagement).toEqual({
      humanClicks: 0,
      humanReads: 0,
      agentClicks: 0,
      agentReads: 5,
    })
    expect(await getTaskEngagement('shared-id')).toEqual({
      humanClicks: 2,
      humanReads: 0,
      agentClicks: 0,
      agentReads: 0,
    })
  })

  it('deletes engagement entry on deleteTaskEngagement and on task deletion', async () => {
    const task = await createTask({ title: 'Engagement cleanup' })
    await incrementTaskEngagement(task.id, 'human', { clicks: 3, reads: 2 })
    await deleteTaskEngagement(task.id)
    expect(await getTaskEngagement(task.id)).toEqual(emptyTaskEngagement())

    const task2 = await createTask({ title: 'Engagement cleanup 2' })
    await incrementTaskEngagement(task2.id, 'agent', { clicks: 1 })
    await deleteTask(task2.id)
    expect(await readTaskEngagementMap()).toEqual({})
  })
})
