import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { graphql } from 'graphql'
import { makeExecutableSchema } from '@graphql-tools/schema'

const testHome = vi.hoisted(() => {
  const base = process.env.TMPDIR?.replace(/\/$/, '') || '/private/var/folders/f4/z0n_1n4x4pjc_v9hddtvx14r0000gp/T/opencode'
  return `${base}/wp-asana-rules-test-${process.pid}-${Math.random().toString(36).slice(2)}`
})
vi.mock('node:os', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:os')>()
  return { ...actual, homedir: () => testHome }
})
import { initWorkspaceData, setDefaultWorkspaceRuntime, type WorkspaceRuntime } from '../../server/storage'
import { createProject } from '../../server/workspaceOrg'
import { createTask, getTask } from '../../server/tasks'
import { listTaskComments } from '../../server/taskComments'
import { triggerTaskEventRules, listRuleRuns } from '../../server/rules'
import { listAuditEvents } from '../../server/audit'
import { RULE_TEMPLATES, ruleMatchesTask, ruleTriggerMatches } from '../../src/domain/rule'
import { typeDefs } from '../../server/graphql/schema'
import { resolvers } from '../../server/graphql/resolvers'
import type { GraphQLContext } from '../../server/context'

const schema = makeExecutableSchema({ typeDefs, resolvers })
let runtime: WorkspaceRuntime
let workspaceId: string
let projectId: string
function makeUser(id: 'u1' | 'u2') {
  return { id, username: id === 'u1' ? 'alice' : 'bob', name: id === 'u1' ? 'Alice' : 'Bob', createdAt: '2026-01-01T00:00:00.000Z', role: 'member' as const, disabledAt: null, passwordSalt: 'x', passwordHash: 'x' }
}
function context(userId: 'u1' | 'u2' = 'u1'): GraphQLContext {
  const user = makeUser(userId)
  return { account: user, user, agent: null, actor: { kind: 'human', name: user.name, modelId: null }, workspaceId, req: null, res: null }
}
async function runGql(source: string, variables: Record<string, unknown> = {}, ctx = context()) {
  return (await graphql({ schema, source, contextValue: ctx, variableValues: variables })) as {
    data?: Record<string, any> | null
    errors?: Array<{ message: string; extensions?: Record<string, unknown> }>
  }
}
beforeEach(async () => {
  rmSync(testHome, { recursive: true, force: true })
  mkdirSync(testHome, { recursive: true })
  const home = join(testHome, '.agentworking-plane')
  mkdirSync(home, { recursive: true })
  workspaceId = `ws-asana-rules-${Math.random().toString(36).slice(2)}`
  runtime = await initWorkspaceData(join(testHome, 'default-ws'), { workspaceId, name: 'Rules Test' })
  setDefaultWorkspaceRuntime(runtime)
  writeFileSync(join(home, 'accounts.json'), JSON.stringify({ users: [makeUser('u1'), makeUser('u2')] }))
  writeFileSync(join(home, 'workspaces.json'), JSON.stringify({ workspaces: [{ id: workspaceId, name: 'Rules Test', rootDir: runtime.rootDir, dataDir: runtime.dataDir, ownerId: 'u1', members: ['u1', 'u2'], admins: [], isDefault: true, archivedAt: null, createdAt: '2026-01-01T00:00:00.000Z' }] }))
  projectId = (await createProject({ name: 'Rules Project' })).id
})
afterAll(() => rmSync(testHome, { recursive: true, force: true }))

describe('Asana P1-17 Rules builder & library', () => {
  it('matches triggers/conditions and ships templates', () => {
    expect(RULE_TEMPLATES.length).toBeGreaterThanOrEqual(5)
    const template = RULE_TEMPLATES[0]
    expect(ruleTriggerMatches(template, { type: 'created', task: { priority: 'high', tags: [] } })).toBe(true)
    expect(ruleTriggerMatches(template, { type: 'created', task: { priority: 'low', tags: [] } })).toBe(false)
    const rule = { projectId, conditions: { statuses: ['open'], priorities: ['high'], tags: ['bug'], projectId: null, query: 'login' } }
    expect(ruleMatchesTask(rule, { projectId, status: 'open', priority: 'high', tags: ['BUG'], title: 'Fix login', notes: '' })).toBe(true)
    expect(ruleMatchesTask(rule, { projectId, status: 'open', priority: 'high', tags: ['BUG'], title: 'Other', notes: '' })).toBe(false)
  })

  it('creates rules via GraphQL/template, applies actions with run log/audit and anti-loop', async () => {
    const created = await runGql(
      `mutation($input: CreateRuleInput!) { createRule(input: $input) { id name enabled version trigger { event priority } actions { type value } } }`,
      { input: { name: '高优自动指派', projectId, trigger: { event: 'created', priority: 'high' }, conditions: { priorities: ['high'] }, actions: [{ type: 'assign', value: 'u2' }, { type: 'add_tag', value: 'auto-routed' }, { type: 'comment', value: '规则自动分诊' }] } },
    )
    expect(created.errors).toBeUndefined()
    const rule = created.data?.createRule
    const task = await createTask({ title: 'Urgent bug', projectId, priority: 'high', tags: [] }, 'u1')
    const result = await triggerTaskEventRules({ type: 'created', task, actorKind: 'human' })
    expect(result.matched).toContain(rule.id)
    expect(result.runs[0].actionsApplied).toBe(3)
    const updatedTask = await getTask(task.id)
    expect(updatedTask?.assigneeId).toBe('u2')
    expect(updatedTask?.tags).toContain('auto-routed')
    const comments = await listTaskComments(task.id, { limit: 20 })
    expect(comments.comments.some((c) => c.body === '规则自动分诊' && c.authorKind === 'agent')).toBe(true)

    // Agent 触发事件默认跳过（防循环）。
    const skipped = await triggerTaskEventRules({ type: 'created', task: updatedTask as never, actorKind: 'agent' })
    expect(skipped.matched).toHaveLength(0)

    const fromTemplate = await runGql(
      `mutation($input: CreateRuleFromTemplateInput!) { createRuleFromTemplate(input: $input) { id templateId trigger { event } } }`,
      { input: { templateId: 'review-comment', projectId } },
    )
    expect(fromTemplate.data?.createRuleFromTemplate.templateId).toBe('review-comment')
    const templates = await runGql(`{ ruleTemplates { id name } }`)
    expect(templates.data?.ruleTemplates.length).toBeGreaterThanOrEqual(5)
    const runs = await runGql(`query($taskId: ID) { ruleRuns(taskId: $taskId) { ruleId actionsApplied summary } }`, { taskId: task.id })
    expect(runs.data?.ruleRuns[0].actionsApplied).toBe(3)
    expect((await listRuleRuns({ taskId: task.id })).length).toBeGreaterThan(0)

    const updated = await runGql(
      `mutation($input: UpdateRuleInput!) { updateRule(input: $input) { id enabled version } }`,
      { input: { id: rule.id, expectedVersion: 1, enabled: false } },
    )
    expect(updated.data?.updateRule).toMatchObject({ enabled: false, version: 2 })
    const deleted = await runGql(`mutation($id: ID!) { deleteRule(id: $id) }`, { id: rule.id })
    expect(deleted.data?.deleteRule).toBe(true)
    const audit = await listAuditEvents({ workspaceId, limit: 30 })
    expect(audit.events.map((e) => e.action)).toEqual(expect.arrayContaining(['rule.created', 'rule.applied', 'rule.updated', 'rule.deleted']))
  })
})
