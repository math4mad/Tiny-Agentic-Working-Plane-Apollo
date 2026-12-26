/**
 * 专家 / 工作区长期记忆与规则测试：
 * - 领域纯函数：预算裁剪与截断、alwaysInject 规则优先、关键词检索（中文 2-gram）、
 *   private 任务来源过滤；
 * - 存储与 CRUD：工作区/专家作用域权限、乐观锁、启停、删除、来源校验、审计脱敏；
 * - Agent Token 受控写入（仅带来源的非常驻 lesson/background）；
 * - Done 自动追加（可开关、幂等、专家/工作区落点、摘要不含任务正文）；
 * - 运行时收集与工具（read_memory / search_memory）；工作区隔离与旧数据归一化。
 */
import { mkdirSync, readFileSync, rmSync } from 'node:fs'
import type { ServerResponse } from 'node:http'
import { join } from 'node:path'
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest'

const testHome = vi.hoisted(() => {
  const base =
    process.env.TMPDIR?.replace(/\/$/, '') ||
    '/private/var/folders/f4/z0n_1n4x4pjc_v9hddtvx14r0000gp/T/opencode'
  return `${base}/wp-memory-test-${process.pid}-${Math.random().toString(36).slice(2)}`
})

vi.mock('node:os', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:os')>()
  return { ...actual, homedir: () => testHome }
})

import { register, type PublicUser } from '../../server/auth'
import { auditActorFromUser, listAuditEvents } from '../../server/audit'
import {
  appendDoneForTask,
  collectMemoryEntriesForRun,
  createMemory,
  deleteMemory,
  getMemoryById,
  listMemoryEntries,
  normalizeMemoryEntry,
  readAllMemoryEntries,
  setMemoryEnabled,
  updateMemory,
  type MemoryHumanActor,
  type MemoryWriteActor,
} from '../../server/agentMemory'
import { createExpert } from '../../server/experts'
import { createAgentTools } from '../../server/agent/tools'
import { makeTask } from '../../src/domain/task'
import {
  MEMORY_DEFAULT_BUDGET_CHARS,
  buildMemoryPromptSection,
  filterMemoryEntriesForTaskContext,
  resolveMemoryBudgetChars,
  searchMemoryEntries,
  tokenizeMemoryQuery,
  type MemoryEntry,
} from '../../src/domain/memory'
import {
  initWorkspaceData,
  runWithWorkspace,
  setDefaultWorkspaceRuntime,
  type WorkspaceRuntime,
} from '../../server/storage'
import {
  initWorkspaceRegistry,
  joinDefaultWorkspace,
  updateWorkspaceMemberRole,
} from '../../server/workspaces'

function fakeResponse(): ServerResponse {
  return { setHeader() {} } as unknown as ServerResponse
}

async function registerUser(username: string): Promise<PublicUser> {
  return register({ username, password: 'secret1' }, fakeResponse())
}

let runtime: WorkspaceRuntime
let alice: PublicUser
let bobMember: PublicUser
let carolAdmin: PublicUser
let ownerActor: MemoryHumanActor
let memberActor: MemoryHumanActor

beforeEach(async () => {
  delete process.env.WORKING_PLANE_AGENT_MEMORY_DONE_ENABLED
  delete process.env.WORKING_PLANE_AGENT_MEMORY_MAX_CHARS
  rmSync(testHome, { recursive: true, force: true })
  mkdirSync(testHome, { recursive: true })
  runtime = await initWorkspaceData(join(testHome, 'default-ws'), {
    workspaceId: 'ws-memory-test',
    name: 'Memory Test',
  })
  setDefaultWorkspaceRuntime(runtime)
  await initWorkspaceRegistry()
  alice = await registerUser('alice')
  bobMember = await registerUser('bob')
  carolAdmin = await registerUser('carol')
  await joinDefaultWorkspace(alice.id)
  await joinDefaultWorkspace(bobMember.id)
  await joinDefaultWorkspace(carolAdmin.id)
  await updateWorkspaceMemberRole(runtime.workspaceId, alice.id, carolAdmin.id, 'admin')
  ownerActor = {
    kind: 'human',
    userId: alice.id,
    role: 'owner',
    auditActor: auditActorFromUser(alice),
  }
  memberActor = {
    kind: 'human',
    userId: bobMember.id,
    role: 'member',
    auditActor: auditActorFromUser(bobMember),
  }
})

afterAll(() => {
  rmSync(testHome, { recursive: true, force: true })
})

