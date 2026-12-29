import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { graphql } from 'graphql'
import { makeExecutableSchema } from '@graphql-tools/schema'

const testHome = vi.hoisted(() => {
  const base =
    process.env.TMPDIR?.replace(/\/$/, '') ||
    '/private/var/folders/f4/z0n_1n4x4pjc_v9hddtvx14r0000gp/T/opencode'
  return `${base}/wp-project-branch-merge-test-${process.pid}-${Math.random().toString(36).slice(2)}`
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
import { createTask, getTask, updateTask } from '../../server/tasks'
import { createMemo, listActivity } from '../../server/activity'
import { createProjectBranch } from '../../server/projectBranches'
import {
  approveMergeRequest,
  createMergeRequest,
  listMergeRecords,
  listMergeRequests,
  listRollbackRecords,
  mergeProjectBranch,
  refreshMergeRequest,
  rejectMergeRequest,
  reopenProjectBranch,
  resolveMergeConflict,
  rollbackProjectMerge,
} from '../../server/projectBranchMerge'
import { setProjectMember } from '../../server/projectMembers'
import { createCustomField, createTaskType, listCustomFields, listTaskTypes } from '../../server/customFields'
import { typeDefs } from '../../server/graphql/schema'
import { resolvers } from '../../server/graphql/resolvers'
import type { GraphQLContext } from '../../server/context'

const schema = makeExecutableSchema({ typeDefs, resolvers })

let runtime: WorkspaceRuntime
let workspaceId: string
let projectId: string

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

function agentContext(): GraphQLContext {
  const agent = {
    id: 'agent-1',
    name: 'Branch Agent',
    modelId: null,
    description: '',
    scopes: [
      'TASKS_READ',
      'TASKS_WRITE',
      'ACTIVITY_READ',
      'ACTIVITY_WRITE',
      'WORKSPACE_READ',
      'WORKSPACE_WRITE',
    ] as never[],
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

beforeEach(async () => {
  rmSync(testHome, { recursive: true, force: true })
  mkdirSync(testHome, { recursive: true })
  const home = join(testHome, '.agentworking-plane')
  mkdirSync(home, { recursive: true })
  workspaceId = `ws-branch-merge-${Math.random().toString(36).slice(2)}`
  runtime = await initWorkspaceData(join(testHome, 'default-ws'), {
    workspaceId,
    name: 'Branch Merge Test',
  })
  setDefaultWorkspaceRuntime(runtime)
  const user = (id: string, username: string, name: string) => ({
    ...makeUser(id, username, name),
    passwordSalt: 'x',
    passwordHash: 'x',
  })
  writeFileSync(
    join(home, 'accounts.json'),
    JSON.stringify({ users: [user('u1', 'alice', 'Alice'), user('u2', 'bob', 'Bob')] }),
  )
  writeFileSync(
    join(home, 'workspaces.json'),
    JSON.stringify({
      workspaces: [
        {
          id: workspaceId,
          name: 'Branch Merge Test',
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
  projectId = (await createProject({ name: 'Main Project' })).id
})

afterAll(() => {
  rmSync(testHome, { recursive: true, force: true })
})

describe('Project Branch merge & rollback', () => {
  it('merges added and modified branch tasks into main with provenance and evidence preserved', async () => {
    const mainTask = await createTask({
      title: 'Original title',
      notes: 'main note',
      projectId,
      priority: 'medium',
      tags: ['base'],
    })
    const mainMemo = await createMemo({
      taskId: mainTask.id,
      title: 'main memo',
      body: 'main evidence',
      actor: { kind: 'human', name: 'Alice', modelId: null },
    })
    const branch = await createProjectBranch({ projectId, name: 'feature-merge' }, 'u1')
    const branchTasks = (await readTasks()).filter((task) => task.projectId === branch.id)
    const branchCopy = branchTasks.find(
      (task) => task.branchMeta?.originTaskId === mainTask.id,
    )
    expect(branchCopy).toBeDefined()

    // 分支新增任务 + 修改派生任务字段
    const newBranchTask = await createTask({
      title: 'New from branch',
      notes: 'branch new',
      projectId: branch.id,
      priority: 'high',
      tags: ['feature'],
      assigneeId: 'u2',
    })
    const branchMemo = await createMemo({
      taskId: branchCopy!.id,
      title: 'branch memo',
      body: 'branch evidence',
      actor: { kind: 'human', name: 'Alice', modelId: null },
    })
    await updateTask(
      branchCopy!.id,
      {
        title: 'Branch title',
        notes: 'branch note',
        status: 'review',
        priority: 'high',
        tags: ['feature', 'review'],
      },
      { actor: { id: 'u1', kind: 'human', name: 'Alice' } },
    )

    const mr = await createMergeRequest({ sourceBranchId: branch.id, description: 'merge it' }, 'u1')
    expect(mr.status).toBe('open')
    expect(mr.diff.addedTasks.map((item) => item.taskId)).toEqual([newBranchTask.id])
    expect(mr.diff.modifiedTasks).toHaveLength(1)
    const modified = mr.diff.modifiedTasks[0]
    expect(modified.originTaskId).toBe(mainTask.id)
    expect(modified.fields.map((field) => field.field).sort()).toEqual(
      ['notes', 'priority', 'status', 'tags', 'title'].sort(),
    )
    expect(mr.diff.conflicts).toHaveLength(0)
    expect((await getWorkspaceOrg()).projects.find((p) => p.id === branch.id)?.branch?.status).toBe(
      'merge_requested',
    )

    const approved = await approveMergeRequest(mr.id, 'u1', 'LGTM')
    expect(approved.status).toBe('approved')
    expect(approved.approvals).toHaveLength(1)

    const result = await mergeProjectBranch(mr.id, 'u1', { expectedVersion: approved.version })
    expect(result.mergeRequest.status).toBe('merged')
    expect(result.mergeRecord.appliedChanges.tasksCreated).toHaveLength(1)
    expect(result.mergeRecord.appliedChanges.tasksUpdated).toHaveLength(1)
    expect(result.revision.source).toBe('merge')
    expect(result.revision.parentRevisionId).toBeTruthy()

    const tasks = await readTasks()
    const mainAfter = await getTask(mainTask.id)
    expect(mainAfter).toMatchObject({
      title: 'Branch title',
      notes: 'branch note',
      status: 'review',
      priority: 'high',
      tags: ['feature', 'review'],
    })
    expect(mainAfter?.branchMeta).toMatchObject({
      mergedFromBranchId: branch.id,
      mergedFromTaskId: branchCopy!.id,
      mergedRevisionId: result.revision.id,
      rolledBackBy: null,
    })
    // 原 main 任务的证据仍在，未被分支证据覆盖。
    const mainActivity = await listActivity(mainTask.id)
    expect(mainActivity.memos.map((memo) => memo.id)).toContain(mainMemo.id)
    expect(mainActivity.memos.map((memo) => memo.id)).not.toContain(branchMemo.id)
    const branchActivity = await listActivity(branchCopy!.id)
    expect(branchActivity.memos.map((memo) => memo.id)).toContain(branchMemo.id)

    const createdMain = tasks.find(
      (task) => task.projectId === projectId && task.title === 'New from branch',
    )
    expect(createdMain).toBeDefined()
    expect(createdMain?.branchMeta).toMatchObject({
      mergedFromBranchId: branch.id,
      mergedFromTaskId: newBranchTask.id,
      mergedRevisionId: result.revision.id,
    })
    expect((await getTask(newBranchTask.id))?.branchMeta?.mergedIntoTaskId).toBe(createdMain?.id)
    expect((await getTask(branchCopy!.id))?.branchMeta?.mergedIntoTaskId).toBe(mainTask.id)
    const org = await getWorkspaceOrg()
    expect(org.projects.find((p) => p.id === branch.id)?.branch).toMatchObject({
      status: 'merged',
      mergedRevisionId: result.revision.id,
      lastMergeId: mr.id,
    })
    expect((await listMergeRecords(projectId)).map((record) => record.id)).toContain(mr.id)
    expect((await listMergeRequests(projectId)).find((item) => item.id === mr.id)?.status).toBe(
      'merged',
    )
  })

  it('detects conflicts, supports resolution (main / branch / manual) and gates merge on approval', async () => {
    const mainTask = await createTask({
      title: 'Shared task',
      notes: 'base note',
      projectId,
      priority: 'medium',
    })
    const branch = await createProjectBranch({ projectId, name: 'feature-conflict' }, 'u1')
    const branchCopy = (await readTasks()).find(
      (task) => task.projectId === branch.id && task.branchMeta?.originTaskId === mainTask.id,
    )!
    // main 与分支同时改 title（冲突）；分支单独改 priority（clean）；notes 走 manual。
    await updateTask(mainTask.id, { title: 'Main title', notes: 'main note' }, { actor: { id: 'u1', kind: 'human', name: 'Alice' } })
    await updateTask(branchCopy.id, { title: 'Branch title', notes: 'branch note', priority: 'high' }, { actor: { id: 'u1', kind: 'human', name: 'Alice' } })

    const mr = await createMergeRequest({ sourceBranchId: branch.id }, 'u1')
    const conflictFields = mr.diff.conflicts.map((item) => item.field).sort()
    expect(conflictFields).toEqual(['notes', 'title'])
    expect(mr.diff.conflicts.every((item) => item.resolved === false)).toBe(true)

    // 未解决冲突不能批准 / 合并。
    await expect(approveMergeRequest(mr.id, 'u1', null)).rejects.toThrow('未解决冲突')
    await expect(mergeProjectBranch(mr.id, 'u1')).rejects.toThrow('尚未批准')

    // 解决：title=main，notes=manual。
    let updated = await resolveMergeConflict(
      { mergeRequestId: mr.id, taskId: branchCopy.id, field: 'title', choice: 'main' },
      'u1',
    )
    updated = await resolveMergeConflict(
      {
        mergeRequestId: mr.id,
        taskId: branchCopy.id,
        field: 'notes',
        choice: 'manual',
        value: 'merged note',
      },
      'u1',
    )
    expect(
      updated.diff.conflicts.find((item) => item.field === 'title'),
    ).toMatchObject({ resolved: true, resolution: 'main' })
    expect(
      updated.diff.conflicts.find((item) => item.field === 'notes'),
    ).toMatchObject({ resolved: true, resolution: 'manual', resolutionValue: 'merged note' })

    const approved = await approveMergeRequest(mr.id, 'u1', 'ok')
    const result = await mergeProjectBranch(mr.id, 'u1', { expectedVersion: approved.version })
    expect(result.mergeRecord.appliedChanges.tasksUpdated).toHaveLength(1)
    const after = await getTask(mainTask.id)
    expect(after).toMatchObject({
      title: 'Main title', // resolution main 保留 main
      notes: 'merged note', // resolution manual
      priority: 'high', // branch clean change
    })
    expect((await listMergeRequests(projectId))[0].status).toBe('merged')
  })

  it('rejects stale MR when main or branch changes and supports refresh', async () => {
    const t = await createTask({ title: 'Base', projectId })
    const branch = await createProjectBranch({ projectId, name: 'feature-stale' }, 'u1')
    const copy = (await readTasks()).find(
      (task) => task.projectId === branch.id && task.branchMeta?.originTaskId === t.id,
    )!
    await updateTask(copy.id, { title: 'Branch v1' }, { actor: { id: 'u1', kind: 'human', name: 'Alice' } })
    const mr = await createMergeRequest({ sourceBranchId: branch.id }, 'u1')

    // main 前进：批准检查 stale。
    await updateTask(t.id, { priority: 'high' }, { actor: { id: 'u1', kind: 'human', name: 'Alice' } })
    await expect(approveMergeRequest(mr.id, 'u1', null)).rejects.toThrow('main 已更新')
    const refreshed = await refreshMergeRequest(mr.id, { expectedVersion: mr.version })
    expect(refreshed.version).toBe(mr.version + 1)
    expect(refreshed.targetStateHash).not.toBe(mr.targetStateHash)
    expect(refreshed.diff.modifiedTasks[0].fields.map((f) => f.field)).toEqual(['title'])

    // 分支前进：刷新后再创建 MR 前若分支修改，批准/合并需刷新。
    await updateTask(copy.id, { title: 'Branch v2' }, { actor: { id: 'u1', kind: 'human', name: 'Alice' } })
    await expect(approveMergeRequest(refreshed.id, 'u1', null)).rejects.toThrow('分支已更新')
    const refreshed2 = await refreshMergeRequest(refreshed.id, {
      expectedVersion: refreshed.version,
    })
    expect(refreshed2.diff.modifiedTasks[0].fields[0].branchValue).toBe('Branch v2')
    const approved = await approveMergeRequest(refreshed2.id, 'u1', null)
    const merged = await mergeProjectBranch(refreshed2.id, 'u1', {
      expectedVersion: approved.version,
    })
    expect(merged.mergeRequest.status).toBe('merged')
    expect((await getTask(t.id))).toMatchObject({ title: 'Branch v2', priority: 'high' })
  })

  it('rolls back a merged branch (revert_merge), supports force on post-merge edits and reopen/re-merge', async () => {
    const t = await createTask({
      title: 'Before title',
      notes: 'before notes',
      projectId,
      priority: 'medium',
      tags: ['before'],
    })
    const branch = await createProjectBranch({ projectId, name: 'feature-rollback' }, 'u1')
    const copy = (await readTasks()).find(
      (task) => task.projectId === branch.id && task.branchMeta?.originTaskId === t.id,
    )!
    const added = await createTask({ title: 'Branch added', projectId: branch.id })
    await updateTask(
      copy.id,
      { title: 'After title', notes: 'after notes', status: 'in_progress', priority: 'high', tags: ['after'] },
      { actor: { id: 'u1', kind: 'human', name: 'Alice' } },
    )
    const mr = await createMergeRequest({ sourceBranchId: branch.id }, 'u1')
    await approveMergeRequest(mr.id, 'u1', null)
    await mergeProjectBranch(mr.id, 'u1')
    expect((await getTask(t.id))?.title).toBe('After title')
    const addedMain = (await readTasks()).find(
      (task) => task.projectId === projectId && task.title === 'Branch added',
    )!

    // 合并后 main 又被编辑：无 force 回滚应报冲突。
    await updateTask(t.id, { title: 'Edited after merge' }, { actor: { id: 'u1', kind: 'human', name: 'Alice' } })
    await expect(rollbackProjectMerge(mr.id, { reason: 'oops' }, 'u1')).rejects.toThrow(
      '回滚存在冲突',
    )

    const rolled = await rollbackProjectMerge(mr.id, { reason: 'oops', force: true }, 'u1')
    expect(rolled.rollbackRecord).toMatchObject({
      targetMergeId: mr.id,
      mode: 'revert_merge',
      forced: true,
      reason: 'oops',
    })
    expect(rolled.rollbackRecord.conflicts.length).toBeGreaterThan(0)
    expect(rolled.revision.source).toBe('rollback')
    // 新增任务被移除，字段恢复为合并前值。
    const tasksAfter = await readTasks()
    expect(tasksAfter.some((task) => task.id === addedMain.id)).toBe(false)
    expect(await getTask(t.id)).toMatchObject({
      title: 'Before title',
      notes: 'before notes',
      status: 'open',
      priority: 'medium',
      tags: ['before'],
    })
    expect((await getTask(t.id))?.branchMeta?.rolledBackBy).toBe(rolled.rollbackRecord.id)
    expect((await getTask(copy.id))?.branchMeta?.rolledBackBy).toBe(rolled.rollbackRecord.id)
    expect((await getTask(added.id))?.branchMeta?.rolledBackBy).toBe(rolled.rollbackRecord.id)
    const org = await getWorkspaceOrg()
    expect(org.projects.find((p) => p.id === branch.id)?.branch).toMatchObject({
      status: 'reverted',
      lastRollbackId: rolled.rollbackRecord.id,
      revertedAt: expect.any(String),
    })
    expect((await listRollbackRecords(projectId)).map((r) => r.id)).toContain(
      rolled.rollbackRecord.id,
    )
    // 不可重复回滚。
    await expect(rollbackProjectMerge(mr.id, { force: true }, 'u1')).rejects.toThrow(
      '已经回滚过',
    )

    // reopen 后可再次创建 MR、审批并合并（恢复后的 main 重新应用分支变更）。
    const reopened = await reopenProjectBranch(branch.id)
    expect(reopened.branch).toMatchObject({
      status: 'active',
      reopenedCount: 1,
      previousMergeId: mr.id,
    })
    const mr2 = await createMergeRequest({ sourceBranchId: branch.id }, 'u1')
    expect(mr2.diff.addedTasks.map((item) => item.taskId)).toContain(added.id)
    expect(mr2.diff.modifiedTasks[0].fields.map((f) => f.field)).toContain('title')
    await approveMergeRequest(mr2.id, 'u1', null)
    const merged2 = await mergeProjectBranch(mr2.id, 'u1')
    expect(merged2.mergeRequest.status).toBe('merged')
    expect((await getTask(t.id))?.title).toBe('After title')
    const tasksFinal = await readTasks()
    expect(
      tasksFinal.some(
        (task) =>
          task.projectId === projectId &&
          task.title === 'Branch added' &&
          task.branchMeta?.mergedFromBranchId === branch.id,
      ),
    ).toBe(true)
  })

  it('maps branch custom field values back to main field ids on merge and restores on rollback', async () => {
    const mainType = await createTaskType({ projectId, name: 'Feature', isDefault: true })
    const mainField = await createCustomField({
      projectId,
      name: 'Risk',
      type: 'select',
      options: ['low', 'high'],
      appliesToTypeIds: [mainType.id],
    })
    const mainTask = await createTask({
      title: 'Risk task',
      projectId,
      typeId: mainType.id,
      customFields: { [mainField.id]: 'low' },
    })
    const branch = await createProjectBranch({ projectId, name: 'feature-fields' }, 'u1')
    const branchType = (await listTaskTypes(branch.id))[0]
    const branchField = (await listCustomFields(branch.id))[0]
    expect(branchType.id).not.toBe(mainType.id)
    expect(branchField.id).not.toBe(mainField.id)
    const copy = (await readTasks()).find(
      (task) => task.projectId === branch.id && task.branchMeta?.originTaskId === mainTask.id,
    )!
    expect(copy.customFields).toEqual({ [branchField.id]: 'low' })
    await updateTask(
      copy.id,
      { customFields: { [branchField.id]: 'high' } },
      { actor: { id: 'u1', kind: 'human', name: 'Alice' } },
    )
    const mr = await createMergeRequest({ sourceBranchId: branch.id }, 'u1')
    expect(mr.diff.modifiedTasks[0].fields.map((field) => field.field)).toEqual(['customFields'])
    expect(mr.diff.conflicts).toHaveLength(0)
    const approved = await approveMergeRequest(mr.id, 'u1', null)
    await mergeProjectBranch(mr.id, 'u1', { expectedVersion: approved.version })
    expect((await getTask(mainTask.id))?.customFields).toEqual({ [mainField.id]: 'high' })
    const rolled = await rollbackProjectMerge(mr.id, { reason: 'restore' }, 'u1')
    expect(rolled.rollbackRecord.forced).toBe(false)
    expect((await getTask(mainTask.id))?.customFields).toEqual({ [mainField.id]: 'low' })
  })

  it('rejects a merge request and returns branch to active', async () => {
    const branch = await createProjectBranch({ projectId, name: 'feature-reject' }, 'u1')
    const mr = await createMergeRequest({ sourceBranchId: branch.id }, 'u1')
    const rejected = await rejectMergeRequest(mr.id, 'u1', 'not now')
    expect(rejected).toMatchObject({ status: 'rejected', rejectReason: 'not now' })
    expect((await getWorkspaceOrg()).projects.find((p) => p.id === branch.id)?.branch?.status).toBe(
      'active',
    )
    // 分支重新可创建 MR。
    const mr2 = await createMergeRequest({ sourceBranchId: branch.id }, 'u1')
    expect(mr2.status).toBe('open')
  })

  it('enforces Human admin gates via GraphQL (contributor / Agent cannot approve or merge)', async () => {
    const branch = await createProjectBranch({ projectId, name: 'feature-gate' }, 'u1')
    await createTask({ title: 'branch task', projectId: branch.id })
    const mr = await createMergeRequest({ sourceBranchId: branch.id }, 'u1')

    const approveMutation = `mutation ($id: ID!) {
      approveMergeRequest(id: $id) { id status version }
    }`
    const agentDenied = await runGql(approveMutation, agentContext(), { id: mr.id })
    expect(agentDenied.errors?.[0]?.extensions?.code).toBe('FORBIDDEN')

    await setProjectMember({ projectId, userId: 'u2', role: 'contributor' }, 'u1')
    const bobDenied = await runGql(approveMutation, fakeContext('u2'), { id: mr.id })
    expect(bobDenied.errors?.[0]?.extensions?.code).toBe('FORBIDDEN')

    const aliceApproved = await runGql(
      `mutation ($id: ID!) {
        approveMergeRequest(id: $id, comment: "ok") { id status approvals { actorId comment } version }
      }`,
      fakeContext('u1'),
      { id: mr.id },
    )
    expect(aliceApproved.errors).toBeUndefined()
    expect(aliceApproved.data?.approveMergeRequest.status).toBe('approved')

    const agentMergeDenied = await runGql(
      `mutation ($id: ID!) { mergeProjectBranch(id: $id) { mergeRequest { id } } }`,
      agentContext(),
      { id: mr.id },
    )
    expect(agentMergeDenied.errors?.[0]?.extensions?.code).toBe('FORBIDDEN')

    const merged = await runGql(
      `mutation ($id: ID!, $expectedVersion: Int) {
        mergeProjectBranch(id: $id, expectedVersion: $expectedVersion) {
          mergeRequest { id status mergedBy }
          mergeRecord { id mergedRevisionId appliedChanges }
          revision { id source parentRevisionId hash }
        }
      }`,
      fakeContext('u1'),
      { id: mr.id, expectedVersion: aliceApproved.data?.approveMergeRequest.version },
    )
    expect(merged.errors).toBeUndefined()
    expect(merged.data?.mergeProjectBranch.mergeRequest.status).toBe('merged')
    expect(merged.data?.mergeProjectBranch.mergeRecord.mergedRevisionId).toBe(
      merged.data?.mergeProjectBranch.revision.id,
    )

    const rollbackByBob = await runGql(
      `mutation ($id: ID!) { rollbackProjectMerge(id: $id, input: {}) { rollbackRecord { id } } }`,
      fakeContext('u2'),
      { id: mr.id },
    )
    expect(rollbackByBob.errors?.[0]?.extensions?.code).toBe('FORBIDDEN')
    const rollbackByAlice = await runGql(
      `mutation ($id: ID!) {
        rollbackProjectMerge(id: $id, input: { reason: "qa" }) {
          rollbackRecord { id forced mode reason resultRevisionId }
          revision { id source }
          branch { id kind branch { status } }
        }
      }`,
      fakeContext('u1'),
      { id: mr.id },
    )
    expect(rollbackByAlice.errors).toBeUndefined()
    expect(rollbackByAlice.data?.rollbackProjectMerge.rollbackRecord.mode).toBe('revert_merge')
    expect(rollbackByAlice.data?.rollbackProjectMerge.branch.branch.status).toBe('reverted')

    const queries = await runGql(
      `query ($projectId: ID!) {
        mergeRequests(projectId: $projectId) { id status diff { addedTasks { taskId title } conflicts { taskId field resolved } } }
        mergeRecords(projectId: $projectId) { id mergedRevisionId }
        rollbackRecords(projectId: $projectId) { id targetMergeId }
      }`,
      fakeContext('u1'),
      { projectId },
    )
    expect(queries.errors).toBeUndefined()
    expect(queries.data?.mergeRequests[0].status).toBe('merged')
    expect(queries.data?.mergeRecords).toHaveLength(1)
    expect(queries.data?.rollbackRecords).toHaveLength(1)
  })
})
