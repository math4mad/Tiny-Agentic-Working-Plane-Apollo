// FP: fp-ts (Either) - 提交前的本地校验，尽早给出友好错误。
import * as E from 'fp-ts/Either'
import { apolloClient } from '@/apollo/client'
import {
  CLAIM_TASK_MUTATION,
  CREATE_TASK_MUTATION,
  DELETE_TASK_MUTATION,
  RELEASE_TASK_MUTATION,
  SUBMIT_TASK_ACCEPTANCE_MUTATION,
  TASKS_QUERY,
  UPDATE_TASK_MUTATION,
} from '@/apollo/tasksGraphql'
import type { Task, TaskDelegate, TaskDraft, TaskId, TaskPatch } from '@/domain/task'
import { sortTasks } from '@/domain/task'
import type { TeamRoleDraft } from '@/domain/team'
import { validateTaskDraft } from '@/domain/validation'

/**
 * 任务 API（客户端契约层，Step 2 迁移到 Apollo Client）。
 *
 * - 读写通过 `/graphql`（Node Apollo Server），数据落盘 `<root>/.agentworkingplane/tasks.json`；
 * - 一次创建请求会同时提交任务卡字段与 Team 角色配置；
 * - 变更后 refetch 任务列表，保证 Redux 与 Apollo 缓存的顺序一致。
 * - 调用方仍是 `todoSaga`，组件无需改动。
 */

interface TasksQueryData {
  tasks: Task[]
}

interface TaskMutationData {
  createTask?: Task
  updateTask?: Task
  submitTaskAcceptance?: Task
}

interface DeleteTaskData {
  deleteTask: boolean
}

/** 把领域委派对象转换为 GraphQL 输入（只提交 kind + id，名称由服务端校验后派生）。 */
function toDelegateInput(delegate: TaskDelegate | null | undefined) {
  if (delegate === undefined) return undefined
  if (delegate === null) return null
  return { kind: delegate.kind, id: delegate.id }
}

/** 把领域 Team 草稿转换为 GraphQL 输入（补默认值）。 */
function toTeamInput(team: TeamRoleDraft[] | undefined) {
  if (team === undefined) return undefined
  return team.map((item) => ({
    role: item.role,
    assignee: item.assignee,
    kind: item.kind ?? 'human',
    modelId: item.modelId ?? null,
  }))
}

/** 读取 GraphQL 错误中的第一条可读信息。 */
function errorText(cause: unknown): string {
  return cause instanceof Error ? cause.message : '操作失败，请稍后重试'
}

/** 把一次写操作的结果同步回 Apollo 缓存里的任务列表。 */
function syncTasksCache(updater: (tasks: Task[]) => Task[]): void {
  apolloClient.cache.updateQuery<TasksQueryData>({ query: TASKS_QUERY }, (data) =>
    data ? { tasks: updater(data.tasks) } : data,
  )
}

/** 获取全部任务（直接走网络，确保页面拿到其他客户端写入的最新数据）。 */
export async function fetchTasks(): Promise<Task[]> {
  const result = await apolloClient.query<TasksQueryData>({
    query: TASKS_QUERY,
    fetchPolicy: 'network-only',
  })
  const tasks = result.data?.tasks
  if (!tasks) throw new Error('加载任务失败：服务端未返回任务列表')
  return tasks
}

/** 本地校验后创建任务；一次请求携带任务卡与 Team 配置。 */
export async function createTask(draft: TaskDraft): Promise<Task> {
  const validated = validateTaskDraft(draft)
  if (E.isLeft(validated)) throw new Error(validated.left[0].message)

  try {
    const { delegate, ...draftFields } = validated.right
    const result = await apolloClient.mutate<TaskMutationData, { input: unknown }>({
      mutation: CREATE_TASK_MUTATION,
      variables: {
        input: {
          ...draftFields,
          delegate: toDelegateInput(delegate),
          team: toTeamInput(validated.right.team),
        },
      },
    })
    const task = result.data?.createTask
    if (!task) throw new Error('创建任务失败：服务端未返回任务')
    syncTasksCache((tasks) => sortTasks([task, ...tasks.filter((item) => item.id !== task.id)]))
    return task
  } catch (cause) {
    throw new Error(errorText(cause))
  }
}