function entryFixture(patch: Partial<MemoryEntry> = {}): MemoryEntry {
  return {
    id: 'entry-1',
    scope: 'workspace',
    expertId: null,
    kind: 'rule',
    content: '始终使用中文回答',
    enabled: true,
    alwaysInject: true,
    provenance: {
      sourceType: 'human',
      sourceActor: { kind: 'human', name: 'Alice', modelId: null },
      sourceTaskId: null,
      sourceRunId: null,
      sourceActivityId: null,
      sourceUri: null,
    },
    createdBy: 'user-1',
    createdAt: '2026-12-26T10:00:00.000Z',
    updatedAt: '2026-12-26T10:00:00.000Z',
    version: 1,
    ...patch,
  }
}

describe('memory domain pure functions', () => {
  it('builds prompt section with always-inject rules before matched on-demand entries and excludes disabled', () => {
    const entries: MemoryEntry[] = [
      entryFixture({
        id: 'expert-rule',
        scope: 'expert',
        expertId: 'expert-1',
        kind: 'rule',
        content: '专家规则 A',
      }),
      entryFixture({
        id: 'ws-rule',
        scope: 'workspace',
        kind: 'rule',
        content: '工作区规则 B',
        updatedAt: '2026-12-26T09:00:00.000Z',
      }),
      entryFixture({
        id: 'background-1',
        kind: 'background',
        content: '未命中的背景',
        alwaysInject: false,
      }),
      entryFixture({
        id: 'background-2',
        kind: 'background',
        content: '命中的背景',
        alwaysInject: false,
      }),
      entryFixture({
        id: 'disabled-rule',
        kind: 'rule',
        content: '已停用规则',
        enabled: false,
      }),
    ]
    const result = buildMemoryPromptSection(entries, {
      budgetChars: 800,
      matched: [entries[3]],
    })
    expect(result.text).toContain('工作区规则 B')
    expect(result.text).toContain('专家规则 A')
    expect(result.text).toContain('命中的背景')
    expect(result.text).not.toContain('未命中的背景')
    expect(result.text).not.toContain('已停用规则')
    expect(result.text.indexOf('工作区规则 B')).toBeLessThan(result.text.indexOf('专家规则 A'))
    expect(result.injectedIds).toEqual(['ws-rule', 'expert-rule', 'background-2'])
    expect(result.truncated).toBe(false)
    expect(result.omittedCount).toBe(0)
  })

  it('returns empty text when no enabled entries (old behavior preserved)', () => {
    expect(buildMemoryPromptSection([]).text).toBe('')
    expect(
      buildMemoryPromptSection([entryFixture({ enabled: false })]).text,
    ).toBe('')
  })

  it('truncates over-budget entries and marks truncation/omitted count', () => {
    const entries = Array.from({ length: 8 }, (_, index) =>
      entryFixture({
        id: `rule-${index}`,
        kind: 'rule',
        content: `规则内容 ${index} ${'很长的规则'.repeat(30)}`,
        updatedAt: `2026-12-26T10:0${index}:00.000Z`,
      }),
    )
    const result = buildMemoryPromptSection(entries, { budgetChars: 260 })
    expect(result.truncated).toBe(true)
    expect(result.text.length).toBeLessThanOrEqual(260)
    expect(result.text).toContain('[truncated]')
    expect(result.injectedIds.length).toBeGreaterThanOrEqual(1)
    expect(result.injectedIds.length).toBeLessThan(entries.length)
    expect(result.omittedCount).toBeGreaterThan(0)
  })

  it('resolves env budget with clamps and default', () => {
    expect(resolveMemoryBudgetChars(undefined)).toBe(MEMORY_DEFAULT_BUDGET_CHARS)
    expect(resolveMemoryBudgetChars('not-a-number')).toBe(MEMORY_DEFAULT_BUDGET_CHARS)
    expect(resolveMemoryBudgetChars('500')).toBe(500)
    expect(resolveMemoryBudgetChars('10')).toBe(200)
    expect(resolveMemoryBudgetChars('999999')).toBe(20_000)
  })

  it('tokenizes Chinese bigrams + latin words and searches enabled entries by score', () => {
    expect(tokenizeMemoryQuery('部署 flow')).toEqual(['部署', 'flow'])
    expect(tokenizeMemoryQuery('部署流程')).toEqual(['部署', '署流', '流程'])
    const entries = [
      entryFixture({
        id: 'rule-bg',
        kind: 'background',
        alwaysInject: false,
        content: '发布部署流程与回滚步骤',
      }),
      entryFixture({
        id: 'rule-other',
        kind: 'lesson',
        alwaysInject: false,
        content: 'Code Review checklist',
      }),
      entryFixture({
        id: 'disabled',
        kind: 'lesson',
        alwaysInject: false,
        content: '部署 disabled',
        enabled: false,
      }),
    ]
    expect(searchMemoryEntries(entries, '部署').map((entry) => entry.id)).toEqual(['rule-bg'])
    expect(searchMemoryEntries(entries, '部署').map((entry) => entry.id)).not.toContain(
      'rule-other',
    )
    expect(searchMemoryEntries(entries, 'review').map((entry) => entry.id)).toEqual([
      'rule-other',
    ])
    expect(searchMemoryEntries(entries, '')).toEqual([])
  })

  it('filters private task provenance out of unrelated task contexts', () => {
    const privateTask = makeTask('task-private', {
      title: '私有任务',
      notes: 'secret',
      visibility: 'private',
    })
    const publicTask = makeTask('task-public', {
      title: '公开任务',
      notes: 'public',
    })
    const entries = [
      entryFixture({ id: 'no-source' }),
      entryFixture({
        id: 'private-done',
        kind: 'done',
        alwaysInject: false,
        provenance: {
          ...entryFixture().provenance,
          sourceTaskId: 'task-private',
        },
      }),
      entryFixture({
        id: 'public-done',
        kind: 'done',
        alwaysInject: false,
        provenance: {
          ...entryFixture().provenance,
          sourceTaskId: 'task-public',
        },
      }),
      entryFixture({
        id: 'missing-done',
        kind: 'done',
        alwaysInject: false,
        provenance: {
          ...entryFixture().provenance,
          sourceTaskId: 'task-missing',
        },
      }),
    ]
    const filtered = filterMemoryEntriesForTaskContext(
      entries,
      [privateTask, publicTask],
      'task-other',
    )
    expect(filtered.map((entry) => entry.id)).toEqual(['no-source', 'public-done'])
    const sameTask = filterMemoryEntriesForTaskContext(
      entries,
      [privateTask, publicTask],
      'task-private',
    )
    expect(sameTask.map((entry) => entry.id)).toEqual([
      'no-source',
      'private-done',
      'public-done',
    ])
  })
})

