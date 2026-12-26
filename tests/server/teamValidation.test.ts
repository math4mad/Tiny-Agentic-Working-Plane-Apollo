/**
 * Team 配置校验、工作区 Agent 策略（allowlist / 角色模型 / 步数 / 禁用角色 / 工具审批）
 * 与运行统计测试。
 */
import { mkdirSync, rmSync } from 'node:fs'
import type { ServerResponse } from 'node:http'
import { join } from 'node:path'
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const testHome = vi.hoisted(() => {
  const base =
    process.env.TMPDIR?.replace(/\/$/, '') ||
    '/private/var/folders/f4/z0n_1n4x4pjc_v9hddtvx14r0000gp/T/opencode'
  return `${base}/wp-team-test-${process.pid}-${Math.random().toString(36).slice(2)}`
})

vi.mock('node:os', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:os')>()
  return { ...actual, homedir: () => testHome }
})

import { register, type PublicUser } from '../../server/auth'
import {
  resolveDefaultAgent,
  resolveAgentForTask,
  resolveTeamPipelineRoles,
  validateTeamInput,
  validateTeamModelId,
} from '../../server/agent/team'
import {
  effectiveApprovedToolsForRole,
  getWorkspaceAgentPolicy,
  getWorkspaceAgentPolicyState,
  resolveEffectiveAgentConfig,
  updateWorkspaceAgentPolicy,
} from '../../server/agent/policy'
import { isToolApproved } from '../../server/agent/approval'
import { getWorkspaceAgentStats, recordRunInStats } from '../../server/agent/stats'
import type { AgentRunRecord } from '../../server/agent/runs'
import { ROLE_TEMPLATE_VERSION } from '../../server/agent/config'
import {
  enqueue,
  initWorkspaceData,
  setDefaultWorkspaceRuntime,
  writeTextAtomic,
  type WorkspaceRuntime,
} from '../../server/storage'
import { initWorkspaceRegistry, joinDefaultWorkspace } from '../../server/workspaces'
import { makeTask } from '../../src/domain/task'

function fakeResponse(): ServerResponse {
  return { setHeader() {} } as unknown as ServerResponse
}

async function registerUser(username: string): Promise<PublicUser> {
  return register({ username, password: 'secret1' }, fakeResponse())
}

function runFixture(patch: Partial<AgentRunRecord> = {}): AgentRunRecord {
  return {
    runId: 'run-1',
    taskId: 'task-1',
    projectId: null,
    workspaceId: 'ws-default',
    role: 'coding',
    actorName: 'coding-agent',
    model: 'opencode-go/deepseek-v4.1-flash',
    status: 'completed',
    lifecycleState: 'completed',
    transitions: [],
    startedAt: '2026-12-26T10:00:00.000Z',
    endedAt: '2026-12-26T10:00:10.000Z',
    durationMs: 10_000,
    inputTokens: 100,
    outputTokens: 50,
    totalTokens: 150,
    traceId: null,
    spanId: null,
    resourceId: 'workspace:ws-default',
    threadId: 'ws-default/task-1/coding',
    changedFiles: [],
    error: null,
    failureCategory: null,
    errorSummary: null,
    memoId: null,
    submissionId: null,
    reviewId: null,
    previousRunId: null,
    orphanedAt: null,
    ...patch,
  }
}

let runtime: WorkspaceRuntime
let alice: PublicUser
let bob: PublicUser

beforeEach(async () => {
  rmSync(testHome, { recursive: true, force: true })
  mkdirSync(testHome, { recursive: true })
  runtime = await initWorkspaceData(join(testHome, 'default-ws'), {
    workspaceId: 'ws-default',
    name: 'Default',
  })
  setDefaultWorkspaceRuntime(runtime)
  await initWorkspaceRegistry()
  alice = await registerUser('alice')
  bob = await registerUser('bob')
  await joinDefaultWorkspace(alice.id)
  await joinDefaultWorkspace(bob.id)
  delete process.env.WORKING_PLANE_AGENT_APPROVED_TOOLS
  delete process.env.WORKING_PLANE_AGENT_MODEL
})

afterEach(() => {
  delete process.env.WORKING_PLANE_AGENT_APPROVED_TOOLS
  delete process.env.WORKING_PLANE_AGENT_MODEL
})

