import { describe, expect, it } from 'vitest'
import {
  MAX_WORKLOG_MINUTES,
  buildWorklogReport,
  computeDurationMinutes,
  filterWorklogs,
  formatWorklogsCsv,
  normalizeActiveTimerStored,
  normalizeWorklogStored,
  resolveWorklogFilter,
  resolveWorklogTime,
  sumTrackedMinutes,
  trackedMinutesByTask,
  type Worklog,
} from '../../src/domain/worklog'

function makeLog(overrides: Partial<Worklog> = {}): Worklog {
  return {
    id: 'w-1',
    workspaceId: 'ws-1',
    taskId: 'task-a',
    userId: 'u1',
    startedAt: '2026-03-01T09:00:00.000Z',
    endedAt: '2026-03-01T10:30:00.000Z',
    durationMinutes: 90,
    note: 'work',
    createdAt: '2026-03-01T10:30:00.000Z',
    updatedAt: '2026-03-01T10:30:00.000Z',
    version: 1,
    ...overrides,
  }
}

describe('Worklog domain', () => {
  it('resolves time ranges with endedAt and/or durationMinutes and enforces limits', () => {
    expect(
      resolveWorklogTime({
        startedAt: '2026-03-01T09:00:00Z',
        durationMinutes: 45,
        note: '  focused  ',
      }),
    ).toEqual({
      startedAt: '2026-03-01T09:00:00.000Z',
      endedAt: '2026-03-01T09:45:00.000Z',
      durationMinutes: 45,
      note: 'focused',
    })
    expect(
      resolveWorklogTime({
        startedAt: '2026-03-01T09:00:00Z',
        endedAt: '2026-03-01T09:05:01Z',
      }),
    ).toMatchObject({ durationMinutes: 6 })
    expect(
      resolveWorklogTime({
        startedAt: '2026-03-01T09:00:00Z',
        endedAt: '2026-03-01T10:30:00Z',
        durationMinutes: 90,
      }),
    ).toMatchObject({ durationMinutes: 90 })
    expect(() =>
      resolveWorklogTime({
        startedAt: '2026-03-01T09:00:00Z',
        endedAt: '2026-03-01T10:30:00Z',
        durationMinutes: 30,
      }),
    ).toThrow('不一致')
    expect(() =>
      resolveWorklogTime({ startedAt: '2026-03-01T09:00:00Z', endedAt: '2026-03-01T09:00:00Z' }),
    ).toThrow('晚于')
    expect(() =>
      resolveWorklogTime({ startedAt: '2026-03-01T09:00:00Z' }),
    ).toThrow('必须提供')
    expect(() =>
      resolveWorklogTime({ startedAt: 'not-a-date', durationMinutes: 10 }),
    ).toThrow('格式不合法')
    expect(() =>
      resolveWorklogTime({ startedAt: '2026-03-01T09:00:00Z', durationMinutes: MAX_WORKLOG_MINUTES + 1 }),
    ).toThrow('不能超过')
    expect(() =>
      resolveWorklogTime({ startedAt: '2026-03-01T09:00:00Z', durationMinutes: 1.5 }),
    ).toThrow('正整数')
    expect(() =>
      resolveWorklogTime({ startedAt: '2026-03-01T09:00:00Z', durationMinutes: 1, note: 'x'.repeat(1001) }),
    ).toThrow('备注')
    expect(computeDurationMinutes('2026-03-01T09:00:00Z', '2026-03-01T09:00:10Z')).toBe(1)
    expect(computeDurationMinutes('2026-03-01T09:00:00Z', '2026-03-01T09:01:01Z')).toBe(2)
  })

  it('normalizes stored worklogs and timers', () => {
    const log = normalizeWorklogStored(makeLog())
    expect(log).toMatchObject({ id: 'w-1', durationMinutes: 90, version: 1 })
    const withoutDuration = makeLog({ durationMinutes: undefined as unknown as number })
    expect(normalizeWorklogStored(withoutDuration)?.durationMinutes).toBe(90)
    expect(normalizeWorklogStored(makeLog({ endedAt: '2026-02-01T00:00:00Z' }))).toBeNull()
    expect(normalizeWorklogStored({ id: 'bad' })).toBeNull()
    const timer = normalizeActiveTimerStored({
      id: 't-1',
      workspaceId: 'ws-1',
      userId: 'u1',
      taskId: 'task-a',
      startedAt: '2026-03-01T09:00:00Z',
      note: 'x',
    })
    expect(timer).toMatchObject({ id: 't-1', startedAt: '2026-03-01T09:00:00.000Z' })
    expect(normalizeActiveTimerStored({ id: 'x' })).toBeNull()
  })

  it('filters worklogs by task/user/project/date range and handles date-only bounds', () => {
    const filter = resolveWorklogFilter({
      projectId: 'proj-a',
      from: '2026-03-01',
      to: '2026-03-01',
    })
    const logs = [
      makeLog({ id: 'w1', taskId: 'task-a', startedAt: '2026-03-01T01:00:00.000Z' }),
      makeLog({ id: 'w2', taskId: 'task-b', startedAt: '2026-03-01T23:59:59.000Z' }),
      makeLog({ id: 'w3', taskId: 'task-a', startedAt: '2026-03-02T00:00:00.000Z' }),
      makeLog({ id: 'w4', taskId: 'task-c', startedAt: '2026-03-01T12:00:00.000Z', userId: 'u2' }),
    ]
    const projectMap: Record<string, string> = { 'task-a': 'proj-a', 'task-b': 'proj-a', 'task-c': 'proj-b' }
    expect(
      filterWorklogs(logs, filter, (taskId) => projectMap[taskId] ?? null).map((log) => log.id),
    ).toEqual(['w2', 'w1'])
    expect(
      filterWorklogs(logs, resolveWorklogFilter({ userId: 'u2', taskId: 'task-c' }), (taskId) => projectMap[taskId] ?? null).map((log) => log.id),
    ).toEqual(['w4'])
    expect(() => resolveWorklogFilter({ from: '2026-03-02', to: '2026-03-01' })).toThrow('不能晚于')
    expect(() => resolveWorklogFilter({ from: 'bad' })).toThrow('格式不合法')
    expect(() =>
      resolveWorklogFilter({ from: '2020-01-01', to: '2026-01-01' }),
    ).toThrow('不能超过')
  })

  it('aggregates tracked minutes and builds report / CSV safely', () => {
    const logs = [
      makeLog({ id: 'w1', taskId: 'task-a', userId: 'u1', durationMinutes: 60, startedAt: '2026-03-01T09:00:00.000Z', note: '=SUM(1,2)' }),
      makeLog({ id: 'w2', taskId: 'task-a', userId: 'u2', durationMinutes: 30, startedAt: '2026-03-01T10:00:00.000Z', note: 'has, comma\nand newline' }),
      makeLog({ id: 'w3', taskId: 'task-b', userId: 'u1', durationMinutes: 45, startedAt: '2026-03-02T09:00:00.000Z', note: '+1' }),
    ]
    expect(sumTrackedMinutes(logs, 'task-a')).toBe(90)
    expect(trackedMinutesByTask(logs)).toEqual(
      new Map([
        ['task-a', 90],
        ['task-b', 45],
      ]),
    )
    const labels = {
      userName: (id: string) => (id === 'u1' ? 'Alice' : 'Bob'),
      taskTitle: (id: string) => (id === 'task-a' ? 'Task A' : 'Task B'),
      projectIdForTask: () => 'proj-a',
    }
    const report = buildWorklogReport(logs, labels)
    expect(report).toMatchObject({ totalMinutes: 135, worklogCount: 3 })
    expect(report.byUser[0]).toMatchObject({ userId: 'u1', userName: 'Alice', totalMinutes: 105, worklogCount: 2 })
    expect(report.byTask[0]).toMatchObject({ taskId: 'task-a', taskTitle: 'Task A', totalMinutes: 90, worklogCount: 2 })
    expect(report.byDay).toEqual([
      { date: '2026-03-01', totalMinutes: 90, worklogCount: 2 },
      { date: '2026-03-02', totalMinutes: 45, worklogCount: 1 },
    ])
    const csv = formatWorklogsCsv(logs, {
      ...labels,
      projectName: () => 'Project A',
    })
    const lines = csv.trim().split('\n')
    expect(lines[0]).toBe(
      'id,projectId,projectName,taskId,taskTitle,userId,userName,startedAt,endedAt,durationMinutes,note',
    )
    expect(csv).toContain("'=SUM(1,2)")
    expect(csv).toContain('"has, comma\nand newline"')
    expect(csv).toContain("'+1")
  })
})
