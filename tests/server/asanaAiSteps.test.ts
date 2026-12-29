import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest'

const testHome = vi.hoisted(() => {
  const base = process.env.TMPDIR?.replace(/\/$/, '') || '/private/var/folders/f4/z0n_1n4x4pjc_v9hddtvx14r0000gp/T/opencode'
  return `${base}/wp-asana-aisteps-test-${process.pid}-${Math.random().toString(36).slice(2)}`
})
vi.mock('node:os', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:os')>()
  return { ...actual, homedir: () => testHome }
})
import { initWorkspaceData, setDefaultWorkspaceRuntime, type WorkspaceRuntime } from '../../server/storage'
import { createProject } from '../../server/workspaceOrg'
import { createTask, getTask } from '../../server/tasks'
import { listTaskComments } from '../../server/taskComments'
import { createCustomField } from '../../server/customFields'
import { createAutomation, runAutomation } from '../../server/automations'
import { listAuditEvents } from '../../server/audit'
import { normalizeAutomationAiStep } from '../../src/domain/automation'

let runtime: WorkspaceRuntime
let workspaceId: string
let projectId: string
let taskId: string

function makeUser(id: 'u1' | 'u2') {
  return { id, username: id === 'u1' ? 'alice' : 'bob', name: id === 'u1' ? 'Alice' : 'Bob', createdAt: '2026-01-01T00:00:00.000Z', role: 'member' as const, disabledAt: null, passwordSalt: 'x', passwordHash: 'x' }
}

beforeEach(async () => {
  rmSync(testHome, { recursive: true, force: true })
  mkdirSync(testHome, { recursive: true })
  const home = join(testHome, '.agentworking-plane')
  mkdirSync(home, { recursive: true })
  workspaceId = `ws-asana-aisteps-${Math.random().toString(36).slice(2)}`
  runtime = await initWorkspaceData(join(testHome, 'default-ws'), { workspaceId, name: 'AI Steps Test' })
  setDefaultWorkspaceRuntime(runtime)
  writeFileSync(join(home, 'accounts.json'), JSON.stringify({ users: [makeUser('u1'), makeUser('u2')] }))
  writeFileSync(join(home, 'workspaces.json'), JSON.stringify({ workspaces: [{ id: workspaceId, name: 'AI Steps Test', rootDir: runtime.rootDir, dataDir: runtime.dataDir, ownerId: 'u1', members: ['u1', 'u2'], admins: [], isDefault: true, archivedAt: null, createdAt: '2026-01-01T00:00:00.000Z' }] }))
  projectId = (await createProject({ name: 'AI Project' })).id
  taskId = (await createTask({ title: 'Triage me', projectId }, 'u1')).id
})

afterAll(() => rmSync(testHome, { recursive: true, force: true }))

function fakeResult(text: string) {
  return { runId: 'run-1', taskId, role: 'research', model: 'mock', text, durationMs: 1, inputTokens: 1, outputTokens: 1, memo: null, submission: null, review: null, changedFiles: [], previousRunId: null, context: { truncated: false } }
}

describe('Asana P1-14 Automation AI steps', () => {
  it('normalizes AI step validation', () => {
    expect(normalizeAutomationAiStep({ action: 'classify', outputTarget: 'comment' })).toEqual({ action: 'classify', outputTarget: 'comment', fieldId: null })
    expect(() => normalizeAutomationAiStep({ action: 'bogus' })).toThrow('action')
    expect(() => normalizeAutomationAiStep({ action: 'classify', outputTarget: 'field' })).toThrow('fieldId')
  })

  it('writes AI result to comment, custom field and assignee with audit', async () => {
    const field = await createCustomField({ projectId, name: 'AI 摘要', type: 'text' })

    const commentAuto = await createAutomation(
      { name: 'classify comment', projectId, trigger: { type: 'task_event', event: 'created', filters: {} }, enabled: true, instructions: '分类任务', aiStep: { action: 'classify', outputTarget: 'comment', fieldId: null } },
      'u1',
    )
    await runAutomation(commentAuto.id, { taskId, runner: (async () => fakeResult('urgent')) as never })
    const comments = await listTaskComments(taskId, { limit: 20 })
    expect(comments.comments.some((c) => c.body === '[AI classify] urgent')).toBe(true)

    const fieldAuto = await createAutomation(
      { name: 'summarize field', projectId, trigger: { type: 'task_event', event: 'created', filters: {} }, enabled: true, instructions: '总结', aiStep: { action: 'summarize', outputTarget: 'field', fieldId: field.id } },
      'u1',
    )
    await runAutomation(fieldAuto.id, { taskId, runner: (async () => fakeResult('这是摘要')) as never })
    expect((await getTask(taskId))?.customFields[field.id]).toBe('这是摘要')

    const routeAuto = await createAutomation(
      { name: 'route assignee', projectId, trigger: { type: 'task_event', event: 'created', filters: {} }, enabled: true, instructions: '路由', aiStep: { action: 'route', outputTarget: 'assignee', fieldId: null } },
      'u1',
    )
    await runAutomation(routeAuto.id, { taskId, runner: (async () => fakeResult('route: bob\n负责运营')) as never })
    expect((await getTask(taskId))?.assigneeId).toBe('u2')

    const audits = await listAuditEvents({ workspaceId, limit: 30 })
    expect(audits.events.filter((e) => e.action === 'automation.ai_step_applied')).toHaveLength(3)
    // Agent 触发事件不触发自动化（防循环）由现有领域规则保障，这里验证 aiStep 可更新字段并保持 audit。
  })
})