describe('memory service CRUD, permissions, provenance and audit', () => {
  it('creates chronological memory, enforces optimistic lock, toggles and deletes with audit metadata only', async () => {
    const created = await createMemory(
      {
        scope: 'workspace',
        kind: 'background',
        content: '  产品定位是 Human + Agent 协作工作台  ',
        alwaysInject: false,
        provenance: { sourceUri: `workingplane://workspace/${runtime.workspaceId}/proposal/p-1` },
      },
      ownerActor,
    )
    expect(created.content).toBe('产品定位是 Human + Agent 协作工作台')
    expect(created.enabled).toBe(true)
    expect(created.alwaysInject).toBe(false)
    expect(created.version).toBe(1)
    expect(created.provenance.sourceType).toBe('human')
    expect(created.provenance.sourceActor.kind).toBe('human')
    expect(created.provenance.sourceUri).toContain('/proposal/p-1')

    await expect(createMemory({ scope: 'workspace', kind: 'rule', content: '   ' }, ownerActor)).rejects.toThrow(
      /内容不能为空/,
    )
    await expect(
      createMemory({ scope: 'workspace', kind: 'rule', content: 'x'.repeat(2001) }, ownerActor),
    ).rejects.toThrow(/不能超过 2000/)
    await expect(
      createMemory({ scope: 'workspace', kind: 'background', content: 'x'.repeat(4001) }, ownerActor),
    ).rejects.toThrow(/不能超过 4000/)
    await expect(
      createMemory(
        {
          scope: 'workspace',
          kind: 'rule',
          content: '跨工作区来源',
          provenance: { sourceUri: 'workingplane://workspace/other-ws/task/1' },
        },
        ownerActor,
      ),
    ).rejects.toThrow(/当前工作区/)
    await expect(
      createMemory(
        { scope: 'expert', expertId: 'missing-expert', kind: 'lesson', content: 'x' },
        ownerActor,
      ),
    ).rejects.toThrow(/专家不存在/)
    await expect(
      createMemory({ scope: 'workspace', expertId: 'expert-1', kind: 'lesson', content: 'x' }, ownerActor),
    ).rejects.toThrow(/不能指定 expertId/)

    const rule = await createMemory(
      { scope: 'workspace', kind: 'rule', content: '始终输出中文', alwaysInject: false },
      ownerActor,
    )
    // rule 强制常驻
    expect(rule.alwaysInject).toBe(true)
    const updated = await updateMemory(
      rule.id,
      { content: '始终输出中文并注明依据', kind: 'lesson', alwaysInject: true },
      ownerActor,
      { expectedVersion: 1 },
    )
    expect(updated.version).toBe(2)
    expect(updated.kind).toBe('lesson')
    expect(updated.alwaysInject).toBe(true)
    await expect(
      updateMemory(rule.id, { content: '旧版本' }, ownerActor, { expectedVersion: 1 }),
    ).rejects.toThrow(/版本冲突/)

    const disabled = await setMemoryEnabled(rule.id, false, ownerActor, { expectedVersion: 2 })
    expect(disabled.version).toBe(3)
    expect(disabled.enabled).toBe(false)
    const noop = await setMemoryEnabled(rule.id, false, ownerActor, { expectedVersion: 3 })
    expect(noop.version).toBe(3)
    // 停用条目不出现在运行时收集里
    expect(await collectMemoryEntriesForRun({})).not.toContainEqual(
      expect.objectContaining({ id: rule.id }),
    )

    await expect(
      deleteMemory(rule.id, memberActor),
    ).rejects.toThrow(/权限|只有工作区所有者或管理员/)
    await deleteMemory(rule.id, ownerActor)
    expect(await getMemoryById(rule.id)).toBeNull()
    expect((await listMemoryEntries()).some((entry) => entry.id === rule.id)).toBe(false)

    const audit = await listAuditEvents({ targetId: rule.id, limit: 50 })
    const actions = audit.events.map((event) => event.action)
    expect(actions).toContain('memory.created')
    expect(actions).toContain('memory.updated')
    expect(actions).toContain('memory.disabled')
    expect(actions).toContain('memory.deleted')
    const rawAudit = readFileSync(join(testHome, '.agentworking-plane', 'audit-log.jsonl'), 'utf8')
    expect(rawAudit).not.toContain('始终输出中文')
    expect(rawAudit).not.toContain('产品定位是 Human + Agent 协作工作台')
  })

  it('enforces workspace vs expert scope permissions and expert editRoles', async () => {
    await expect(
      createMemory({ scope: 'workspace', kind: 'rule', content: 'member 写入' }, memberActor),
    ).rejects.toThrow(/所有者或管理员/)

    const expert = await createExpert(
      {
        name: '记忆专家',
        job: '负责长期记忆测试',
        baseRole: 'coding',
        permissions: { editRoles: ['owner'], useRoles: ['owner', 'admin', 'member'] },
      },
      { userId: alice.id, role: 'owner', auditActor: auditActorFromUser(alice) },
      runtime.workspaceId,
    )
    const ownerExpertNote = await createMemory(
      { scope: 'expert', expertId: expert.id, kind: 'lesson', content: '专家私有教训' },
      ownerActor,
    )
    expect(ownerExpertNote.scope).toBe('expert')
    expect(ownerExpertNote.expertId).toBe(expert.id)
    const adminActor: MemoryHumanActor = {
      kind: 'human',
      userId: carolAdmin.id,
      role: 'admin',
      auditActor: auditActorFromUser(carolAdmin),
    }
    // editRoles 仅 owner：admin 不可写专家记忆
    await expect(
      createMemory(
        { scope: 'expert', expertId: expert.id, kind: 'lesson', content: 'admin 写入' },
        adminActor,
      ),
    ).rejects.toThrow(/权限/)
    await expect(
      updateMemory(ownerExpertNote.id, { content: 'admin 修改' }, adminActor),
    ).rejects.toThrow(/权限/)
    // 工作区共享记忆 admin 可写
    await expect(
      createMemory({ scope: 'workspace', kind: 'rule', content: 'admin 规则' }, adminActor),
    ).resolves.toBeTruthy()
    // 专家私有记忆不出现在其他专家运行时
    const otherExpert = await createExpert(
      {
        name: '另一个专家',
        job: '另一个',
        baseRole: 'plan',
      },
      { userId: alice.id, role: 'owner', auditActor: auditActorFromUser(alice) },
      runtime.workspaceId,
    )
    const collected = await collectMemoryEntriesForRun({ expertId: otherExpert.id })
    expect(collected.some((entry) => entry.id === ownerExpertNote.id)).toBe(false)
    const withExpert = await collectMemoryEntriesForRun({ expertId: expert.id })
    expect(withExpert.some((entry) => entry.id === ownerExpertNote.id)).toBe(true)
  })

  it('allows controlled Agent Token writes with provenance only and denies edits/rules', async () => {
    const agentActor: MemoryWriteActor = {
      kind: 'agent',
      agentId: 'agent-1',
      name: 'MCP Worker',
      modelId: 'opencode-go/deepseek-v4.1-flash',
      auditActor: { id: 'agent-1', name: 'MCP Worker', kind: 'agent' },
    }
    await expect(
      createMemory({ scope: 'workspace', kind: 'rule', content: 'Agent 规则' }, agentActor),
    ).rejects.toThrow(/Agent Token 只能写入 lesson/)
    await expect(
      createMemory(
        { scope: 'workspace', kind: 'lesson', content: '无来源', alwaysInject: false },
        agentActor,
      ),
    ).rejects.toThrow(/必须提供来源/)
    await expect(
      createMemory(
        { scope: 'workspace', kind: 'lesson', content: '常驻', alwaysInject: true },
        agentActor,
      ),
    ).rejects.toThrow(/不能写入常驻/)
    const lesson = await createMemory(
      {
        scope: 'workspace',
        kind: 'lesson',
        content: 'Agent 记录的踩坑',
        provenance: { sourceTaskId: 'task-1', sourceRunId: 'run-1' },
      },
      agentActor,
    )
    expect(lesson.provenance.sourceType).toBe('agent')
    expect(lesson.provenance.sourceActor).toEqual({
      kind: 'agent',
      name: 'MCP Worker',
      modelId: 'opencode-go/deepseek-v4.1-flash',
    })
    await expect(updateMemory(lesson.id, { content: '改写' }, agentActor)).rejects.toThrow(
      /Agent Token 不能/,
    )
    await expect(setMemoryEnabled(lesson.id, false, agentActor)).rejects.toThrow(
      /Agent Token 不能/,
    )
    await expect(deleteMemory(lesson.id, agentActor)).rejects.toThrow(/Agent Token 不能/)
  })

  it('lists with filters/search and isolates memory per workspace dataDir', async () => {
    await createMemory({ scope: 'workspace', kind: 'rule', content: '部署规则 A' }, ownerActor)
    await createMemory(
      { scope: 'workspace', kind: 'lesson', content: 'Review checklist B' },
      ownerActor,
    )
    const searched = await listMemoryEntries({ search: '部署' })
    expect(searched.map((entry) => entry.content)).toEqual(['部署规则 A'])
    const onlyLessons = await listMemoryEntries({ kind: 'lesson' })
    expect(onlyLessons.every((entry) => entry.kind === 'lesson')).toBe(true)
    expect(onlyLessons).toHaveLength(1)

    const secondRuntime = await initWorkspaceData(join(testHome, 'second-ws'), {
      workspaceId: 'ws-memory-second',
      name: 'Second',
    })
    const secondEntries = await runWithWorkspace(secondRuntime, () => readAllMemoryEntries())
    expect(secondEntries).toEqual([])
  })

  it('normalizes legacy/corrupt records and enforces per-kind content limits', () => {
    const legacy = normalizeMemoryEntry({
      id: 'm-1',
      scope: 'workspace',
      kind: 'rule',
      content: 'x'.repeat(2500),
      provenance: { sourceType: 'unknown', sourceActor: { kind: 'agent', name: 'A' } },
      version: 2,
    })
    expect(legacy).not.toBeNull()
    expect(legacy?.content.length).toBe(2000)
    expect(legacy?.alwaysInject).toBe(true)
    expect(legacy?.provenance.sourceType).toBe('human')
    expect(legacy?.provenance.sourceActor).toEqual({ kind: 'agent', name: 'A', modelId: null })
    expect(normalizeMemoryEntry({ id: 'bad' })).toBeNull()
    expect(
      normalizeMemoryEntry({ id: 'm-2', scope: 'expert', expertId: null, kind: 'lesson', content: 'x' }),
    ).toBeNull()
  })
})