afterAll(() => {
  rmSync(testHome, { recursive: true, force: true })
})

describe('team validation', () => {
  it('normalizes bare model ids and rejects unknown providers', () => {
    expect(validateTeamModelId('deepseek-v4.1-flash')).toBe(
      'opencode-go/deepseek-v4.1-flash',
    )
    expect(validateTeamModelId('opencode-go/other')).toBe('opencode-go/other')
    expect(validateTeamModelId('  ')).toBeNull()
    expect(() => validateTeamModelId('unknown-provider/model')).toThrow(/未配置/)
    expect(() => validateTeamModelId(`${'x'.repeat(81)}`)).toThrow(/80/)
  })

  it('rejects agent assignees that collide with human usernames or names', () => {
    const humans = [{ username: 'alice', name: 'Alice Wang' }]
    expect(() =>
      validateTeamInput(
        [{ role: 'plan', assignee: 'ALICE', kind: 'agent', modelId: null }],
        humans,
      ),
    ).toThrow(/重名/)
    expect(() =>
      validateTeamInput(
        [{ role: 'plan', assignee: 'alice wang', kind: 'agent', modelId: null }],
        humans,
      ),
    ).toThrow(/重名/)
    // human 条目不受重名校验影响
    expect(() =>
      validateTeamInput(
        [{ role: 'plan', assignee: 'alice', kind: 'human', modelId: null }],
        humans,
      ),
    ).not.toThrow()
    expect(() =>
      validateTeamInput(
        [{ role: 'plan', assignee: 'plan-bot', kind: 'agent', modelId: 'opencode-go/other' }],
        humans,
      ),
    ).not.toThrow()
    expect(() =>
      validateTeamInput(
        [{ role: 'plan', assignee: 'plan-bot', kind: 'agent', modelId: 'badprovider/model' }],
        humans,
      ),
    ).toThrow(/未配置/)
  })

  it('orders pipeline roles and applies agent overrides only for agent entries', () => {
    const task = makeTask('task-1', {
      title: 'Test',
      team: [
        { role: 'reviewer', assignee: 'review-bot', kind: 'agent', modelId: 'opencode-go/custom' },
        { role: 'coding', assignee: 'alice', kind: 'human' },
        { role: 'plan', assignee: 'plan-bot', kind: 'agent' },
      ],
    })
    expect(resolveTeamPipelineRoles(task)).toEqual(['plan', 'coding', 'reviewer'])

    const coding = resolveAgentForTask(task, 'coding')
    expect(coding.actorName).toBe('coding-agent')
    expect(coding.model).toBe('opencode-go/deepseek-v4.1-flash')
    expect(coding.hasTaskModelOverride).toBe(false)

    const reviewer = resolveAgentForTask(task, 'reviewer')
    expect(reviewer.actorName).toBe('review-bot')
    expect(reviewer.model).toBe('opencode-go/custom')
    expect(reviewer.hasTaskModelOverride).toBe(true)
  })
})

