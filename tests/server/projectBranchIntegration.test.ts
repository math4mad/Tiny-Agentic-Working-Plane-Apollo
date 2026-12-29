import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest'

const testHome = vi.hoisted(() => {
  const base =
    process.env.TMPDIR?.replace(/\/$/, '') ||
    '/private/var/folders/f4/z0n_1n4x4pjc_v9hddtvx14r0000gp/T/opencode'
  return `${base}/wp-project-branch-integration-test-${process.pid}-${Math.random().toString(36).slice(2)}`
})
vi.mock('node:os', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:os')>()
  return { ...actual, homedir: () => testHome }
})

import {
  initWorkspaceData,
  readTasks,
  setDefaultWorkspaceRuntime,
  type WorkspaceRuntime,
} from '../../server/storage'
import { createProject, getWorkspaceOrg } from '../../server/workspaceOrg'
import { createTask } from '../../server/tasks'
import { createProjectBranch } from '../../server/projectBranches'
import {
  approveMergeRequest,
  createMergeRequest,
  mergeProjectBranch,
  rollbackProjectMerge,
} from '../../server/projectBranchMerge'
import { createAutomation, runAutomation, triggerTaskEventAutomations } from '../../server/automations'
import { createDocument } from '../../server/documents'
import { collectSharedRagSources } from '../../server/rag'
import {
  compareBranchProjectConfig,
  mergeBranchProjectConfig,
} from '../../server/projectConfig'
import { getProjectWorkflowSettings, updateProjectWorkflowSettings } from '../../server/workflowSettings'
import { createProposal, getProposal } from '../../server/proposals'
import { normalizeWebhookEvents, isValidWebhookEventPattern } from '../../src/domain/webhook'
import { requiredScopesForTool } from '../../server/remoteMcp'
import { REMOTE_MCP_OPERATIONS } from '../../server/remoteMcpOperations.generated'

let runtime: WorkspaceRuntime
let workspaceId: string
let projectId: string

