/**
 * Review 队列服务（Linear P1-9）：只读派生，不新增存储文件。
 * 按当前主体可见性过滤任务；复用 Activity 与 AgentRun 记录。
 */
import {
  deriveReviewQueueItem,
  type ReviewQueueFilter,
  type ReviewQueueItem,
} from '../src/domain/reviewQueue'
import type { TaskActivity } from '../src/domain/activity'
import { listAgentRunRecords } from './agent/runs'
import { activitySnapshot } from './activity'
import { readTasks } from './storage'
import { canViewTask, type AccessContext } from './taskAccess'

/** 读取 Review 队列（按状态 / 项目过滤）。 */
export async function listReviewQueue(
  access: AccessContext,
  filter: ReviewQueueFilter = {},
): Promise<ReviewQueueItem[]> {
  const [tasks, snapshot, runs] = await Promise.all([
    readTasks(),
    activitySnapshot(),
    listAgentRunRecords(null, 100),
  ])
  const activeReviewerByTask = new Map<string, string>()
  for (const run of runs) {
    if (
      run.role === 'reviewer' &&
      (run.lifecycleState === 'queued' ||
        run.lifecycleState === 'running' ||
        run.lifecycleState === 'waiting_approval' ||
        run.lifecycleState === 'waiting_input')
    ) {
      if (!activeReviewerByTask.has(run.taskId)) activeReviewerByTask.set(run.taskId, run.runId)
    }
  }
  const items: ReviewQueueItem[] = []
  for (const task of tasks) {
    if (!canViewTask(task, access)) continue
    if (filter.projectId !== undefined && filter.projectId !== null && task.projectId !== filter.projectId) {
      continue
    }
    const activity: TaskActivity = {
      memos: snapshot.memos
        .filter((memo) => memo.taskId === task.id)
        .map(({ file: _file, ...memo }) => memo),
      submissions: snapshot.submissions.filter((item) => item.taskId === task.id),
      reviews: snapshot.reviews
        .filter((review) => review.taskId === task.id)
        .map(({ body: _body, file: _file, ...review }) => review),
      acceptances: snapshot.acceptances.filter((item) => item.taskId === task.id),
    }
    const item = deriveReviewQueueItem(task, activity, {
      activeReviewerRunId: activeReviewerByTask.get(task.id) ?? null,
    })
    if (item === null) continue
    if (filter.state !== undefined && filter.state !== null && item.state !== filter.state) {
      continue
    }
    items.push(item)
  }
  const stateOrder: Record<string, number> = {
    pending_human: 0,
    agent_reviewing: 1,
    changes_requested: 2,
    approved: 3,
  }
  return items.sort(
    (a, b) =>
      stateOrder[a.state] - stateOrder[b.state] ||
      b.task.updatedAt.localeCompare(a.task.updatedAt),
  )
}
