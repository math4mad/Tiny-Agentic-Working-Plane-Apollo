import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { graphql } from 'graphql'
import { makeExecutableSchema } from '@graphql-tools/schema'

const testHome = vi.hoisted(() => {
  const base =
    process.env.TMPDIR?.replace(/\/$/, '') ||
    '/private/var/folders/f4/z0n_1n4x4pjc_v9hddtvx14r0000gp/T/opencode'
  return `${base}/wp-asana-portfolio-test-${process.pid}-${Math.random().toString(36).slice(2)}`
})
vi.mock('node:os', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:os')>()
  return { ...actual, homedir: () => testHome }
})

import { initWorkspaceData, setDefaultWorkspaceRuntime, type WorkspaceRuntime } from '../../server/storage'
import { createProject } from '../../server/workspaceOrg'
import { createTask, updateTask } from '../../server/tasks'
import { createMilestone, createProjectUpdate } from '../../server/milestones'
import { createInitiative } from '../../server/initiatives'
import { updateProjectWorkflowSettings } from '../../server/workflowSettings'
import { createWorklog } from '../../server/worklogs'
import { typeDefs } from '../../server/graphql/schema'
import { resolvers } from '../../server/graphql/resolvers'
import type { GraphQLContext } from '../../server/context'
import type { PublicAgent } from '../../server/agents'

const schema = makeExecutableSchema({ typeDefs, resolvers })
let runtime: WorkspaceRuntime
let workspaceId: string
let projectA: string
let projectB: string

function makeUser(id: 'u1' | 'u2') {
  return {
    id,
    username: id === 'u1' ? 'alice' : 'bob',
    name: id === 'u1' ? 'Alice' : 'Bob',
    createdAt: '2026-01-01T00:00:00.000Z',
    role: 'member' as const,
    disabledAt: null,
    passwordSalt: 'x',
    passwordHash: 'x',
  }
}
function context(userId: 'u1' | 'u2'): GraphQLContext {
  const user = makeUser(userId)
  return {
    account: user,
    user,
    agent: null,
    actor: { kind: 'human', name: user.name, modelId: null },
    workspaceId,
    req: null,
    res: null,
  }
}
function agentContext(allowed: string[]): GraphQLContext {
  const agent = {
    id: 'agent-1',
    workspaceId,
    name: 'Portfolio Agent',
    modelId: null,
    description: '',
    scopes: ['WORKSPACE_READ', 'TASKS_READ'],
    readOnly: false,
    allowedProjectIds: allowed,
    createdAt: '2026-01-01T00:00:00.000Z',
    createdBy: 'u1',
    lastUsedAt: null,
    revokedAt: null,
  } as PublicAgent
  return {
    account: null,
    user: null,
    agent,
    actor: { kind: 'agent', name: agent.name, modelId: null },
    workspaceId,
    req: null,
    res: null,
  }
}
async function runGql(source: string, ctx: GraphQLContext, variables: Record<string, unknown> = {}) {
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
  workspaceId = `ws-asana-portfolio-${Math.random().toString(36).slice(2)}`
  runtime = await initWorkspaceData(join(testHome, 'default-ws'), { workspaceId, name: 'Portfolio Test' })
  setDefaultWorkspaceRuntime(runtime)
  writeFileSync(join(home, 'accounts.json'), JSON.stringify({ users: [makeUser('u1'), makeUser('u2')] }))
  writeFileSync(
    join(home, 'workspaces.json'),
    JSON.stringify({
      workspaces: [
        {
          id: workspaceId,
          name: 'Portfolio Test',
          rootDir: runtime.rootDir,
          dataDir: runtime.dataDir,
          ownerId: 'u1',
          members: ['u1', 'u2'],
          admins: [],
          isDefault: true,
          archivedAt: null,
          createdAt: '2026-01-01T00:00:00.000Z',
        },
      ],
    }),
  )
  projectA = (await createProject({ name: 'Alpha' })).id
  projectB = (await createProject({ name: 'Beta' })).id
  await createMilestone({ projectId: projectA, title: 'Alpha M1' })
  const done = await createTask({ title: 'Alpha done', projectId: projectA, milestoneId: null, estimate: '2h' }, 'u1')
  // 关联里程碑：先创建任务再分配 milestoneId。
  const milestone = (await import('../../server/milestones')).listMilestones(projectA)
  const m1 = (await milestone)[0]
  await updateTask(done.id, { milestoneId: m1.id }, { actor: { id: 'u1', kind: 'human', name: 'Alice' } })
  await updateTask(done.id, { status: 'completed' }, { actor: { id: 'u1', kind: 'human', name: 'Alice' } })
  await createTask({ title: 'Alpha open', projectId: projectA, dueDate: '2026-01-01', estimate: '1h' }, 'u1')
  await createTask(
    { title: 'Alpha private', projectId: projectA, reporterId: 'u2', visibility: 'private', visibleUserIds: [] },
    'u2',
  )
  await createProjectUpdate({ projectId: projectA, health: 'at_risk', body: '需要关注' }, { id: 'u1', name: 'Alice' })
  await updateProjectWorkflowSettings(projectA, { timeTrackingEnabled: true })
  await createWorklog(
    { taskId: done.id, startedAt: '2026-01-02T09:00:00.000Z', endedAt: '2026-01-02T10:00:00.000Z' },
    'u1',
  )
  await createInitiative(
    { title: 'Portfolio Initiative', status: 'active', projectIds: [projectA] },
    'u1',
  )
})

