import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { graphql } from 'graphql'
import { makeExecutableSchema } from '@graphql-tools/schema'

const testHome = vi.hoisted(() => {
  const base =
    process.env.TMPDIR?.replace(/\/$/, '') ||
    '/private/var/folders/f4/z0n_1n4x4pjc_v9hddtvx14r0000gp/T/opencode'
  return `${base}/wp-opencode-usage-test-${process.pid}-${Math.random().toString(36).slice(2)}`
})
vi.mock('node:os', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:os')>()
  return { ...actual, homedir: () => testHome }
})

import { initWorkspaceData, setDefaultWorkspaceRuntime, type WorkspaceRuntime } from '../../server/storage'
import { createProject, getWorkspaceOrg } from '../../server/workspaceOrg'
import {
  fetchOpenCodeGoUsage,
  getOpenCodeGoApiKey,
  syncOpenCodeGoUsageToProject,
} from '../../server/opencodeUsage'
import { parseOpenCodeGoUsage } from '../../src/domain/opencodeUsage'
import { typeDefs } from '../../server/graphql/schema'
import { resolvers } from '../../server/graphql/resolvers'
import type { GraphQLContext } from '../../server/context'

const schema = makeExecutableSchema({ typeDefs, resolvers })
let runtime: WorkspaceRuntime
let workspaceId: string
let projectId: string

function makeUser() {
  return {
    id: 'u1',
    username: 'alice',
    name: 'Alice',
    createdAt: '2026-01-01T00:00:00.000Z',
    role: 'member' as const,
    disabledAt: null,
    passwordSalt: 'x',
    passwordHash: 'x',
  }
}

