import { mkdirSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { graphql } from 'graphql'
import { makeExecutableSchema } from '@graphql-tools/schema'

const testHome = vi.hoisted(() => {
  const base =
    process.env.TMPDIR?.replace(/\/$/, '') ||
    '/private/var/folders/f4/z0n_1n4x4pjc_v9hddtvx14r0000gp/T/opencode'
  return `${base}/wp-custom-fields-test-${process.pid}-${Math.random().toString(36).slice(2)}`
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
import { createProject } from '../../server/workspaceOrg'
import { createTask as createTaskService } from '../../server/tasks'
import {
  createCustomField,
  createTaskType,
  deleteCustomField,
  deleteTaskType,
  getCustomField,
  getTaskType,
  listCustomFields,
  listTaskTypes,
  updateCustomField,
  updateTaskType,
} from '../../server/customFields'
import { listAuditEvents } from '../../server/audit'
import { typeDefs } from '../../server/graphql/schema'
import { resolvers } from '../../server/graphql/resolvers'
import type { GraphQLContext } from '../../server/context'
import type { PublicAgent } from '../../server/agents'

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

function fakeAgentContext(allowedProjectIds: string[] = []): GraphQLContext {
  const agent: PublicAgent = {
    id: 'agent-1',
    name: 'Bot',
    modelId: null,
    description: '',
    scopes: ['TASKS_READ', 'TASKS_WRITE', 'WORKSPACE_READ', 'WORKSPACE_WRITE'],
    createdAt: '2026-01-01T00:00:00.000Z',
    createdBy: 'u1',
    lastUsedAt: null,
    allowedProjectIds,
    readOnly: false,
  }
  return {
    account: null,
    user: null,
    agent,
    actor: { kind: 'agent', name: 'Bot', modelId: null },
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
  workspaceId = `ws-custom-${Math.random().toString(36).slice(2)}`
  runtime = await initWorkspaceData(join(testHome, 'default-ws'), {
    workspaceId,
    name: 'Custom Fields Test',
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
          name: 'Custom Fields Test',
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

describe('TaskType storage', () => {
  it('creates, validates, enforces unique name/default and updates with optimistic lock', async () => {
    const taskType = await createTaskType({
      projectId,
      name: '  Task  ',
      icon: 'check',
      color: '#336699',
      isDefault: true,
    })
    expect(taskType).toMatchObject({
      projectId,
      name: 'Task',
      icon: 'check',
      color: '#336699',
      isDefault: true,
      version: 1,
    })
    const bug = await createTaskType({ projectId, name: 'Bug', isDefault: true })
    expect((await getTaskType(taskType.id))?.isDefault).toBe(false)
    expect((await listTaskTypes(projectId)).map((item) => item.id)).toEqual([bug.id, taskType.id])
    const other = await createTaskType({ projectId: otherProjectId, name: 'Task' })
    expect((await listTaskTypes(otherProjectId)).map((item) => item.id)).toEqual([other.id])

    await expect(createTaskType({ projectId, name: ' bug ' })).rejects.toThrow('同名任务类型')
    await expect(createTaskType({ projectId, name: ' ' })).rejects.toThrow('名称不能为空')
    await expect(createTaskType({ projectId: 'missing', name: 'X' })).rejects.toThrow('项目不存在')
    await expect(createTaskType({ projectId, name: 'x'.repeat(81) })).rejects.toThrow('不能超过 80')

    const renamed = await updateTaskType(
      bug.id,
      { name: 'Defect', isDefault: false, icon: 'bug', color: 'red' },
      { expectedVersion: 1 },
    )
    expect(renamed).toMatchObject({
      name: 'Defect',
      isDefault: false,
      icon: 'bug',
      color: 'red',
      version: 2,
    })
    await expect(
      updateTaskType(bug.id, { name: 'conflict' }, { expectedVersion: 1 }),
    ).rejects.toThrow('版本冲突')
    await expect(updateTaskType('missing', { name: 'x' })).rejects.toThrow('任务类型不存在')
  })

  it('clears task typeId and custom field appliesToTypeIds on delete', async () => {
    const type = await createTaskType({ projectId, name: 'Bug' })
    const field = await createCustomField({
      projectId,
      name: 'Root cause',
      type: 'text',
      appliesToTypeIds: [type.id],
    })
    const task = await createTaskService({ title: 'T', projectId, typeId: type.id }, 'u1')
    expect(task.typeId).toBe(type.id)
    await deleteTaskType(type.id)
    expect(await getTaskType(type.id)).toBeNull()
    expect((await getCustomField(field.id))?.appliesToTypeIds).toEqual([])
    expect((await readTasks()).find((item) => item.id === task.id)?.typeId).toBeNull()
    await expect(deleteTaskType(type.id)).rejects.toThrow('任务类型不存在')
  })
})

describe('ProjectCustomField storage', () => {
  it('creates, validates options/default/apply types, updates with optimistic lock and deletes', async () => {
    const type = await createTaskType({ projectId, name: 'Bug' })
    const field = await createCustomField({
      projectId,
      name: '  Severity ',
      type: 'select',
      options: ['High', 'Low', 'High'],
      required: true,
      defaultValue: 'High',
      appliesToTypeIds: [type.id, type.id],
    })
    expect(field).toMatchObject({
      projectId,
      name: 'Severity',
      type: 'select',
      options: ['High', 'Low'],
      required: true,
      defaultValue: 'High',
      appliesToTypeIds: [type.id],
      version: 1,
    })
    expect((await listCustomFields(projectId)).map((item) => item.id)).toEqual([field.id])

    await expect(
      createCustomField({ projectId, name: ' severity ', type: 'text' }),
    ).rejects.toThrow('同名自定义字段')
    await expect(createCustomField({ projectId, name: 'X', type: 'json' })).rejects.toThrow(
      '自定义字段类型不合法',
    )
    await expect(
      createCustomField({ projectId, name: 'X', type: 'select', options: [] }),
    ).rejects.toThrow('至少需要一个选项')
    await expect(
      createCustomField({ projectId, name: 'X', type: 'select', options: ['A'], defaultValue: 'B' }),
    ).rejects.toThrow('默认值不合法')
    await expect(
      createCustomField({ projectId, name: 'Owner', type: 'member', defaultValue: 'missing' }),
    ).rejects.toThrow('成员不存在')
    await expect(
      createCustomField({
        projectId,
        name: 'X',
        type: 'text',
        appliesToTypeIds: ['missing'],
      }),
    ).rejects.toThrow('任务类型不存在')
    await expect(
      createCustomField({ projectId, name: ' ', type: 'text' }),
    ).rejects.toThrow('名称不能为空')

    const updated = await updateCustomField(
      field.id,
      { name: 'Priority', type: 'multi_select', options: ['P0', 'P1'], defaultValue: ['P0'], required: false },
      { expectedVersion: 1 },
    )
    expect(updated).toMatchObject({
      name: 'Priority',
      type: 'multi_select',
      options: ['P0', 'P1'],
      defaultValue: ['P0'],
      required: false,
      version: 2,
    })
    await expect(
      updateCustomField(field.id, { name: 'conflict' }, { expectedVersion: 1 }),
    ).rejects.toThrow('版本冲突')
    await expect(
      updateCustomField(field.id, { type: 'text', options: ['A'] }),
    ).resolves.toMatchObject({ type: 'text', options: [] })
    await expect(updateCustomField('missing', { name: 'x' })).rejects.toThrow('自定义字段不存在')
  })

  it('removes values from tasks on delete', async () => {
    const field = await createCustomField({ projectId, name: 'Score', type: 'number' })
    const task = await createTaskService(
      { title: 'T', projectId, customFields: { [field.id]: 5 } },
      'u1',
    )
    expect(task.customFields).toEqual({ [field.id]: 5 })
    const before = (await readTasks()).find((item) => item.id === task.id)!
    await deleteCustomField(field.id)
    const after = (await readTasks()).find((item) => item.id === task.id)!
    expect(after.customFields).toEqual({})
    expect(after.version).toBe(before.version + 1)
    await expect(deleteCustomField(field.id)).rejects.toThrow('自定义字段不存在')
  })
})

describe('Custom fields GraphQL and task validation', () => {
  const createTaskTypeMutation = `
    mutation($input: CreateTaskTypeInput!) {
      createTaskType(input: $input) { id name isDefault version }
    }
  `
  const createFieldMutation = `
    mutation($input: CreateProjectCustomFieldInput!) {
      createProjectCustomField(input: $input) {
        id name type options required defaultValue appliesToTypeIds version
      }
    }
  `
  const createTaskMutation = `
    mutation($input: CreateTaskInput!) {
      createTask(input: $input) { id typeId customFields title }
    }
  `
  const updateTaskMutation = `
    mutation($input: UpdateTaskInput!) {
      updateTask(input: $input) { id title typeId customFields projectId }
    }
  `
  const batchMutation = `
    mutation($input: BatchUpdateTasksInput!) {
      batchUpdateTasks(input: $input) {
        updated { id typeId customFields }
        failed { id error }
      }
    }
  `
  const taskQuery = `
    query($id: ID!) { task(id: $id) { id typeId customFields } }
  `

  it('validates required/default/type/scope on create, update, batch, agent token and old tasks', async () => {
    const alice = fakeContext('u1')
    const defaultType = (
      await runGql(createTaskTypeMutation, alice, {
        input: { projectId, name: 'Task', isDefault: true },
      })
    ).data?.createTaskType
    const bugType = (
      await runGql(createTaskTypeMutation, alice, {
        input: { projectId, name: 'Bug' },
      })
    ).data?.createTaskType

    const severity = (
      await runGql(createFieldMutation, alice, {
        input: {
          projectId,
          name: 'Severity',
          type: 'select',
          options: ['High', 'Low'],
          required: true,
        },
      })
    ).data?.createProjectCustomField
    const points = (
      await runGql(createFieldMutation, alice, {
        input: { projectId, name: 'Points', type: 'number', defaultValue: 3 },
      })
    ).data?.createProjectCustomField
    const bugRoot = (
      await runGql(createFieldMutation, alice, {
        input: {
          projectId,
          name: 'Root cause',
          type: 'text',
          required: true,
          appliesToTypeIds: [bugType.id],
        },
      })
    ).data?.createProjectCustomField
    const owner = (
      await runGql(createFieldMutation, alice, {
        input: { projectId, name: 'Owner', type: 'member' },
      })
    ).data?.createProjectCustomField
    const link = (
      await runGql(createFieldMutation, alice, {
        input: { projectId, name: 'Link', type: 'url' },
      })
    ).data?.createProjectCustomField
    expect(severity).toMatchObject({ required: true, type: 'select' })

    // 创建：未指定 typeId 自动套用默认类型；必填缺失被拒绝。
    const missing = await runGql(createTaskMutation, alice, {
      input: { title: 'Missing required', projectId },
    })
    expect(missing.errors?.[0]?.message).toContain('Severity：必填自定义字段缺失')

    const created = await runGql(createTaskMutation, alice, {
      input: {
        title: 'Valid task',
        projectId,
        customFields: { [severity.id]: 'High', [points.id]: 5, [owner.id]: 'u2' },
      },
    })
    expect(created.errors).toBeUndefined()
    const taskId = created.data?.createTask.id as string
    expect(created.data?.createTask).toMatchObject({
      typeId: defaultType.id,
      customFields: {
        [severity.id]: 'High',
        [points.id]: 5,
        [owner.id]: 'u2',
      },
    })

    // 默认值回填：只填必填字段时 Points 自动为 3。
    const defaulted = await runGql(createTaskMutation, alice, {
      input: { title: 'Default value', projectId, customFields: { [severity.id]: 'Low' } },
    })
    expect(defaulted.data?.createTask.customFields).toEqual({
      [severity.id]: 'Low',
      [points.id]: 3,
    })

    // 类型 / URL / 成员 / 未知字段校验。
    const badValue = await runGql(createTaskMutation, alice, {
      input: {
        title: 'Bad',
        projectId,
        customFields: { [severity.id]: 'Mid' },
      },
    })
    expect(badValue.errors?.[0]?.message).toContain('选项不在可选范围内')
    const badUrl = await runGql(createTaskMutation, alice, {
      input: {
        title: 'Bad URL',
        projectId,
        customFields: { [severity.id]: 'High', [link.id]: 'javascript:alert(1)' },
      },
    })
    expect(badUrl.errors?.[0]?.message).toContain('仅支持 http / https')
    const badMember = await runGql(createTaskMutation, alice, {
      input: {
        title: 'Bad member',
        projectId,
        customFields: { [severity.id]: 'High', [owner.id]: 'missing' },
      },
    })
    expect(badMember.errors?.[0]?.message).toContain('成员不存在或不是工作区成员')
    const unknownField = await runGql(createTaskMutation, alice, {
      input: {
        title: 'Unknown field',
        projectId,
        customFields: { [severity.id]: 'High', nope: 'x' },
      },
    })
    expect(unknownField.errors?.[0]?.message).toContain('自定义字段不存在')

    // Agent Token 创建同样执行必填校验。
    const agent = fakeAgentContext()
    const agentMissing = await runGql(createTaskMutation, agent, {
      input: { title: 'Agent missing', projectId },
    })
    expect(agentMissing.errors?.[0]?.message).toContain('Severity：必填自定义字段缺失')
    const agentCreated = await runGql(createTaskMutation, agent, {
      input: {
        title: 'Agent ok',
        projectId,
        customFields: { [severity.id]: 'High' },
      },
    })
    expect(agentCreated.errors).toBeUndefined()

    // 更新仅改标题：旧任务（缺少必填字段）仍可更新（兼容旧数据）。
    const oldTask = await createTaskService({ title: 'Old task', projectId }, 'u1')
    const oldTitleUpdate = await runGql(updateTaskMutation, alice, {
      input: { id: oldTask.id, title: 'Old task renamed' },
    })
    expect(oldTitleUpdate.errors).toBeUndefined()
    expect(oldTitleUpdate.data?.updateTask.title).toBe('Old task renamed')

    // 切换到 Bug 类型：必须补 Root cause；补齐后可保存。
    const bugMissing = await runGql(updateTaskMutation, alice, {
      input: { id: taskId, typeId: bugType.id },
    })
    expect(bugMissing.errors?.[0]?.message).toContain('Root cause：必填自定义字段缺失')
    const bugOk = await runGql(updateTaskMutation, alice, {
      input: {
        id: taskId,
        typeId: bugType.id,
        customFields: { [severity.id]: 'High', [bugRoot.id]: 'null pointer' },
      },
    })
    expect(bugOk.errors).toBeUndefined()
    expect(bugOk.data?.updateTask).toMatchObject({
      typeId: bugType.id,
      customFields: { [severity.id]: 'High', [points.id]: 3, [bugRoot.id]: 'null pointer' },
    })

    // 批量更新：类型/字段变更走同样校验；只改标题/状态不影响旧任务。
    const batchBad = await runGql(batchMutation, alice, {
      input: {
        ids: [oldTask.id],
        patch: { customFields: {} },
      },
    })
    expect(batchBad.data?.batchUpdateTasks.failed[0]?.error).toContain('必填自定义字段缺失')
    const batchGood = await runGql(batchMutation, alice, {
      input: {
        ids: [oldTask.id],
        patch: { typeId: defaultType.id, customFields: { [severity.id]: 'Low' } },
      },
    })
    expect(batchGood.data?.batchUpdateTasks.failed).toEqual([])
    expect(batchGood.data?.batchUpdateTasks.updated[0]).toMatchObject({
      typeId: defaultType.id,
      customFields: { [severity.id]: 'Low', [points.id]: 3 },
    })

    // 更换项目：未显式传 typeId / customFields 时自动清空；新项目没有必填字段。
    const moved = await runGql(updateTaskMutation, alice, {
      input: { id: taskId, projectId: otherProjectId },
    })
    expect(moved.errors).toBeUndefined()
    expect(moved.data?.updateTask).toMatchObject({
      projectId: otherProjectId,
      typeId: null,
      customFields: {},
    })

    // private 任务 customFields 不泄露给不可见成员。
    const privateTask = await runGql(createTaskMutation, alice, {
      input: {
        title: 'Private custom',
        projectId,
        visibility: 'private',
        visibleUserIds: ['u1'],
        customFields: { [severity.id]: 'High' },
      },
    })
    const privateId = privateTask.data?.createTask.id as string
    expect((await runGql(taskQuery, alice, { id: privateId })).data?.task.customFields).toEqual({
      [severity.id]: 'High',
      [points.id]: 3,
    })
    expect((await runGql(taskQuery, fakeContext('u2'), { id: privateId })).data?.task).toBeNull()
  })

  it('supports GraphQL CRUD, project scope checks and audit events', async () => {
    const alice = fakeContext('u1')
    const typeCreated = await runGql(createTaskTypeMutation, alice, {
      input: { projectId, name: 'Story', icon: 'book', color: 'blue' },
    })
    const typeId = typeCreated.data?.createTaskType.id as string
    const updatedType = await runGql(
      `mutation($input: UpdateTaskTypeInput!) { updateTaskType(input: $input) { id name version isDefault } }`,
      alice,
      { input: { id: typeId, name: 'Feature', isDefault: true, expectedVersion: 1 } },
    )
    expect(updatedType.data?.updateTaskType).toMatchObject({
      name: 'Feature',
      isDefault: true,
      version: 2,
    })

    const fieldCreated = await runGql(createFieldMutation, alice, {
      input: { projectId, name: 'Estimate', type: 'number', appliesToTypeIds: [typeId] },
    })
    const fieldId = fieldCreated.data?.createProjectCustomField.id as string
    const updatedField = await runGql(
      `mutation($input: UpdateProjectCustomFieldInput!) {
        updateProjectCustomField(input: $input) { id name defaultValue version }
      }`,
      alice,
      { input: { id: fieldId, name: 'Points', defaultValue: 2, expectedVersion: 1 } },
    )
    expect(updatedField.data?.updateProjectCustomField).toMatchObject({
      name: 'Points',
      defaultValue: 2,
      version: 2,
    })

    const queries = `
      query($projectId: ID!, $typeId: ID!, $fieldId: ID!) {
        projectTaskTypes(projectId: $projectId) { id name isDefault }
        taskType(id: $typeId) { id name }
        projectCustomFields(projectId: $projectId) { id name type defaultValue }
        projectCustomField(id: $fieldId) { id name type }
      }
    `
    const read = await runGql(queries, alice, { projectId, typeId, fieldId })
    expect(read.errors).toBeUndefined()
    expect(read.data?.projectTaskTypes).toEqual([
      { id: typeId, name: 'Feature', isDefault: true },
    ])
    expect(read.data?.projectCustomFields[0]).toMatchObject({
      id: fieldId,
      name: 'Points',
      type: 'number',
      defaultValue: 2,
    })
    expect(read.data?.taskType).toEqual({ id: typeId, name: 'Feature' })
    expect(read.data?.projectCustomField).toEqual({ id: fieldId, name: 'Points', type: 'number' })

    // Agent Token allowedProjectIds 限制生效。
    const restricted = fakeAgentContext([otherProjectId])
    const denied = await runGql(
      `query($projectId: ID!) { projectTaskTypes(projectId: $projectId) { id } }`,
      restricted,
      { projectId },
    )
    expect(denied.errors?.[0]?.message).toContain('项目不存在或无权访问')

    const deletedField = await runGql(
      `mutation($id: ID!) { deleteProjectCustomField(id: $id) }`,
      alice,
      { id: fieldId },
    )
    expect(deletedField.data?.deleteProjectCustomField).toBe(true)
    const deletedType = await runGql(
      `mutation($id: ID!) { deleteTaskType(id: $id) }`,
      alice,
      { id: typeId },
    )
    expect(deletedType.data?.deleteTaskType).toBe(true)

    const actions = (await listAuditEvents({ workspaceId, limit: 100 })).events.map(
      (event) => event.action,
    )
    expect(actions).toContain('task_type.created')
    expect(actions).toContain('task_type.updated')
    expect(actions).toContain('task_type.deleted')
    expect(actions).toContain('custom_field.created')
    expect(actions).toContain('custom_field.updated')
    expect(actions).toContain('custom_field.deleted')
  })
})
