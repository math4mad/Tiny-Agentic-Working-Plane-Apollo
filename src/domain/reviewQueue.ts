/**
 * Linear P1-9：Review 队列派生模型。
 *
 * 复用任务 status=review + reviewStatus + Activity（提交 / 评论 / 验收）与 AgentRun：
 * - pending_human：等待人工评审；
 * - agent_reviewing：reviewer 角色的 Agent 运行尚未结束；
 * - approved：验收已通过；
 * - changes_requested：验收要求修改。
 */
import type { Actor, Submission, TaskActivity } from './activity'
import type { Task } from './task'

export const REVIEW_QUEUE_STATES = [
  'pending_human',
  'agent_reviewing',
  'approved',
  'changes_requested',
] as const

export type ReviewQueueState = (typeof REVIEW_QUEUE_STATES)[number]

/** 外部代码关联摘要（取最新一条带代码链接的提交）。 */
export interface ReviewCodeLinks {
  submissionId: string
  prUrl: string | null
  commitUrl: string | null
  branch: string | null
  createdAt: string
}

export interface ReviewQueueItem {
  task: Task
  state: ReviewQueueState
  latestSubmission: Submission | null
  codeLinks: ReviewCodeLinks | null
  reviewCount: number
  lastReviewAt: string | null
  lastReviewer: Actor | null
  activeRunId: string | null
}

export interface ReviewQueueFilter {
  state?: ReviewQueueState | null
  projectId?: string | null
}

export function isReviewQueueState(value: unknown): value is ReviewQueueState {
  return typeof value === 'string' && (REVIEW_QUEUE_STATES as readonly string[]).includes(value)
}

/** Review 队列状态筛选的本地持久化 key（按项目隔离，刷新 / 切换页签后保留选择）。 */
export function reviewQueueFilterStorageKey(projectId: string): string {
  return `working-plane.review-queue.state-filter.v1:${projectId}`
}

/** 归一化持久化的状态筛选值：空值或非法值回退为全部（空字符串）。 */
export function normalizeReviewQueueStateFilter(value: unknown): ReviewQueueState | '' {
  return isReviewQueueState(value) ? value : ''
}

/** 从提交记录中提取最新代码关联（prUrl / commitUrl / branch 任一非空）。 */
export function latestCodeLinks(submissions: readonly Submission[]): ReviewCodeLinks | null {
  const ordered = [...submissions].sort((a, b) => b.createdAt.localeCompare(a.createdAt))
  for (const submission of ordered) {
    if (
      (submission.prUrl ?? null) !== null ||
      (submission.commitUrl ?? null) !== null ||
      (submission.branch ?? null) !== null
    ) {
      return {
        submissionId: submission.id,
        prUrl: submission.prUrl ?? null,
        commitUrl: submission.commitUrl ?? null,
        branch: submission.branch ?? null,
        createdAt: submission.createdAt,
      }
    }
  }
  return null
}

/** 派生单个任务的 Review 队列条目；不进入队列返回 null。 */
export function deriveReviewQueueItem(
  task: Task,
  activity: TaskActivity,
  options: { activeReviewerRunId?: string | null } = {},
): ReviewQueueItem | null {
  const activeRunId = options.activeReviewerRunId ?? null
  let state: ReviewQueueState | null = null
  if (task.reviewStatus === 'approved') state = 'approved'
  else if (task.reviewStatus === 'changes_requested') state = 'changes_requested'
  else if (activeRunId !== null) state = 'agent_reviewing'
  else if (task.status === 'review') state = 'pending_human'
  if (state === null) return null

  const submissions = activity.submissions
  const latestSubmission =
    submissions.length > 0
      ? [...submissions].sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0]
      : null
  const reviews = [...activity.reviews].sort((a, b) => b.createdAt.localeCompare(a.createdAt))
  const lastReview = reviews[0] ?? null
  return {
    task,
    state,
    latestSubmission,
    codeLinks: latestCodeLinks(submissions),
    reviewCount: activity.reviews.length,
    lastReviewAt: lastReview?.createdAt ?? null,
    lastReviewer: lastReview?.actor ?? null,
    activeRunId,
  }
}