function context(): GraphQLContext {
  const user = makeUser()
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

async function runGql(source: string, variables: Record<string, unknown> = {}) {
  return (await graphql({ schema, source, contextValue: context(), variableValues: variables })) as {
    data?: Record<string, any> | null
    errors?: Array<{ message: string; extensions?: Record<string, unknown> }>
  }
}

const usagePayload = {
  usage: {
    rolling: { status: 'ok', percent: 2, resetsAt: '2026-12-30T08:33:06.000Z' },
    weekly: { status: 'ok', percent: 22, resetsAt: '2027-01-04T00:00:00.000Z' },
    monthly: { status: 'ok', percent: 92, resetsAt: '2026-12-30T23:33:30.000Z' },
  },
}

beforeEach(async () => {
  rmSync(testHome, { recursive: true, force: true })
  mkdirSync(testHome, { recursive: true })
  const home = join(testHome, '.agentworking-plane')
  mkdirSync(home, { recursive: true })
  workspaceId = `ws-opencode-usage-${Math.random().toString(36).slice(2)}`
  runtime = await initWorkspaceData(join(testHome, 'default-ws'), {
    workspaceId,
    name: 'OpenCode Usage Test',
  })
  setDefaultWorkspaceRuntime(runtime)
  writeFileSync(join(home, 'accounts.json'), JSON.stringify({ users: [makeUser()] }))
  writeFileSync(
    join(home, 'workspaces.json'),
    JSON.stringify({
      workspaces: [
        {
          id: workspaceId,
          name: 'OpenCode Usage Test',
          rootDir: runtime.rootDir,
          dataDir: runtime.dataDir,
          ownerId: 'u1',
          members: ['u1'],
          admins: [],
          isDefault: true,
          archivedAt: null,
          createdAt: '2026-01-01T00:00:00.000Z',
        },
      ],
    }),
  )
  projectId = (await createProject({ name: 'OpenCode Usage Project' })).id
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
})

afterAll(() => rmSync(testHome, { recursive: true, force: true }))

describe('OpenCode Go usage', () => {
  it('parses monthly usage into remaining percent', () => {
    const parsed = parseOpenCodeGoUsage(usagePayload, '2026-12-30T06:33:00.000Z')
    expect(parsed).toEqual({
      monthlyRemainingPercent: 8,
      monthlyUsedPercent: 92,
      monthlyStatus: 'ok',
      monthlyResetsAt: '2026-12-30T23:33:30.000Z',
      updatedAt: '2026-12-30T06:33:00.000Z',
    })
    expect(() => parseOpenCodeGoUsage({ usage: {} })).toThrow('monthly')
  })

  it('reads env key and calls usage endpoint with bearer auth', async () => {
    vi.stubEnv('OPENCODE_API_KEY', 'env-key')
    expect(getOpenCodeGoApiKey()).toBe('env-key')
    const fetchMock = vi.fn(async () => new Response(JSON.stringify(usagePayload), { status: 200 }))
    vi.stubGlobal('fetch', fetchMock)
    const usage = await fetchOpenCodeGoUsage({ now: () => new Date('2026-12-30T06:33:00.000Z') })
    expect(usage.monthlyRemainingPercent).toBe(8)
    expect(fetchMock).toHaveBeenCalledTimes(1)
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit]
    expect(url).toBe('https://opencode.ai/inference/go/v1/usage')
    expect((init.headers as Record<string, string>).Authorization).toBe('Bearer env-key')
  })

  it('syncs recurrence action to project.openCodeUsage and keeps last usage on failure', async () => {
    vi.stubEnv('OPENCODE_GO_API_KEY', 'sync-key')
    const fetchMock = vi.fn(async () => new Response(JSON.stringify(usagePayload), { status: 200 }))
    vi.stubGlobal('fetch', fetchMock)
    const created = await runGql(
      `mutation($input: CreateTaskRecurrenceInput!) {
        createTaskRecurrence(input: $input) {
          id action cron timezone enabled nextRunAt lastRunError
          template { title projectId }
          version
        }
      }`,
      {
        input: {
          name: 'OpenCode 用量同步',
          action: 'sync_opencode_go_usage',
          frequency: 'cron',
          cron: '0 0,8,10,12,14,16,18,20,22 * * *',
          timezone: 'Asia/Shanghai',
          template: { title: '同步 OpenCode Go 月度剩余用量', projectId },
        },
      },
    )
    expect(created.errors).toBeUndefined()
    const rule = created.data?.createTaskRecurrence
    expect(rule.action).toBe('sync_opencode_go_usage')
    expect(rule.cron).toBe('0 0,8,10,12,14,16,18,20,22 * * *')
    expect(rule.timezone).toBe('Asia/Shanghai')

    const ran = await runGql(
      `mutation($id: ID!) {
        runTaskRecurrence(id: $id) {
          taskId error
          usage { monthlyRemainingPercent monthlyUsedPercent monthlyStatus monthlyResetsAt updatedAt }
          recurrence { action lastRunError lastRunAt nextRunAt version }
        }
      }`,
      { id: rule.id },
    )
    expect(ran.errors).toBeUndefined()
    expect(ran.data?.runTaskRecurrence.taskId).toBeNull()
    expect(ran.data?.runTaskRecurrence.error).toBeNull()
    expect(ran.data?.runTaskRecurrence.usage.monthlyRemainingPercent).toBe(8)
    expect(ran.data?.runTaskRecurrence.recurrence.lastRunError).toBeNull()
    const org = await getWorkspaceOrg()
    const project = org.projects.find((item) => item.id === projectId)
    expect(project?.opencodeUsage?.monthlyRemainingPercent).toBe(8)
    expect(project?.opencodeUsage?.monthlyUsedPercent).toBe(92)

    // 凭证缺失时运行失败：记录 lastRunError，且保留上次成功的用量快照。
    vi.stubEnv('OPENCODE_GO_API_KEY', '')
    vi.stubEnv('OPENCODE_API_KEY', '')
    const failed = await runGql(
      `mutation($id: ID!) {
        runTaskRecurrence(id: $id) { taskId error recurrence { lastRunError } }
      }`,
      { id: rule.id },
    )
    expect(failed.errors).toBeUndefined()
    expect(failed.data?.runTaskRecurrence.error).toContain('未配置 OpenCode Go 凭证')
    expect(failed.data?.runTaskRecurrence.recurrence.lastRunError).toContain('未配置 OpenCode Go 凭证')
    const afterFailure = await getWorkspaceOrg()
    expect(
      afterFailure.projects.find((item) => item.id === projectId)?.opencodeUsage
        ?.monthlyRemainingPercent,
    ).toBe(8)

    // 直接同步函数也返回写入后的快照。
    vi.stubEnv('OPENCODE_GO_API_KEY', 'sync-key')
    const usage = await syncOpenCodeGoUsageToProject(projectId, {
      fetchImpl: vi.fn(async () => new Response(JSON.stringify(usagePayload), { status: 200 })) as unknown as typeof fetch,
    })
    expect(usage.monthlyRemainingPercent).toBe(8)
  })
})