afterAll(() => rmSync(testHome, { recursive: true, force: true }))

const PORTFOLIO_QUERY = `query($initiativeId: ID, $projectIds: [ID!]) {
  portfolio(initiativeId: $initiativeId, projectIds: $projectIds) {
    generatedAt initiativeId projectCount totalTasks doneTasks overdueTasks totalTrackedMinutes
    projects { projectId name areaName kind health progressPercent totalTasks doneTasks overdueTasks milestoneCount milestonesDone trackedMinutes estimateMinutes latestUpdateBody }
  }
}`

describe('Asana P1-8 Portfolio', () => {
  it('aggregates visible projects, health, milestones, worklogs and excludes private tasks', async () => {
    const ownerResult = await runGql(PORTFOLIO_QUERY, context('u1'), { projectIds: [projectA, projectB] })
    expect(ownerResult.errors).toBeUndefined()
    const report = ownerResult.data?.portfolio
    expect(report.projectCount).toBe(2)
    const alpha = report.projects.find((item: any) => item.projectId === projectA)
    expect(alpha).toMatchObject({
      name: 'Alpha',
      health: 'at_risk',
      totalTasks: 2,
      doneTasks: 1,
      overdueTasks: 1,
      milestoneCount: 1,
      milestonesDone: 1,
      trackedMinutes: 60,
      estimateMinutes: 180,
    })
    expect(report.totalTrackedMinutes).toBe(60)

    // u2 能看到自己的 private 任务。
    const bobResult = await runGql(PORTFOLIO_QUERY, context('u2'), { projectIds: [projectA] })
    const bobAlpha = bobResult.data?.portfolio.projects.find((item: any) => item.projectId === projectA)
    expect(bobAlpha.totalTasks).toBe(3)

    // projectIds 过滤 + Agent 项目范围。
    const filtered = await runGql(PORTFOLIO_QUERY, context('u1'), { projectIds: [projectB] })
    expect(filtered.data?.portfolio.projects.map((item: any) => item.projectId)).toEqual([projectB])
    const agentResult = await runGql(PORTFOLIO_QUERY, agentContext([projectB]))
    expect(agentResult.errors).toBeUndefined()
    expect(agentResult.data?.portfolio.projects.map((item: any) => item.projectId)).toEqual([projectB])
  })

  it('filters by Initiative and rejects invisible initiative', async () => {
    const initiatives = await runGql(`query { initiatives { id title } }`, context('u1'))
    const initiativeId = initiatives.data?.initiatives[0].id
    const result = await runGql(PORTFOLIO_QUERY, context('u1'), { initiativeId })
    expect(result.errors).toBeUndefined()
    expect(result.data?.portfolio.initiativeId).toBe(initiativeId)
    expect(result.data?.portfolio.projects.map((item: any) => item.projectId)).toEqual([projectA])
    const missing = await runGql(PORTFOLIO_QUERY, context('u1'), { initiativeId: 'missing' })
    expect(missing.errors?.[0]?.message).toContain('Initiative 不存在')
  })
})