describe('Done auto append', () => {
  it('appends one Done line to expert or workspace, is idempotent, switchable and does not copy task notes', async () => {
    const expert = await createExpert(
      { name: '完成记录专家', job: '记忆测试', baseRole: 'coding' },
      { userId: alice.id, role: 'owner', auditActor: auditActorFromUser(alice) },
      runtime.workspaceId,
    )
    const task = makeTask('task-done-1', {
      title: '发布记忆功能',
      notes: '这是私有任务正文 secret-notes 不应该进 Done',
      visibility: 'private',
    })
    const done = await appendDoneForTask(task, {
      expertId: expert.id,
      actor: { kind: 'human', name: 'Alice', modelId: null },
      createdBy: alice.id,
      auditActor: auditActorFromUser(alice),
      sourceRunId: 'run-1',
      sourceActivityId: 'review-1',
    })
    expect(done).not.toBeNull()
    expect(done?.scope).toBe('expert')
    expect(done?.expertId).toBe(expert.id)
    expect(done?.kind).toBe('done')
    expect(done?.alwaysInject).toBe(false)
    expect(done?.content).toContain('发布记忆功能')
    expect(done?.content).not.toContain('secret-notes')
    expect(done?.provenance.sourceTaskId).toBe('task-done-1')
    expect(done?.provenance.sourceRunId).toBe('run-1')
    expect(done?.provenance.sourceActivityId).toBe('review-1')
    expect(done?.provenance.sourceUri).toBe(
      `workingplane://workspace/${runtime.workspaceId}/task/task-done-1`,
    )
    expect((done?.content.length ?? 0)).toBeLessThanOrEqual(500)

    // 幂等：同一任务再次完成不重复追加
    const duplicate = await appendDoneForTask(task, {
      expertId: expert.id,
      actor: { kind: 'human', name: 'Alice', modelId: null },
    })
    expect(duplicate).toBeNull()
    expect((await readAllMemoryEntries()).filter((entry) => entry.kind === 'done')).toHaveLength(1)

    // 开关关闭不写
    process.env.WORKING_PLANE_AGENT_MEMORY_DONE_ENABLED = 'false'
    const task2 = makeTask('task-done-2', { title: '关闭开关任务', notes: 'x' })
    expect(await appendDoneForTask(task2, { expertId: null })).toBeNull()
    delete process.env.WORKING_PLANE_AGENT_MEMORY_DONE_ENABLED

    // 无专家时落到工作区共享 Done
    const task3 = makeTask('task-done-3', { title: '工作区完成任务', notes: 'y' })
    const wsDone = await appendDoneForTask(task3, { expertId: null })
    expect(wsDone?.scope).toBe('workspace')
    expect(wsDone?.expertId).toBeNull()

    const audit = await listAuditEvents({ action: 'memory.done_appended', limit: 20 })
    expect(audit.events.length).toBeGreaterThanOrEqual(2)
  })
})