/** 单次更新尝试：从 Apollo 缓存读取当前 version 作为 expectedVersion。 */
async function sendTaskUpdate(id: TaskId, input: TaskPatch): Promise<Task> {
  const cached = apolloClient.readQuery<TasksQueryData>({ query: TASKS_QUERY })
  const expectedVersion = cached?.tasks.find((item) => item.id === id)?.version
  const result = await apolloClient.mutate<TaskMutationData, { input: unknown }>({
    mutation: UPDATE_TASK_MUTATION,
    variables: {
      input: {
        id,
        ...input,
        ...(input.delegate !== undefined ? { delegate: toDelegateInput(input.delegate) } : {}),
        team: toTeamInput(input.team),
        expectedVersion,
      },
    },
  })
  const task = result.data?.updateTask
  if (!task) throw new Error('更新任务失败：服务端未返回任务')
  syncTasksCache((tasks) => {
    const exists = tasks.some((item) => item.id === task.id)
    const next = exists ? tasks.map((item) => (item.id === task.id ? task : item)) : [...tasks, task]
    return sortTasks(next)
  })
  return task
}

/**
 * 局部更新任务；标题被清空时拒绝写入。携带缓存中的 version 做乐观并发控制。
 *
 * 若缓存版本过期（例如 Agent 通过 MCP 修改了任务，而页面未及时收到实时事件）
 * 导致 `任务版本冲突`：自动拉取最新任务刷新缓存，并用最新 version 合并重试一次，
 * 避免看板拖拽 / 状态下拉因版本冲突静默失败。
 */
export async function updateTask(id: TaskId, patch: TaskPatch): Promise<Task> {
  const title = patch.title?.trim()
  if (title !== undefined && title.length === 0) throw new Error('任务标题不能为空')
  const normalized = title === undefined ? patch : { ...patch, title }

  try {
    return await sendTaskUpdate(id, normalized)
  } catch (cause) {
    const message = errorText(cause)
    if (!message.includes('任务版本冲突')) throw new Error(message)
    // 重新读取最新任务：fetchTasks 为 network-only 查询，会同步刷新 Apollo 缓存与 version。
    try {
      await fetchTasks()
      return await sendTaskUpdate(id, normalized)
    } catch (retryCause) {
      throw new Error(errorText(retryCause))
    }
  }
}

/** 认领任务；返回更新后的任务并同步缓存。 */
export async function claimTask(id: TaskId): Promise<Task> {
  try {
    const result = await apolloClient.mutate<{ claimTask: Task }, { id: string }>({
      mutation: CLAIM_TASK_MUTATION,
      variables: { id },
    })
    const task = result.data?.claimTask
    if (!task) throw new Error('认领失败：服务端未返回任务')
    syncTasksCache((tasks) => sortTasks(tasks.map((item) => (item.id === id ? task : item))))
    return task
  } catch (cause) {
    throw new Error(errorText(cause))
  }
}

/** 释放自己认领的任务；返回更新后的任务并同步缓存。 */
export async function releaseTask(id: TaskId): Promise<Task> {
  try {
    const result = await apolloClient.mutate<{ releaseTask: Task }, { id: string }>({
      mutation: RELEASE_TASK_MUTATION,
      variables: { id },
    })
    const task = result.data?.releaseTask
    if (!task) throw new Error('释放失败：服务端未返回任务')
    syncTasksCache((tasks) => sortTasks(tasks.map((item) => (item.id === id ? task : item))))
    return task
  } catch (cause) {
    throw new Error(errorText(cause))
  }
}

/** 删除任务。 */
export async function removeTask(id: TaskId): Promise<void> {
  try {
    await apolloClient.mutate<DeleteTaskData, { id: string }>({
      mutation: DELETE_TASK_MUTATION,
      variables: { id },
    })
    syncTasksCache((tasks) => tasks.filter((task) => task.id !== id))
    const cacheId = apolloClient.cache.identify({ __typename: 'Task', id })
    if (cacheId !== undefined) apolloClient.cache.evict({ id: cacheId })
    apolloClient.cache.gc()
  } catch (cause) {
    throw new Error(errorText(cause))
  }
}

/** 提交验收/审查记录（通过或驳回 + 意见 + 证据 + commit）；更新任务验收字段并同步 Redux/Apollo 缓存。 */
export async function submitTaskAcceptance(input: {
  taskId: string
  conclusion: 'approved' | 'changes_requested'
  comment?: string
  evidence?: string
  commit?: string | null
  decisionIds?: string[]
}): Promise<Task> {
  try {
    const result = await apolloClient.mutate<TaskMutationData, { input: typeof input }>({
      mutation: SUBMIT_TASK_ACCEPTANCE_MUTATION,
      variables: { input },
    })
    const task = result.data?.submitTaskAcceptance
    if (!task) throw new Error('提交验收失败：服务端未返回任务')
    syncTasksCache((tasks) => {
      const exists = tasks.some((item) => item.id === task.id)
      const next = exists ? tasks.map((item) => (item.id === task.id ? task : item)) : [...tasks, task]
      return sortTasks(next)
    })
    return task
  } catch (cause) {
    throw new Error(errorText(cause))
  }
}
