import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { graphql } from 'graphql'
import { makeExecutableSchema } from '@graphql-tools/schema'

const testHome = vi.hoisted(() => {
  const base =
    process.env.TMPDIR?.replace(/\/$/, '') ||
    '/private/var/folders/f4/z0n_1n4x4pjc_v9hddtvx14r0000gp/T/opencode'
  return `${base}/wp-project-branch-advanced-test-${process.pid}-${Math.random().toString(36).slice(2)}`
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
import { abandonProjectBranch, createProjectBranch, listProjectRevisions } from '../../server/projectBranches'
import {
  approveMergeRequest,
  createMergeRequest,
  getBranchDiffPreview,
  listRollbackRecords,
  mergeProjectBranch,
  rebaseProjectBranch,
  reopenProjectBranch,
  restoreProjectSnapshot,
  rollbackProjectMerge,
  updateMergeSelection,
} from '../../server/projectBranchMerge'
import { setProjectMember } from '../../server/projectMembers'
import { typeDefs } from '../../server/graphql/schema'
import { resolvers } from '../../server/graphql/resolvers'
import type { GraphQLContext } from '../../server/context'

const schema = makeExecutableSchema({ typeDefs, resolvers })
const ACTOR = { id: 'u1', kind: 'human' as const, name: 'Alice' }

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

async function branchCopyOf(branchId: string, mainTaskId: string) {
  return (await readTasks()).find(
    (task) => task.projectId === branchId && task.branchMeta?.originTaskId === mainTaskId,
  )!
}

beforeEach(async () => {
  rmSync(testHome, { recursive: true, force: true })
  mkdirSync(testHome, { recursive: true })
  const home = join(testHome, '.agentworking-plane')
  mkdirSync(home, { recursive: true })
  workspaceId = `ws-branch-adv-${Math.random().toString(36).slice(2)}`
  runtime = await initWorkspaceData(join(testHome, 'default-ws'), {
    workspaceId,
    name: 'Branch Advanced Test',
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
          name: 'Branch Advanced Test',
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

describe('Project Branch stage 3: cherry-pick, rebase, restore snapshot, read-only', () => {
  it('supports cherry-pick selection (selected added task + selected fields) and updateMergeSelection', async () => {
    const base = await createTask({
      title: 'Base task',
      notes: 'base notes',
      projectId,
      priority: 'low',
    })
    const branch = await createProjectBranch({ projectId, name: 'feature-cherry' }, 'u1')
    const copy = await branchCopyOf(branch.id, base.id)
    const addedA = await createTask({ title: 'Added A', projectId: branch.id })
    const addedB = await createTask({ title: 'Added B', projectId: branch.id })
    await updateTask(
      copy.id,
      { title: 'Branch title', priority: 'high' },
      { actor: ACTOR },
    )

    // 1) 创建时选择：只合 Added A + 只合 title 字段
    const partialMr = await createMergeRequest(
      {
        sourceBranchId: branch.id,
        selection: {
          addedTaskIds: [addedA.id],
          modified: { [copy.id]: ['title'] },
        },
      },
      'u1',
    )
    expect(partialMr.diff.addedTasks.map((t) => t.taskId)).toEqual([addedA.id])
    expect(partialMr.diff.modifiedTasks).toHaveLength(1)
    expect(partialMr.diff.modifiedTasks[0].fields.map((f) => f.field)).toEqual(['title'])
    await approveMergeRequest(partialMr.id, 'u1', null)
    await mergeProjectBranch(partialMr.id, 'u1')

    const tasksAfter = await readTasks()
    const mainTitles = tasksAfter.filter((t) => t.projectId === projectId).map((t) => t.title)
    expect(mainTitles).toContain('Added A')
    expect(mainTitles).not.toContain(addedB.title)
    expect(await getTask(base.id)).toMatchObject({
      title: 'Branch title',
      priority: 'low', // 未选择 priority，不合并
    })

    // 2) 分支又修改后重新打开 -> 新建 MR -> updateMergeSelection 调整选择
    await reopenProjectBranch(branch.id)
    const copy2 = await branchCopyOf(branch.id, base.id)
    // 重置分支任务 title 与 base 一致？分支任务 title 仍 Branch title，main 也是 Branch title -> no diff；
    // 修改 priority 制造新 diff，同时新增两个任务验证选择切换。
    await updateTask(copy2.id, { priority: 'high' }, { actor: ACTOR })
    const addedC = await createTask({ title: 'Added C', projectId: branch.id })
    const mr = await createMergeRequest({ sourceBranchId: branch.id }, 'u1')
    // 之前已合并的 Added A 被跳过；Added B 是历史遗留分支新增（未合并，但 mergedInto null）仍会出现在 added；我们选 Added C。
    const addedIds = mr.diff.addedTasks.map((t) => t.taskId)
    expect(addedIds).toContain(addedC.id)
    const updated = await updateMergeSelection(
      mr.id,
      {
        addedTaskIds: [addedC.id],
        modified: { [copy2.id]: ['priority'] },
      },
      { expectedVersion: mr.version },
    )
    expect(updated.version).toBe(mr.version + 1)
    expect(updated.diff.addedTasks.map((t) => t.taskId)).toEqual([addedC.id])
    expect(updated.diff.modifiedTasks[0].fields.map((f) => f.field)).toEqual(['priority'])
    await approveMergeRequest(updated.id, 'u1', null)
    await mergeProjectBranch(updated.id, 'u1', { expectedVersion: updated.version + 1 })
    expect(await getTask(base.id)).toMatchObject({ priority: 'high', title: 'Branch title' })
    expect(
      (await readTasks()).some((t) => t.projectId === projectId && t.title === 'Added C'),
    ).toBe(true)
    expect(
      (await readTasks()).some((t) => t.projectId === projectId && t.title === 'Added B'),
    ).toBe(false)
  })

  it('supports partial rollback: revert_task and revert_field', async () => {
    const base = await createTask({
      title: 'Task title',
      notes: 'base notes',
      projectId,
      priority: 'low',
      tags: ['base'],
    })
    const branch = await createProjectBranch({ projectId, name: 'feature-partial' }, 'u1')
    const copy = await branchCopyOf(branch.id, base.id)
    const added = await createTask({ title: 'Added task', projectId: branch.id })
    await updateTask(
      copy.id,
      { title: 'Changed title', priority: 'high', notes: 'changed notes' },
      { actor: ACTOR },
    )
    const mr = await createMergeRequest({ sourceBranchId: branch.id }, 'u1')
    await approveMergeRequest(mr.id, 'u1', null)
    await mergeProjectBranch(mr.id, 'u1')
    const addedMain = (await readTasks()).find(
      (t) => t.projectId === projectId && t.title === 'Added task',
    )!
    expect(await getTask(base.id)).toMatchObject({
      title: 'Changed title',
      priority: 'high',
      notes: 'changed notes',
    })

    // revert_task：只撤销 Added task
    const rbTask = await rollbackProjectMerge(
      mr.id,
      { mode: 'revert_task', targets: [{ taskId: addedMain.id }], reason: 'drop added' },
      'u1',
    )
    expect(rbTask.rollbackRecord.mode).toBe('revert_task')
    expect(rbTask.rollbackRecord.inverseChanges.tasksDeleted.map((t) => t.taskId)).toEqual([
      addedMain.id,
    ])
    expect((await readTasks()).some((t) => t.id === addedMain.id)).toBe(false)
    // 分支任务被标记 rolledBackBy，分支仍为 merged（局部回滚）
    expect((await getTask(added.id))?.branchMeta?.rolledBackBy).toBe(rbTask.rollbackRecord.id)
    const orgAfterTask = await getWorkspaceOrg()
    expect(orgAfterTask.projects.find((p) => p.id === branch.id)?.branch?.status).toBe('merged')

    // revert_field：只恢复 Changed title
    const rbField = await rollbackProjectMerge(
      mr.id,
      {
        mode: 'revert_field',
        targets: [{ taskId: base.id, fields: ['title'] }],
        reason: 'restore title',
      },
      'u1',
    )
    expect(rbField.rollbackRecord.mode).toBe('revert_field')
    expect(rbField.rollbackRecord.inverseChanges.fieldsRestored).toEqual([
      { taskId: base.id, field: 'title', from: 'Changed title', to: 'Task title' },
    ])
    expect(await getTask(base.id)).toMatchObject({
      title: 'Task title',
      priority: 'high',
      notes: 'changed notes',
    })
    expect((await listRollbackRecords(projectId)).map((r) => r.mode).sort()).toEqual([
      'revert_field',
      'revert_task',
    ])
    // 字段已恢复后再次字段回滚会无匹配/无变更错误或幂等跳过；整次回滚因与合并后值冲突需 force。
    await expect(
      rollbackProjectMerge(mr.id, { mode: 'revert_field', targets: [] }, 'u1'),
    ).rejects.toThrow('局部回滚需要提供 targets')
  })

  it('rebases main-only changes into branch and updates base revision; stops on rebase conflicts', async () => {
    const mainTask = await createTask({
      title: 'Base title',
      notes: 'base notes',
      projectId,
      priority: 'low',
    })
    const branch = await createProjectBranch({ projectId, name: 'feature-rebase' }, 'u1')
    const copy = await branchCopyOf(branch.id, mainTask.id)
    // 分支只改 notes；main 改 title + priority（单边）
    await updateTask(copy.id, { notes: 'branch notes' }, { actor: ACTOR })
    await updateTask(mainTask.id, { title: 'Main title', priority: 'high' }, { actor: ACTOR })
    const oldBaseRev = branch.branch!.baseRevisionId
    const beforePreview = await getBranchDiffPreview(branch.id)
    // diff 只反映分支自己的变更（main 单边变更不显示在分支 diff 中，需 rebase 同步进分支）
    expect(beforePreview.modifiedTasks[0].fields.map((f) => f.field)).toEqual(['notes'])

    const rebased = await rebaseProjectBranch(branch.id, 'u1')
    expect(rebased.appliedTasks).toBe(1)
    expect(rebased.appliedFields).toBe(2)
    expect(rebased.revision.source).toBe('rebase')
    expect(rebased.revision.projectId).toBe(branch.id)
    expect(rebased.revision.parentRevisionId).toBe(oldBaseRev)
    expect(rebased.branch.branch).toMatchObject({
      baseRevisionId: rebased.revision.id,
      baseRevisionHash: rebased.revision.hash,
    })
    const copyAfter = await getTask(copy.id)
    expect(copyAfter).toMatchObject({
      title: 'Main title',
      priority: 'high',
      notes: 'branch notes',
    })
    // rebase 后 diff 只剩分支自己的 notes 改动
    const afterPreview = await getBranchDiffPreview(branch.id)
    expect(afterPreview.modifiedTasks[0].fields.map((f) => f.field)).toEqual(['notes'])
    const mr = await createMergeRequest({ sourceBranchId: branch.id }, 'u1')
    expect(mr.diff.modifiedTasks[0].fields.map((f) => f.field)).toEqual(['notes'])
    await approveMergeRequest(mr.id, 'u1', null)
    await mergeProjectBranch(mr.id, 'u1')
    expect(await getTask(mainTask.id)).toMatchObject({
      title: 'Main title',
      priority: 'high',
      notes: 'branch notes',
    })

    // 冲突场景：main 与分支同改 title 不同值 -> rebase 报错且不写入
    const t2 = await createTask({ title: 'Conflict base', projectId })
    const branch2 = await createProjectBranch({ projectId, name: 'feature-rebase-conflict' }, 'u1')
    const copy2 = await branchCopyOf(branch2.id, t2.id)
    await updateTask(copy2.id, { title: 'Branch conflict' }, { actor: ACTOR })
    await updateTask(t2.id, { title: 'Main conflict' }, { actor: ACTOR })
    const baseRevBefore = branch2.branch!.baseRevisionId
    await expect(rebaseProjectBranch(branch2.id, 'u1')).rejects.toThrow('rebase 存在冲突')
    expect((await getTask(copy2.id))?.title).toBe('Branch conflict')
    expect(
      (await getWorkspaceOrg()).projects.find((p) => p.id === branch2.id)?.branch
        ?.baseRevisionId,
    ).toBe(baseRevBefore)
  })

  it('restores main project to a historical snapshot as a new revision preserving history', async () => {
    const a = await createTask({ title: 'A base', notes: 'a base', projectId, priority: 'low' })
    const b = await createTask({ title: 'B unchanged', projectId })
    const otherProject = await createProject({ name: 'Other' })
    const otherTask = await createTask({ title: 'Other task', projectId: otherProject.id })
    const branch = await createProjectBranch({ projectId, name: 'feature-restore' }, 'u1')
    const baseRevisionId = branch.branch!.baseRevisionId
    const copyA = await branchCopyOf(branch.id, a.id)
    await updateTask(copyA.id, { title: 'A changed', priority: 'high' }, { actor: ACTOR })
    await createTask({ title: 'C added', projectId: branch.id })
    const mr = await createMergeRequest({ sourceBranchId: branch.id }, 'u1')
    await approveMergeRequest(mr.id, 'u1', null)
    const merged = await mergeProjectBranch(mr.id, 'u1')
    expect(await getTask(a.id)).toMatchObject({ title: 'A changed', priority: 'high' })
    const cMain = (await readTasks()).find(
      (t) => t.projectId === projectId && t.title === 'C added',
    )!
    expect(cMain).toBeDefined()

    const restored = await restoreProjectSnapshot(projectId, baseRevisionId, 'u1')
    expect(restored.source).toBe('restore_snapshot')
    expect(restored.parentRevisionId).toBe(merged.revision.id)
    expect(await getTask(a.id)).toMatchObject({
      title: 'A base',
      notes: 'a base',
      priority: 'low',
    })
    expect(await getTask(b.id)).toMatchObject({ title: 'B unchanged' })
    expect((await readTasks()).some((t) => t.id === cMain.id)).toBe(false)
    // 其他项目任务不受影响；旧 revision 仍保留。
    expect(await getTask(otherTask.id)).toBeDefined()
    const revisions = await listProjectRevisions(projectId)
    expect(revisions.map((r) => r.id)).toContain(merged.revision.id)
    expect(revisions.map((r) => r.id)).toContain(restored.id)
    expect(revisions.map((r) => r.id)).toContain(baseRevisionId)
  })

  it('archived/merged/reverted/abandoned branches are read-only snapshots; reopen restores writability', async () => {
    const t = await createTask({ title: 'Task', projectId })
    const branch = await createProjectBranch({ projectId, name: 'feature-readonly' }, 'u1')
    const copy = await branchCopyOf(branch.id, t.id)
    const added = await createTask({ title: 'Added', projectId: branch.id })
    const mr = await createMergeRequest({ sourceBranchId: branch.id }, 'u1')
    await approveMergeRequest(mr.id, 'u1', null)
    const merged = await mergeProjectBranch(mr.id, 'u1')
    // 合并后分支只读
    await expect(
      createTask({ title: 'Blocked', projectId: branch.id }),
    ).rejects.toThrow('只读快照')
    await expect(
      updateTask(copy.id, { title: 'Nope' }, { actor: ACTOR }),
    ).rejects.toThrow('只读快照')
    // 回滚后仍只读；reopen 后恢复可写
    await rollbackProjectMerge(mr.id, { reason: 'test' }, 'u1')
    await expect(
      createTask({ title: 'Blocked 2', projectId: branch.id }),
    ).rejects.toThrow('只读快照')
    const reopened = await reopenProjectBranch(branch.id)
    expect(reopened.branch?.status).toBe('active')
    const allowed = await createTask({ title: 'Allowed', projectId: branch.id })
    expect(allowed.title).toBe('Allowed')
    await expect(updateTask(copy.id, { title: 'Allowed edit' }, { actor: ACTOR })).resolves.toMatchObject({
      title: 'Allowed edit',
    })
    // 放弃分支也只读
    await abandonProjectBranch(branch.id)
    await expect(
      createTask({ title: 'Blocked 3', projectId: branch.id }),
    ).rejects.toThrow('只读快照')
    expect(merged.mergeRequest.status).toBe('merged')
    expect(added.projectId).toBe(branch.id)
  })

  it('exposes stage 3 GraphQL: projectBranchDiff, rebase, restore gate and partial rollback', async () => {
    const t = await createTask({ title: 'GQL base', projectId, priority: 'low' })
    const branch = await createProjectBranch({ projectId, name: 'feature-gql3' }, 'u1')
    const copy = await branchCopyOf(branch.id, t.id)
    await updateTask(copy.id, { notes: 'branch notes' }, { actor: ACTOR })
    await updateTask(t.id, { priority: 'high' }, { actor: ACTOR })

    const diff = await runGql(
      `query ($branchId: ID!) {
        projectBranchDiff(branchId: $branchId) {
          modifiedTasks { taskId title fields { field } }
          conflicts { taskId field resolved }
        }
      }`,
      fakeContext('u1'),
      { branchId: branch.id },
    )
    expect(diff.errors).toBeUndefined()
    expect(
      diff.data?.projectBranchDiff.modifiedTasks[0].fields.map((f: { field: string }) => f.field),
    ).toEqual(['notes'])

    const rebased = await runGql(
      `mutation ($id: ID!) {
        rebaseProjectBranch(id: $id) {
          appliedTasks appliedFields
          branch { branch { baseRevisionId } }
          revision { id source }
        }
      }`,
      fakeContext('u1'),
      { id: branch.id },
    )
    expect(rebased.errors).toBeUndefined()
    expect(rebased.data?.rebaseProjectBranch).toMatchObject({
      appliedTasks: 1,
      appliedFields: 1,
      revision: { source: 'rebase' },
    })

    const mr = await createMergeRequest({ sourceBranchId: branch.id }, 'u1')
    await approveMergeRequest(mr.id, 'u1', null)
    const merged = await mergeProjectBranch(mr.id, 'u1')
    const baseRevId = (await listProjectRevisions(projectId))[0].id

    // restore 权限：contributor 拒绝；owner 成功。
    await setProjectMember({ projectId, userId: 'u2', role: 'contributor' }, 'u1')
    const denied = await runGql(
      `mutation ($projectId: ID!, $revisionId: ID!) {
        restoreProjectSnapshot(projectId: $projectId, revisionId: $revisionId) { id }
      }`,
      fakeContext('u2'),
      { projectId, revisionId: baseRevId },
    )
    expect(denied.errors?.[0]?.extensions?.code).toBe('FORBIDDEN')
    const allowed = await runGql(
      `mutation ($projectId: ID!, $revisionId: ID!) {
        restoreProjectSnapshot(projectId: $projectId, revisionId: $revisionId) {
          id source parentRevisionId
        }
      }`,
      fakeContext('u1'),
      { projectId, revisionId: baseRevId },
    )
    expect(allowed.errors).toBeUndefined()
    expect(allowed.data?.restoreProjectSnapshot.source).toBe('restore_snapshot')
    expect(allowed.data?.restoreProjectSnapshot.parentRevisionId).toBe(merged.revision.id)

    // 局部回滚 GQL：revert_task 删除合入的新增任务路径（这里先创建一个新增任务再合并）
    const branch2 = await createProjectBranch({ projectId, name: 'feature-gql3-partial' }, 'u1')
    const added = await createTask({ title: 'GQL added', projectId: branch2.id })
    const mr2 = await createMergeRequest({ sourceBranchId: branch2.id }, 'u1')
    await approveMergeRequest(mr2.id, 'u1', null)
    await mergeProjectBranch(mr2.id, 'u1')
    const addedMain = (await readTasks()).find(
      (task) => task.projectId === projectId && task.title === 'GQL added',
    )!
    const partial = await runGql(
      `mutation ($id: ID!, $taskId: ID!) {
        rollbackProjectMerge(id: $id, input: { mode: revert_task, targets: [{ taskId: $taskId }], reason: "partial" }) {
          rollbackRecord { id mode inverseChanges }
          revision { source }
        }
      }`,
      fakeContext('u1'),
      { id: mr2.id, taskId: addedMain.id },
    )
    expect(partial.errors).toBeUndefined()
    expect(partial.data?.rollbackProjectMerge.rollbackRecord.mode).toBe('revert_task')
    expect((await readTasks()).some((task) => task.id === addedMain.id)).toBe(false)
    expect(added.title).toBe('GQL added')
  })
})