describe('workspace agent policy', () => {
  it('restricts policy updates to workspace owner / admin and validates fields', async () => {
    expect(await getWorkspaceAgentPolicy()).toBeNull()
    expect((await getWorkspaceAgentPolicyState()).exists).toBe(false)

    await expect(
      updateWorkspaceAgentPolicy(bob, { allowedModels: ['opencode-go/other'] }),
    ).rejects.toThrow(/所有者或管理员/)

    const saved = await updateWorkspaceAgentPolicy(alice, {
      allowedModels: ['opencode-go/deepseek-v4.1-flash', 'deepseek-v4.1-flash', 'opencode-go/other'],
      defaultModel: 'deepseek-v4.1-flash',
      roleModels: [{ role: 'coding', model: 'opencode-go/other' }],
      roleMaxSteps: [{ role: 'coding', maxSteps: 5 }],
      disabledRoles: ['plan'],
      approvedTools: ['write_file'],
      perRoleApprovedTools: [{ role: 'coding', tools: ['run_command'] }],
    })
    expect(saved.allowedModels).toEqual([
      'opencode-go/deepseek-v4.1-flash',
      'opencode-go/other',
    ])
    expect(saved.defaultModel).toBe('opencode-go/deepseek-v4.1-flash')
    expect(saved.roleModels).toEqual({ coding: 'opencode-go/other' })
    expect(saved.roleMaxSteps).toEqual({ coding: 5 })
    expect(saved.disabledRoles).toEqual(['plan'])
    expect(saved.approval).toEqual({
      approvedTools: ['write_file'],
      perRole: { coding: ['run_command'] },
    })
    expect((await getWorkspaceAgentPolicyState()).exists).toBe(true)

    // 部分更新保持其他字段不变；null 清空 defaultModel
    const partial = await updateWorkspaceAgentPolicy(alice, { defaultModel: null })
    expect(partial.defaultModel).toBeNull()
    expect(partial.roleModels).toEqual({ coding: 'opencode-go/other' })
    expect(partial.disabledRoles).toEqual(['plan'])

    await expect(
      updateWorkspaceAgentPolicy(alice, { roleModels: [{ role: 'unknown', model: 'opencode-go/other' }] }),
    ).rejects.toThrow(/未知 Agent 角色/)
    await expect(
      updateWorkspaceAgentPolicy(alice, { roleMaxSteps: [{ role: 'coding', maxSteps: 99 }] }),
    ).rejects.toThrow(/步数上限/)
    await expect(
      updateWorkspaceAgentPolicy(alice, { approvedTools: ['rm_rf'] }),
    ).rejects.toThrow(/未知的高风险工具/)
    await expect(
      updateWorkspaceAgentPolicy(alice, { defaultModel: 'opencode-go/not-allowed' }),
    ).rejects.toThrow(/allowlist/)
    await expect(
      updateWorkspaceAgentPolicy(alice, { roleModels: [{ role: 'test', model: 'opencode-go/not-allowed' }] }),
    ).rejects.toThrow(/allowlist/)
  })

  it('treats a corrupt policy file as an empty fail-closed policy', async () => {
    await writeTextAtomic(join(runtime.dataDir, 'agent-policy.json'), '{not json')
    const state = await getWorkspaceAgentPolicyState()
    expect(state.exists).toBe(true)
    expect(state.policy.allowedModels).toEqual([])
    expect(state.policy.approval.approvedTools).toEqual([])
  })

  it('merges workspace policy and task overrides into the effective config', async () => {
    const base = resolveDefaultAgent('coding')
    const noPolicy = resolveEffectiveAgentConfig(base, null)
    expect(noPolicy.modelSource).toBe('instance_default')
    expect(noPolicy.policySnapshot.workspacePolicyActive).toBe(false)
    expect(noPolicy.policySnapshot.roleTemplateVersion).toBe(ROLE_TEMPLATE_VERSION)

    const policy = await updateWorkspaceAgentPolicy(alice, {
      allowedModels: ['opencode-go/deepseek-v4.1-flash', 'opencode-go/other'],
      roleModels: [{ role: 'coding', model: 'opencode-go/other' }],
      roleMaxSteps: [{ role: 'coding', maxSteps: 3 }],
      disabledRoles: ['plan'],
    })

    const effective = resolveEffectiveAgentConfig(base, policy)
    expect(effective.modelSource).toBe('workspace_policy')
    expect(effective.definition.model).toBe('opencode-go/other')
    expect(effective.definition.maxSteps).toBe(3)
    expect(effective.policySnapshot.workspacePolicyActive).toBe(true)
    expect(effective.policySnapshot.allowedModels).toEqual([
      'opencode-go/deepseek-v4.1-flash',
      'opencode-go/other',
    ])

    // 被禁用的角色直接拒绝
    expect(() =>
      resolveEffectiveAgentConfig(resolveDefaultAgent('plan'), policy),
    ).toThrow(/已禁用/)

    // Task.team 模型覆盖必须在 allowlist 中
    expect(() =>
      resolveEffectiveAgentConfig(
        { ...base, model: 'opencode-go/not-allowed', hasTaskModelOverride: true },
        policy,
      ),
    ).toThrow(/allowlist/)
    const override = resolveEffectiveAgentConfig(
      { ...base, model: 'opencode-go/deepseek-v4.1-flash', hasTaskModelOverride: true },
      policy,
    )
    expect(override.modelSource).toBe('task_team')
    expect(override.definition.model).toBe('opencode-go/deepseek-v4.1-flash')

    // allowlist 未覆盖实例默认模型且工作区未设置 defaultModel 时报错提示
    const strict = await updateWorkspaceAgentPolicy(alice, {
      allowedModels: ['opencode-go/other'],
      defaultModel: null,
      roleModels: [],
      disabledRoles: [],
    })
    expect(() =>
      resolveEffectiveAgentConfig(resolveDefaultAgent('test'), strict),
    ).toThrow(/allowlist/)
  })

  it('intersects instance approval limit with workspace global / per-role approvals', async () => {
    const policy = await updateWorkspaceAgentPolicy(alice, {
      approvedTools: ['write_file'],
      perRoleApprovedTools: [{ role: 'coding', tools: ['run_command'] }],
    })

    // 实例未放行任何工具：全部拒绝
    expect(effectiveApprovedToolsForRole(policy, 'coding')).toEqual([])

    process.env.WORKING_PLANE_AGENT_APPROVED_TOOLS = 'write_file,run_command'
    expect(effectiveApprovedToolsForRole(policy, 'coding')).toEqual(['run_command', 'write_file'])
    expect(effectiveApprovedToolsForRole(policy, 'plan')).toEqual(['write_file'])
    // 无策略文件时仅受实例上限控制
    expect(effectiveApprovedToolsForRole(null, 'coding')).toEqual(['run_command', 'write_file'])
    expect(isToolApproved('dispatch_cli_agent', { role: 'coding', policy })).toBe(false)
    expect(isToolApproved('read_file', { role: 'coding', policy })).toBe(true)

    // 工作区策略为空时，即使实例放行也不批准高风险工具
    const emptyPolicy = await updateWorkspaceAgentPolicy(alice, {
      approvedTools: [],
      perRoleApprovedTools: [],
    })
    expect(effectiveApprovedToolsForRole(emptyPolicy, 'coding')).toEqual([])
  })
})