beforeEach(async () => {
  rmSync(testHome, { recursive: true, force: true })
  mkdirSync(testHome, { recursive: true })
  const home = join(testHome, '.agentworking-plane')
  mkdirSync(home, { recursive: true })
  workspaceId = `ws-branch-int-${Math.random().toString(36).slice(2)}`
  runtime = await initWorkspaceData(join(testHome, 'default-ws'), {
    workspaceId,
    name: 'Branch Integration Test',
  })
  setDefaultWorkspaceRuntime(runtime)
  const user = (id: string, username: string, name: string) => ({
    id,
    username,
    name,
    createdAt: '2026-01-01T00:00:00.000Z',
    role: 'member' as const,
    disabledAt: null,
    passwordSalt: 'x',
    passwordHash: 'x',
  })
  writeFileSync(
    join(home, 'accounts.json'),
    JSON.stringify({ users: [user('u1', 'alice', 'Alice')] }),
  )
  writeFileSync(
    join(home, 'workspaces.json'),
    JSON.stringify({
      workspaces: [
        {
          id: workspaceId,
          name: 'Branch Integration Test',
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
  projectId = (await createProject({ name: 'Main Project' })).id
})

afterAll(() => {
  rmSync(testHome, { recursive: true, force: true })
})

describe('Project Branch stage 4: deep integrations', () => {
  it('scopes automations to their project/branch and stops on read-only branch', async () => {
    const branch = await createProjectBranch({ projectId, name: 'feature-auto' }, 'u1')
    const automation = await createAutomation(
      {
        name: 'Branch automation',
        projectId: branch.id,
        enabled: true,
        trigger: { type: 'task_event', event: 'created', filters: {} },
        role: 'research',
        instructions: 'check branch task',
      },
      'u1',
    )
    const calls: Array<Record<string, unknown>> = []
    const runner = async (input: Record<string, unknown>) => {
      calls.push(input)
      return {
        runId: `run-${calls.length}`,
        lifecycleState: 'completed',
        text: 'ok',
      } as never
    }
    const mainTask = await createTask({ title: 'Main task', projectId }, 'u1')
    // main 任务事件不应触发分支自动化
    const mainEvent = await triggerTaskEventAutomations(
      { type: 'created', task: mainTask, actorKind: 'human' },
      { runner },
    )
    expect(mainEvent.triggered).toEqual([])
    const branchTask = await createTask({ title: 'Branch task', projectId: branch.id }, 'u1')
    const branchEvent = await triggerTaskEventAutomations(
      { type: 'created', task: branchTask, actorKind: 'human' },
      { runner },
    )
    expect(branchEvent.triggered).toEqual([automation.id])
    expect(calls[0]).toMatchObject({ taskId: branchTask.id })

    // 分支合并后只读快照：直接运行自动化应被拒绝
    const mr = await createMergeRequest({ sourceBranchId: branch.id }, 'u1')
    await approveMergeRequest(mr.id, 'u1', null)
    await mergeProjectBranch(mr.id, 'u1')
    await expect(
      runAutomation(automation.id, { projectId: branch.id, runner }),
    ).rejects.toThrow('只读快照')
    // 其他项目任务也不能借分支自动化运行
    await expect(
      runAutomation(automation.id, { taskId: mainTask.id, runner }),
    ).rejects.toThrow('仅作用于所属项目')
  })

  it('hides branch tasks and unmerged branch documents from shared RAG; merged branch docs become retrievable', async () => {
    const mainTask = await createTask({ title: 'Main knowledge', notes: 'main body', projectId })
    const branch = await createProjectBranch({ projectId, name: 'feature-rag' }, 'u1')
    const branchTask = await createTask({
      title: 'Branch secret knowledge',
      notes: 'branch body',
      projectId: branch.id,
    })
    const branchDoc = await createDocument(
      {
        scope: 'project',
        projectId: branch.id,
        title: 'Branch design doc',
        body: 'branch experimental design',
      },
      'u1',
    )
    const before = await collectSharedRagSources()
    expect(before.some((source) => source.id === mainTask.id)).toBe(true)
    expect(before.some((source) => source.id === branchTask.id)).toBe(false)
    expect(before.some((source) => source.id === branchDoc.id)).toBe(false)

    const mr = await createMergeRequest({ sourceBranchId: branch.id }, 'u1')
    await approveMergeRequest(mr.id, 'u1', null)
    await mergeProjectBranch(mr.id, 'u1')
    // merged branch document becomes available; branch task copy stays excluded (main gets merged task)
    const after = await collectSharedRagSources()
    expect(after.some((source) => source.id === branchDoc.id)).toBe(true)
    expect(after.some((source) => source.id === branchTask.id)).toBe(false)
    expect(after.some((source) => source.kind === 'task' && source.title === 'Branch secret knowledge')).toBe(true)
  })

  it('compares branch config with main and merges config safely without overwriting main identity', async () => {
    await updateProjectWorkflowSettings(projectId, { triageEnabled: false })
    const branch = await createProjectBranch({ projectId, name: 'feature-config' }, 'u1')
    await updateProjectWorkflowSettings(branch.id, { triageEnabled: true })
    const diff = await compareBranchProjectConfig(branch.id)
    expect(diff.sourceBranchId).toBe(branch.id)
    expect(diff.targetProjectId).toBe(projectId)
    expect(
      diff.entries.find((entry) => entry.path === 'project.workflow.triageEnabled'),
    ).toMatchObject({ branchValue: true, mainValue: false })

    const actor = {
      userId: 'u1',
      role: 'owner' as const,
      auditActor: { id: 'u1', name: 'Alice', kind: 'human' as const },
    }
    const dry = await mergeBranchProjectConfig(branch.id, {
      dryRun: true,
      conflictPolicy: 'merge',
      actor,
    })
    expect(dry.dryRun).toBe(true)
    expect((await getProjectWorkflowSettings(projectId)).triageEnabled).toBe(false)

    const applied = await mergeBranchProjectConfig(branch.id, {
      dryRun: false,
      conflictPolicy: 'merge',
      actor,
    })
    expect(applied.valid).toBe(true)
    expect(applied.applied).toBe(true)
    expect((await getProjectWorkflowSettings(projectId)).triageEnabled).toBe(true)
    // main 项目身份元信息保持，不被分支名称覆盖
    const main = (await getWorkspaceOrg()).projects.find((p) => p.id === projectId)
    expect(main?.name).toBe('Main Project')
  })

  it('creates a branch from a Proposal and writes merged tasks back to the Proposal', async () => {
    const proposal = await createProposal({
      projectId,
      title: 'Feature Proposal',
      goal: 'Deliver feature',
      status: 'active',
    })
    const inProposal = await createTask({
      title: 'Proposal task',
      projectId,
      proposalId: proposal.id,
    })
    const outsideProposal = await createTask({ title: 'Outside task', projectId })
    const branch = await createProjectBranch(
      { projectId, name: 'feature-from-proposal', proposalId: proposal.id },
      'u1',
    )
    expect(branch.branch?.proposalId).toBe(proposal.id)
    const branchTasks = (await readTasks()).filter((task) => task.projectId === branch.id)
    // 默认只复制该 Proposal 下的任务
    expect(branchTasks).toHaveLength(1)
    expect(branchTasks[0].branchMeta?.originTaskId).toBe(inProposal.id)
    expect(branchTasks.some((task) => task.branchMeta?.originTaskId === outsideProposal.id)).toBe(false)
    const newTask = await createTask({
      title: 'New proposal task from branch',
      projectId: branch.id,
    })
    const mr = await createMergeRequest({ sourceBranchId: branch.id }, 'u1')
    await approveMergeRequest(mr.id, 'u1', null)
    const result = await mergeProjectBranch(mr.id, 'u1')
    expect(result.mergeRecord.proposalId).toBe(proposal.id)
    const mainNew = (await readTasks()).find(
      (task) => task.projectId === projectId && task.title === newTask.title,
    )
    expect(mainNew?.proposalId).toBe(proposal.id)
    expect((await getProposal(proposal.id))?.id).toBe(proposal.id)
    // 分支换回 rollback 时新增任务被移除，Proposal 任务列表同步回退
    await rollbackProjectMerge(mr.id, { reason: 'proposal rollback' }, 'u1')
    expect(
      (await readTasks()).some(
        (task) => task.projectId === projectId && task.title === newTask.title,
      ),
    ).toBe(false)
  })

  it('exposes branch webhook events and MCP operations with correct scopes', () => {
    expect(isValidWebhookEventPattern('project_branch.merged')).toBe(true)
    expect(isValidWebhookEventPattern('project_branch.*')).toBe(true)
    expect(isValidWebhookEventPattern('project_branch.unknown')).toBe(false)
    const events = normalizeWebhookEvents(['project_branch.created', 'project_branch.merged'])
    expect(events).toEqual(['project_branch.created', 'project_branch.merged'])

    const names = new Set(REMOTE_MCP_OPERATIONS.map((op) => op.name))
    for (const name of [
      'CreateProjectBranch',
      'CreateMergeRequest',
      'GetMergeDiff',
      'MergeProjectBranch',
      'RollbackProjectMerge',
      'RestoreProjectSnapshot',
      'RebaseProjectBranch',
      'UpdateMergeSelection',
      'MergeBranchProjectConfig',
    ]) {
      expect(names.has(name)).toBe(true)
    }
    expect(requiredScopesForTool('CreateProjectBranch')).toEqual(['WORKSPACE_WRITE'])
    expect(requiredScopesForTool('CreateMergeRequest')).toEqual(['WORKSPACE_WRITE'])
    expect(requiredScopesForTool('GetMergeDiff')).toEqual(['WORKSPACE_READ'])
    expect(requiredScopesForTool('ListProjectBranches')).toEqual(['WORKSPACE_READ'])
    expect(requiredScopesForTool('MergeProjectBranch')).toEqual(['WORKSPACE_WRITE'])
    expect(requiredScopesForTool('RollbackProjectMerge')).toEqual(['WORKSPACE_WRITE'])
  })
})