describe('memory Agent tools', () => {
  it('exposes read_memory and search_memory with provenance and truncation', async () => {
    const entries: MemoryEntry[] = [
      entryFixture({
        id: 'rule-1',
        kind: 'rule',
        content: '始终遵守安全边界',
        provenance: {
          ...entryFixture().provenance,
          sourceUri: `workingplane://workspace/${runtime.workspaceId}/proposal/p-1`,
        },
      }),
      entryFixture({
        id: 'bg-1',
        kind: 'background',
        content: '部署流程需要先跑测试',
        alwaysInject: false,
      }),
      entryFixture({
        id: 'disabled',
        kind: 'lesson',
        content: '部署流程已停用条目',
        alwaysInject: false,
        enabled: false,
      }),
    ]
    const tools = createAgentTools({
      taskId: 'task-1',
      taskTitle: '测试任务',
      runId: 'run-1',
      signal: new AbortController().signal,
      role: 'coding',
      policy: null,
      memoryEntries: entries,
      onFileWrite: () => {},
    }) as Record<string, { execute?: (input: unknown, ctx: unknown) => Promise<unknown> }>
    expect(tools.read_memory).toBeDefined()
    expect(tools.search_memory).toBeDefined()
    const readOut = String(await tools.read_memory.execute?.({}, {}))
    expect(readOut).toContain('始终遵守安全边界')
    expect(readOut).toContain('部署流程需要先跑测试')
    expect(readOut).not.toContain('部署流程已停用条目')
    expect(readOut).toContain(`workingplane://workspace/${runtime.workspaceId}/proposal/p-1`)
    const searchOut = String(await tools.search_memory.execute?.({ query: '部署流程' }, {}))
    expect(searchOut).toContain('部署流程需要先跑测试')
    expect(searchOut).not.toContain('已停用条目')
    const emptyOut = String(await tools.search_memory.execute?.({ query: '不存在的关键词' }, {}))
    expect(emptyOut).toContain('未在长期记忆中找到')
  })
})