describe('agent run stats', () => {
  it('records completed / failed / cancelled runs incrementally and filters by days', async () => {
    const today = new Date().toISOString()
    const old = new Date(Date.now() - 60 * 24 * 60 * 60 * 1000).toISOString()
    const runs: AgentRunRecord[] = [
      runFixture({ runId: 'run-1', startedAt: today, endedAt: today, status: 'completed' }),
      runFixture({
        runId: 'run-2',
        startedAt: today,
        endedAt: today,
        status: 'failed',
        role: 'test',
        model: 'opencode-go/other',
        durationMs: 5000,
        inputTokens: 10,
        outputTokens: 5,
        totalTokens: 15,
      }),
      runFixture({
        runId: 'run-3',
        startedAt: old,
        endedAt: old,
        status: 'cancelled',
        role: 'plan',
        durationMs: 1000,
        inputTokens: 1,
        outputTokens: 1,
        totalTokens: 2,
      }),
    ]
    for (const run of runs) {
      await enqueue(() => recordRunInStats(run))
    }

    const stats = await getWorkspaceAgentStats({ days: 30 })
    expect(stats.totals.runs).toBe(3)
    expect(stats.totals.completed).toBe(1)
    expect(stats.totals.failed).toBe(1)
    expect(stats.totals.cancelled).toBe(1)
    expect(stats.totals.durationMs).toBe(16_000)
    expect(stats.totals.inputTokens).toBe(111)
    expect(stats.totals.outputTokens).toBe(56)
    expect(stats.periodDays).toBe(30)
    expect(stats.byRole.map((entry) => entry.key)).toEqual(['coding', 'plan', 'test'])
    expect(stats.byModel.find((entry) => entry.key === 'opencode-go/other')?.stats.runs).toBe(1)
    // byDay 只保留最近 30 天
    expect(stats.byDay.some((entry) => entry.key === old.slice(0, 10))).toBe(false)
    expect(stats.byDay.some((entry) => entry.key === today.slice(0, 10))).toBe(true)

    const allTime = await getWorkspaceAgentStats({})
    expect(allTime.byDay.some((entry) => entry.key === old.slice(0, 10))).toBe(true)
    expect(allTime.periodDays).toBeNull()

    // 超过 200 条运行记录不影响累计统计（这里直接验证文件持久化）
    const raw = await getWorkspaceAgentStats({ days: 1 })
    expect(raw.byDay.some((entry) => entry.key === old.slice(0, 10))).toBe(false)
  })
})
