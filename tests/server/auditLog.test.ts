import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { graphql } from 'graphql'
import { makeExecutableSchema } from '@graphql-tools/schema'

const testHome = vi.hoisted(() => {
  const base =
    process.env.TMPDIR?.replace(/\/$/, '') ||
    '/private/var/folders/f4/z0n_1n4x4pjc_v9hddtvx14r0000gp/T/opencode'
  return `${base}/wp-audit-log-test-${process.pid}-${Math.random().toString(36).slice(2)}`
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
import { appendAuditEvent, exportAuditEvents, listAuditEvents } from '../../server/audit'
import { typeDefs } from '../../server/graphql/schema'
import { resolvers } from '../../server/graphql/resolvers'
import type { GraphQLContext } from '../../server/context'
import type { PublicAgent } from '../../server/agents'

const schema = makeExecutableSchema({ typeDefs, resolvers })

let runtime: WorkspaceRuntime
let workspaceId: string
let projectA: string
let projectB: string

function makeUser(id: string, username: string, name: string, role: 'member' | 'instance_owner' = 'member') {
  return {
    id,
    username,
    name,
    createdAt: '2026-01-01T00:00:00.000Z',
    role,
    disabledAt: null,
  }
}

function ownerContext(role: 'member' | 'instance_owner' = 'member'): GraphQLContext {
  const user = makeUser('u1', 'alice', 'Alice Owner', role)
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

function memberContext(): GraphQLContext {
  const user = makeUser('u2', 'bob', 'Bob Member')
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

function agentContext(): GraphQLContext {
  const agent: PublicAgent = {
    id: 'agent-audit-1',
    name: 'Audit Agent',
    modelId: null,
    description: '',
    scopes: ['WORKSPACE_READ', 'WORKSPACE_WRITE'],
    createdAt: '2026-01-01T00:00:00.000Z',
    createdBy: 'u1',
    lastUsedAt: null,
  }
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

const workspaceAuditQuery = `
  query(
    $action: String
    $projectId: ID
    $actor: String
    $targetType: String
    $targetId: String
    $from: String
    $to: String
    $limit: Int
    $offset: Int
  ) {
    workspaceAuditLog(
      action: $action
      projectId: $projectId
      actor: $actor
      targetType: $targetType
      targetId: $targetId
      from: $from
      to: $to
      limit: $limit
      offset: $offset
    ) {
      total
      events {
        id
        at
        actorId
        actorName
        actorKind
        action
        targetType
        targetId
        workspaceId
        projectId
        detail
      }
    }
  }
`
const exportAuditQuery = `
  query($format: AuditExportFormat!, $filter: AuditFilterInput) {
    exportAuditLog(format: $format, filter: $filter)
  }
`
const instanceAuditQuery = `
  query($projectId: ID, $actor: String, $action: String, $from: String, $to: String) {
    instanceAuditLog(projectId: $projectId, actor: $actor, action: $action, from: $from, to: $to) {
      total
      events { id action projectId detail actorName }
    }
  }
`

let eventSecretId = ''
let eventFormulaId = ''

beforeEach(async () => {
  rmSync(testHome, { recursive: true, force: true })
  mkdirSync(testHome, { recursive: true })
  const home = join(testHome, '.agentworking-plane')
  mkdirSync(home, { recursive: true })
  workspaceId = `ws-audit-${Math.random().toString(36).slice(2)}`
  runtime = await initWorkspaceData(join(testHome, 'default-ws'), {
    workspaceId,
    name: 'Audit Test',
  })
  setDefaultWorkspaceRuntime(runtime)
  const users = [
    { ...makeUser('u1', 'alice', 'Alice Owner'), passwordSalt: 'x', passwordHash: 'x' },
    { ...makeUser('u2', 'bob', 'Bob Member'), passwordSalt: 'x', passwordHash: 'x' },
  ]
  writeFileSync(join(home, 'accounts.json'), JSON.stringify({ users }))
  writeFileSync(
    join(home, 'workspaces.json'),
    JSON.stringify({
      workspaces: [
        {
          id: workspaceId,
          name: 'Audit Test',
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
  projectA = (await createProject({ name: 'Audit Project A' })).id
  projectB = (await createProject({ name: 'Audit Project B' })).id

  // 种子审计事件：projectId 过滤 / actor / action / target / 脱敏 / metadata 排除 / 工作区隔离。
  const secretEvent = await appendAuditEvent({
    actor: { id: 'u2', name: 'Bob Member', kind: 'human' },
    action: 'task.created',
    targetType: 'task',
    targetId: 'task-1',
    workspaceId,
    projectId: projectA,
    detail: 'created token=wp_agent_supersecret password=hunter2',
    metadata: { secret: 'meta-secret', projectId: projectA },
  })
  eventSecretId = secretEvent.id
  await appendAuditEvent({
    actor: { id: 'u1', name: 'Alice Owner', kind: 'human' },
    action: 'document.updated',
    targetType: 'document',
    targetId: 'doc-1',
    workspaceId,
    projectId: projectB,
    detail: 'updated doc',
  })
  // targetType=project 自动推导 projectId。
  await appendAuditEvent({
    actor: { id: 'u1', name: 'Alice Owner', kind: 'human' },
    action: 'project.updated',
    targetType: 'project',
    targetId: projectA,
    workspaceId,
    detail: 'project meta updated',
  })
  await appendAuditEvent({
    actor: { id: 'u9', name: 'Other Workspace', kind: 'human' },
    action: 'task.created',
    targetType: 'task',
    targetId: 'task-other',
    workspaceId: 'ws-other',
    projectId: projectB,
    detail: 'hidden',
  })
  const formulaEvent = await appendAuditEvent({
    actor: { id: 'u1', name: 'Alice Owner', kind: 'human' },
    action: 'task.imported',
    targetType: 'task',
    targetId: 'task-2',
    workspaceId,
    projectId: projectA,
    detail: '=SUM(1,2) safe',
  })
  eventFormulaId = formulaEvent.id
})

afterAll(() => {
  rmSync(testHome, { recursive: true, force: true })
})

describe('Audit log filtering, redaction and export (P1-6b)', () => {
  it('supports project/action/actor/target/time filters, redacts output and writes read audit', async () => {
    const today = new Date().toISOString().slice(0, 10)

    const byProject = await runGql(workspaceAuditQuery, ownerContext(), { projectId: projectA })
    expect(byProject.errors).toBeUndefined()
    const projectEvents = byProject.data?.workspaceAuditLog.events as any[]
    expect(projectEvents.map((e) => e.id)).toEqual(
      expect.arrayContaining([eventSecretId, eventFormulaId]),
    )
    expect(projectEvents.every((e) => e.projectId === projectA)).toBe(true)
    expect(projectEvents.some((e) => e.actorId === 'u9')).toBe(false)
    // GraphQL 读取同样脱敏，且不泄露 metadata。
    const secretEvent = projectEvents.find((e) => e.id === eventSecretId)
    expect(secretEvent?.detail).toContain('[REDACTED]')
    expect(secretEvent?.detail).not.toContain('wp_agent_supersecret')
    expect(secretEvent?.detail).not.toContain('hunter2')
    expect(secretEvent).not.toHaveProperty('metadata')

    const wildcard = await runGql(workspaceAuditQuery, ownerContext(), {
      projectId: projectA,
      action: 'task.*',
    })
    expect(wildcard.data?.workspaceAuditLog.events.map((e: any) => e.id)).toEqual(
      expect.arrayContaining([eventSecretId, eventFormulaId]),
    )
    const exactAction = await runGql(workspaceAuditQuery, ownerContext(), {
      action: 'document.updated',
    })
    expect(exactAction.data?.workspaceAuditLog.events).toHaveLength(1)
    expect(exactAction.data?.workspaceAuditLog.events[0].projectId).toBe(projectB)

    const byActorName = await runGql(workspaceAuditQuery, ownerContext(), {
      projectId: projectA,
      actor: 'bob',
    })
    expect(byActorName.data?.workspaceAuditLog.events.map((e: any) => e.id)).toEqual([eventSecretId])
    const byActorId = await runGql(workspaceAuditQuery, ownerContext(), {
      actor: 'u1',
      action: 'project.updated',
    })
    expect(byActorId.data?.workspaceAuditLog.events).toHaveLength(1)
    expect(byActorId.data?.workspaceAuditLog.events[0].projectId).toBe(projectA)

    const byTarget = await runGql(workspaceAuditQuery, ownerContext(), {
      targetType: 'document',
      targetId: 'doc-1',
    })
    expect(byTarget.data?.workspaceAuditLog.events).toHaveLength(1)

    const byToday = await runGql(workspaceAuditQuery, ownerContext(), {
      projectId: projectA,
      from: today,
      to: today,
    })
    expect(byToday.data?.workspaceAuditLog.events.length).toBeGreaterThanOrEqual(2)
    const future = await runGql(workspaceAuditQuery, ownerContext(), {
      from: '2999-01-01',
      to: '2999-01-02',
    })
    expect(future.data?.workspaceAuditLog.events).toHaveLength(0)
    const invalidRange = await runGql(workspaceAuditQuery, ownerContext(), {
      from: '2026-03-02',
      to: '2026-03-01',
    })
    expect(invalidRange.errors?.[0]?.extensions?.code).toBe('BAD_USER_INPUT')

    // 读取审计本身写审计事件（不包含在本次返回中，后续可查询）。
    const auditAfterRead = await listAuditEvents({ workspaceId, action: 'audit_log.read', limit: 20 })
    expect(auditAfterRead.total).toBeGreaterThanOrEqual(4)
    const readEvent = auditAfterRead.events[0]!
    expect(readEvent.detail).toContain('scope=workspace')
    expect(
      auditAfterRead.events.some(
        (event) =>
          event.detail?.includes('scope=workspace') &&
          event.detail.includes(`projectId=${projectA}`),
      ),
    ).toBe(true)
    expect(readEvent.actorName).toBe('Alice Owner')
    expect(readEvent.targetType).toBe('audit_log')

    // 成员 / Agent 不可读取工作区审计。
    expect((await runGql(workspaceAuditQuery, memberContext())).errors?.[0]?.extensions?.code).toBe(
      'FORBIDDEN',
    )
    expect((await runGql(workspaceAuditQuery, agentContext())).errors?.[0]?.extensions?.code).toBe(
      'FORBIDDEN',
    )

    // 实例审计查询（instance owner）同样支持 filter 并写读取审计。
    const instanceResult = await runGql(instanceAuditQuery, ownerContext('instance_owner'), {
      projectId: projectA,
      actor: 'alice',
      from: today,
      to: today,
    })
    expect(instanceResult.errors).toBeUndefined()
    expect(instanceResult.data?.instanceAuditLog.events.map((e: any) => e.id)).toEqual(
      expect.arrayContaining([eventFormulaId]),
    )
    expect(instanceResult.data?.instanceAuditLog.events.some((e: any) => e.actorId === 'u9')).toBe(false)

    // 直接服务导出（无分页限制）也支持相同过滤。
    const exported = await exportAuditEvents({ workspaceId, projectId: projectA })
    expect(exported.map((event) => event.id)).toEqual(
      expect.arrayContaining([eventSecretId, eventFormulaId]),
    )
  })

  it('exports redacted CSV / JSON for workspace owner/admin and writes export audit', async () => {
    const csv = await runGql(exportAuditQuery, ownerContext(), {
      format: 'csv',
      filter: { projectId: projectA },
    })
    expect(csv.errors).toBeUndefined()
    const csvText = csv.data?.exportAuditLog as string
    expect(csvText.split('\n')[0]).toBe(
      'id,at,actorId,actorName,actorKind,action,targetType,targetId,projectId,workspaceId,detail',
    )
    expect(csvText).toContain(projectA)
    expect(csvText).toContain("'=SUM(1,2) safe")
    expect(csvText).toContain('[REDACTED]')
    expect(csvText).not.toContain('wp_agent_supersecret')
    expect(csvText).not.toContain('hunter2')
    expect(csvText).not.toContain('meta-secret')
    expect(csvText).not.toContain(projectB)

    const json = await runGql(exportAuditQuery, ownerContext(), {
      format: 'json',
      filter: { action: 'task.*' },
    })
    expect(json.errors).toBeUndefined()
    const parsed = JSON.parse(json.data?.exportAuditLog as string) as {
      count: number
      events: Array<Record<string, any>>
    }
    // 当前工作区 task.*：task.created + task.imported（其他工作区事件被 workspaceId 隔离）。
    expect(parsed.count).toBe(2)
    expect(parsed.events.map((e) => e.id)).toEqual(
      expect.arrayContaining([eventSecretId, eventFormulaId]),
    )
    expect(parsed.events[0]).not.toHaveProperty('metadata')
    const secretRow = parsed.events.find((e) => e.id === eventSecretId)
    expect(secretRow?.detail).toContain('[REDACTED]')
    expect(JSON.stringify(parsed)).not.toContain('wp_agent_supersecret')
    expect(JSON.stringify(parsed)).not.toContain('meta-secret')

    const invalidExport = await runGql(exportAuditQuery, ownerContext(), {
      format: 'csv',
      filter: { from: '2026-03-02', to: '2026-03-01' },
    })
    expect(invalidExport.errors?.[0]?.extensions?.code).toBe('BAD_USER_INPUT')

    // 仅工作区 owner/admin；成员与 Agent 拒绝。
    expect(
      (
        await runGql(exportAuditQuery, memberContext(), {
          format: 'csv',
          filter: {},
        })
      ).errors?.[0]?.extensions?.code,
    ).toBe('FORBIDDEN')
    expect(
      (
        await runGql(exportAuditQuery, agentContext(), {
          format: 'json',
          filter: {},
        })
      ).errors?.[0]?.extensions?.code,
    ).toBe('FORBIDDEN')

    // 导出审计事件写入（含格式 / 数量 / 过滤条件，不含敏感内容）。
    const exportedEvents = await listAuditEvents({
      workspaceId,
      action: 'audit_log.exported',
      limit: 20,
    })
    expect(exportedEvents.total).toBe(2)
    const csvAudit = exportedEvents.events.find((event) => event.detail?.includes('format=csv'))
    const jsonAudit = exportedEvents.events.find((event) => event.detail?.includes('format=json'))
    expect(csvAudit?.detail).toContain(`projectId=${projectA}`)
    expect(jsonAudit?.detail).toContain('format=json')
    expect(jsonAudit?.detail).toContain('action=task.*')
    expect(JSON.stringify(exportedEvents.events)).not.toContain('wp_agent_supersecret')
    expect(JSON.stringify(exportedEvents.events)).not.toContain('hunter2')
  })
})
