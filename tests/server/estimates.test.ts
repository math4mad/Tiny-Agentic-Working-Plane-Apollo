import { mkdirSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { graphql } from 'graphql'
import { makeExecutableSchema } from '@graphql-tools/schema'

const testHome = vi.hoisted(() => {
  const base =
    process.env.TMPDIR?.replace(/\/$/, '') ||
    '/private/var/folders/f4/z0n_1n4x4pjc_v9hddtvx14r0000gp/T/opencode'
  return `${base}/wp-estimates-test-${process.pid}-${Math.random().toString(36).slice(2)}`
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
import { createProject, getWorkspaceOrg, updateProjectEstimateSystem } from '../../server/workspaceOrg'
import { listAuditEvents } from '../../server/audit'
import { typeDefs } from '../../server/graphql/schema'
import { resolvers } from '../../server/graphql/resolvers'
import type { GraphQLContext } from '../../server/context'

const schema = makeExecutableSchema({ typeDefs, resolvers })

let runtime: WorkspaceRuntime
let workspaceId: string
let projectId: string
let otherProjectId: string

function makeUser(id: string, username: string, name: string) {
  return {
    id,
    username,
    name,
    createdAt: '2026-01-01T00:00:00.000Z',
    role: 'member' as const,
    disabledAt: null,
  }
}

function fakeContext(userId: string): GraphQLContext {
  const user = userId === 'u1' ? makeUser('u1', 'alice', 'Alice') : makeUser('u2', 'bob', 'Bob')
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

async function runGql(
  source: string,
  context: GraphQLContext,
  variables: Record<string, unknown> = {},
) {
  const result = await graphql({ schema, source, contextValue: context, variableValues: variables })
  return result as {
    data?: Record<string, any> | null
    errors?: Array<{ message: string; extensions?: Record<string, unknown> }>
  }
}

beforeEach(async () => {
  rmSync(testHome, { recursive: true, force: true })
  mkdirSync(testHome, { recursive: true })
  const home = join(testHome, '.agentworking-plane')
  mkdirSync(home, { recursive: true })
  workspaceId = `ws-estimates-${Math.random().toString(36).slice(2)}`
  runtime = await initWorkspaceData(join(testHome, 'default-ws'), {
    workspaceId,
    name: 'Estimates Test',
  })
  setDefaultWorkspaceRuntime(runtime)
  const { writeFileSync } = await import('node:fs')
  const user = (id: string, username: string, name: string) => ({
    ...makeUser(id, username, name),
    passwordSalt: 'x',
    passwordHash: 'x',
  })
  writeFileSync(
    join(home, 'accounts.json'),
    JSON.stringify({
      users: [user('u1', 'alice', 'Alice'), user('u2', 'bob', 'Bob')],
    }),
  )
  writeFileSync(
    join(home, 'workspaces.json'),
    JSON.stringify({
      workspaces: [
        {
          id: workspaceId,
          name: 'Estimates Test',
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
  projectId = (await createProject({ name: 'Project A' })).id
  otherProjectId = (await createProject({ name: 'Project B' })).id
})

afterAll(() => {
  rmSync(testHome, { recursive: true, force: true })
})

describe('Project Estimate system and Task.estimate', () => {
  const updateEstimateSystemMutation = `
    mutation($projectId: ID!, $estimateSystem: EstimateSystem!) {
      updateProjectEstimateSystem(projectId: $projectId, estimateSystem: $estimateSystem) {
        id estimateSystem
      }
    }
  `
  const createTaskMutation = `
    mutation($input: CreateTaskInput!) {
      createTask(input: $input) { id estimate projectId }
    }
  `
  const updateTaskMutation = `
    mutation($input: UpdateTaskInput!) {
      updateTask(input: $input) { id estimate projectId }
    }
  `
  const batchMutation = `
    mutation($input: BatchUpdateTasksInput!) {
      batchUpdateTasks(input: $input) {
        updated { id estimate }
        failed { id error }
      }
    }
  `
  const orgQuery = `
    query { workspaceOrg { projects { id estimateSystem } } }
  `

  it('defaults to none, switches system with audit, validates and clears estimates', async () => {
    const alice = fakeContext('u1')
    const org = await getWorkspaceOrg()
    expect(org.projects.find((project) => project.id === projectId)?.estimateSystem).toBe('none')
    expect((await runGql(orgQuery, alice)).data?.workspaceOrg.projects).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: projectId, estimateSystem: 'none' }),
      ]),
    )

    // 关闭时拒绝非空估算，但允许 null。
    const denied = await runGql(createTaskMutation, alice, {
      input: { title: 'No estimate', projectId, estimate: '3' },
    })
    expect(denied.errors?.[0]?.message).toContain('项目未启用 Estimate 估算')
    const created = await runGql(createTaskMutation, alice, {
      input: { title: 'Plain', projectId },
    })
    const taskId = created.data?.createTask.id as string
    expect(created.data?.createTask.estimate).toBeNull()

    // 切换 points + 审计。
    const switched = await runGql(updateEstimateSystemMutation, alice, {
      projectId,
      estimateSystem: 'points',
    })
    expect(switched.errors).toBeUndefined()
    expect(switched.data?.updateProjectEstimateSystem).toMatchObject({
      id: projectId,
      estimateSystem: 'points',
    })

    const invalidPoints = await runGql(updateTaskMutation, alice, {
      input: { id: taskId, estimate: 'abc' },
    })
    expect(invalidPoints.errors?.[0]?.message).toContain('估算点数应为正数')
    const zeroPoints = await runGql(updateTaskMutation, alice, {
      input: { id: taskId, estimate: '0' },
    })
    expect(zeroPoints.errors?.[0]?.message).toContain('正数')
    const validPoints = await runGql(updateTaskMutation, alice, {
      input: { id: taskId, estimate: ' 3 ' },
    })
    expect(validPoints.errors).toBeUndefined()
    expect(validPoints.data?.updateTask.estimate).toBe('3')

    // 批量更新支持 estimate 校验。
    const batchBad = await runGql(batchMutation, alice, {
      input: { ids: [taskId], patch: { estimate: '-2' } },
    })
    expect(batchBad.data?.batchUpdateTasks.failed[0]?.error).toContain('正数')
    const batchOk = await runGql(batchMutation, alice, {
      input: { ids: [taskId], patch: { estimate: '5' } },
    })
    expect(batchOk.data?.batchUpdateTasks.failed).toEqual([])
    expect(batchOk.data?.batchUpdateTasks.updated[0]?.estimate).toBe('5')

    // 切换 categories / time 后格式校验。
    await runGql(updateEstimateSystemMutation, alice, {
      projectId,
      estimateSystem: 'categories',
    })
    const category = await runGql(updateTaskMutation, alice, {
      input: { id: taskId, estimate: 'L' },
    })
    expect(category.data?.updateTask.estimate).toBe('L')
    await runGql(updateEstimateSystemMutation, alice, {
      projectId,
      estimateSystem: 'time',
    })
    const timeTooLong = await runGql(updateTaskMutation, alice, {
      input: { id: taskId, estimate: 'x'.repeat(41) },
    })
    expect(timeTooLong.errors?.[0]?.message).toContain('不能超过 40')
    const time = await runGql(updateTaskMutation, alice, {
      input: { id: taskId, estimate: '2h' },
    })
    expect(time.data?.updateTask.estimate).toBe('2h')

    // 更换项目且未显式传 estimate 时自动清空；显式传入按新项目校验（新项目 none 拒绝）。
    const moved = await runGql(updateTaskMutation, alice, {
      input: { id: taskId, projectId: otherProjectId },
    })
    expect(moved.errors).toBeUndefined()
    expect(moved.data?.updateTask).toMatchObject({
      projectId: otherProjectId,
      estimate: null,
    })
    const explicitOk = await runGql(updateTaskMutation, alice, {
      input: { id: taskId, projectId, estimate: '2h' },
    })
    expect(explicitOk.errors).toBeUndefined()
    expect(explicitOk.data?.updateTask).toMatchObject({ projectId, estimate: '2h' })
    const explicitDenied = await runGql(updateTaskMutation, alice, {
      input: { id: taskId, projectId: otherProjectId, estimate: '2h' },
    })
    expect(explicitDenied.errors?.[0]?.message).toContain('项目未启用 Estimate 估算')

    // 服务校验非法系统 / 未知项目。
    await expect(
      updateProjectEstimateSystem(projectId, 'story'),
    ).rejects.toThrow('Estimate 估算系统不合法')
    await expect(updateProjectEstimateSystem('missing', 'points')).rejects.toThrow(
      '项目不存在',
    )
    const actions = (await listAuditEvents({ workspaceId, limit: 100 })).events.map(
      (event) => event.action,
    )
    expect(actions).toContain('project.estimate_system_updated')
  })

  it('accepts CreateProjectInput.estimateSystem and rejects invalid enum', async () => {
    const alice = fakeContext('u1')
    const result = await runGql(
      `mutation($input: CreateProjectInput!) {
        createProject(input: $input) { id estimateSystem }
      }`,
      alice,
      { input: { name: 'Estimated Project', estimateSystem: 'points' } },
    )
    expect(result.errors).toBeUndefined()
    expect(result.data?.createProject.estimateSystem).toBe('points')
    const invalid = await runGql(
      `mutation($input: CreateProjectInput!) {
        createProject(input: $input) { id }
      }`,
      alice,
      { input: { name: 'Bad', estimateSystem: 'story' } },
    )
    expect(invalid.errors).toBeDefined()
  })
})
