import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { graphql } from 'graphql'
import { makeExecutableSchema } from '@graphql-tools/schema'

const testHome = vi.hoisted(() => {
  const base =
    process.env.TMPDIR?.replace(/\/$/, '') ||
    '/private/var/folders/f4/z0n_1n4x4pjc_v9hddtvx14r0000gp/T/opencode'
  return `${base}/wp-task-prompt-test-${process.pid}-${Math.random().toString(36).slice(2)}`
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
import { createTask } from '../../server/tasks'
import { createMemo, createSubmission } from '../../server/activity'
import { createDocument } from '../../server/documents'
import { rebuildLinksIndex } from '../../server/contextLinks'
import { taskEntityUri } from '../../src/domain/workingPlaneUri'
import { typeDefs } from '../../server/graphql/schema'
import { resolvers } from '../../server/graphql/resolvers'
import type { GraphQLContext } from '../../server/context'

const schema = makeExecutableSchema({ typeDefs, resolvers })
let runtime: WorkspaceRuntime
let workspaceId: string
let projectId: string
let taskId: string
let privateTaskId: string

function userContext(userId: 'u1' | 'u2'): GraphQLContext {
  const user =
    userId === 'u1'
      ? { id: 'u1', username: 'alice', name: 'Alice', createdAt: '2026-01-01T00:00:00.000Z', role: 'member' as const, disabledAt: null }
      : { id: 'u2', username: 'bob', name: 'Bob', createdAt: '2026-01-01T00:00:00.000Z', role: 'member' as const, disabledAt: null }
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

async function runGql(source: string, context: GraphQLContext, variables: Record<string, unknown> = {}) {
  return (await graphql({ schema, source, contextValue: context, variableValues: variables })) as {
    data?: Record<string, any> | null
    errors?: Array<{ message: string; extensions?: Record<string, unknown> }>
  }
}

const promptQuery = `query($taskId: ID!, $maxChars: Int) { taskAgentPrompt(taskId: $taskId, maxChars: $maxChars) }`

beforeEach(async () => {
  rmSync(testHome, { recursive: true, force: true })
  mkdirSync(testHome, { recursive: true })
  const home = join(testHome, '.agentworking-plane')
  mkdirSync(home, { recursive: true })
  workspaceId = `ws-prompt-${Math.random().toString(36).slice(2)}`
  runtime = await initWorkspaceData(join(testHome, 'default-ws'), { workspaceId, name: 'Prompt Test' })
  setDefaultWorkspaceRuntime(runtime)
  const users = ['u1', 'u2'].map((id) => ({
    id,
    username: id,
    name: id === 'u1' ? 'Alice' : 'Bob',
    passwordSalt: 'x',
    passwordHash: 'x',
    role: 'member',
    disabledAt: null,
    createdAt: '2026-01-01T00:00:00.000Z',
  }))
  writeFileSync(join(home, 'accounts.json'), JSON.stringify({ users }))
  writeFileSync(
    join(home, 'workspaces.json'),
    JSON.stringify({
      workspaces: [
        {
          id: workspaceId,
          name: 'Prompt Test',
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
  projectId = (await createProject({ name: 'Prompt Project' })).id
  taskId = (
    await createTask(
      {
        title: 'Prompt Task',
        notes: 'Implement carefully with acceptance criteria.',
        projectId,
        tags: ['agent'],
        priority: 'high',
      },
      'u1',
    )
  ).id
  privateTaskId = (
    await createTask(
      { title: 'Private Task', projectId, visibility: 'private', visibleUserIds: ['u1'] },
      'u1',
    )
  ).id
  await createMemo({
    taskId,
    title: 'Plan memo',
    body: 'Step one; step two',
    actor: { kind: 'human', name: 'Alice', modelId: null },
  })
  await createSubmission({
    taskId,
    hash: 'commit:abc1234',
    machine: 'ci',
    note: 'implemented feature',
    prUrl: 'https://example.com/pr/9',
    branch: 'feat/prompt',
    actor: { kind: 'human', name: 'Alice', modelId: null },
  })
  await createDocument(
    {
      scope: 'project',
      projectId,
      title: 'Design Context',
      body: `Refs ${taskEntityUri(workspaceId, taskId)}`,
    },
    'u1',
  )
  await rebuildLinksIndex()
})

afterAll(() => {
  rmSync(testHome, { recursive: true, force: true })
})

describe('taskAgentPrompt (Plane P2-8a)', () => {
  it('builds prompt from task notes, memos, submissions, linked docs with visibility', async () => {
    const res = await runGql(promptQuery, userContext('u1'), { taskId })
    expect(res.errors).toBeUndefined()
    const prompt = res.data?.taskAgentPrompt as string
    expect(prompt).toContain('# Agent Task Prompt')
    expect(prompt).toContain('- Title: Prompt Task')
    expect(prompt).toContain('- Status: open · Priority: high')
    expect(prompt).toContain('Prompt Project')
    expect(prompt).toContain('Implement carefully with acceptance criteria.')
    expect(prompt).toContain('## Recent Memos')
    expect(prompt).toContain('Plan memo')
    expect(prompt).toContain('## Recent Submissions')
    expect(prompt).toContain('commit:abc1234')
    expect(prompt).toContain('PR: https://example.com/pr/9')
    expect(prompt).toContain('branch: feat/prompt')
    expect(prompt).toContain('## Related Documents')
    expect(prompt).toContain('Design Context')
    expect(prompt).toContain('## Working Rules')

    const truncated = await runGql(promptQuery, userContext('u1'), { taskId, maxChars: 500 })
    expect(truncated.errors).toBeUndefined()
    expect((truncated.data?.taskAgentPrompt as string).length).toBeLessThanOrEqual(500)
    expect(truncated.data?.taskAgentPrompt).toContain('[truncated]')

    const member = await runGql(promptQuery, userContext('u2'), { taskId })
    expect(member.errors).toBeUndefined()
    expect(member.data?.taskAgentPrompt).toContain('Prompt Task')

    // private 任务对其他成员不可见。
    const privatePrompt = await runGql(promptQuery, userContext('u2'), { taskId: privateTaskId })
    expect(privatePrompt.errors?.[0]?.extensions?.code).toBe('FORBIDDEN')
  })
})
