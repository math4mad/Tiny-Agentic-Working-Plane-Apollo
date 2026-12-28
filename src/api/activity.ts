/**
 * 协作记录 API（客户端契约层，Step 3 迁移到 Apollo Client）。
 *
 * - 元数据与正文走 `/graphql`；正文文件仍落在 `<workspace>/.agentworkingplane/`；
 * - 新建记录时 actor 通过请求头传给服务端 GraphQL context，resolver 不再信任 payload 里的 actor 字段。
 */
import { apolloClient } from '@/apollo/client'
import {
  ACTIVITY_QUERY,
  CREATE_MEMO_MUTATION,
  CREATE_REVIEW_MUTATION,
  CREATE_SUBMISSION_MUTATION,
  DELETE_ACTIVITY_MUTATION,
  MEMO_BODY_QUERY,
  REVIEW_BODY_QUERY,
  UPDATE_MEMO_MUTATION,
} from '@/apollo/activityGraphql'
import {
  EMPTY_ACTIVITY,
  type Actor,
  type ActivityKind,
  type Memo,
  type Review,
  type Submission,
  type TaskActivity,
} from '@/domain/activity'
import type {
  MemoCreateInput,
  MemoUpdateInput,
  ReviewCreateInput,
  SubmissionCreateInput,
} from '@/shared/activityApi'

interface ActivityData {
  activity: TaskActivity
}

interface MemoData {
  createMemo?: Memo
  updateMemo?: Memo
}

interface SubmissionData {
  createSubmission: Submission
}

interface ReviewData {
  createReview: Review
}

interface MemoBodyData {
  memoBody: string
}

interface ReviewBodyData {
  reviewBody: string
}

/** 把参与者编码进请求头，供服务端 GraphQL context 解析。 */
function actorContext(actor: Actor): { headers: Record<string, string> } {
  const normalized = {
    kind: actor.kind,
    name: actor.name.trim(),
    modelId: actor.modelId,
  }
  return {
    headers: {
      'x-working-plane-actor': encodeURIComponent(JSON.stringify(normalized)),
    },
  }
}

/** 读取某个任务的全部协作记录。 */
export async function fetchActivity(taskId: string): Promise<TaskActivity> {
  const result = await apolloClient.query<ActivityData, { taskId: string }>({
    query: ACTIVITY_QUERY,
    variables: { taskId },
    fetchPolicy: 'network-only',
  })
  return result.data?.activity ?? EMPTY_ACTIVITY
}

/** 新建备忘录（actor 来自 context）。 */
export async function addMemo(input: MemoCreateInput): Promise<Memo> {
  const result = await apolloClient.mutate<
    MemoData,
    { input: { taskId: string; title: string; body: string } }
  >({
    mutation: CREATE_MEMO_MUTATION,
    variables: {
      input: { taskId: input.taskId, title: input.title, body: input.body },
    },
    context: actorContext(input.actor),
  })
  const memo = result.data?.createMemo
  if (!memo) throw new Error('新建备忘录失败：服务端未返回结果')
  return memo
}

/** 更新备忘录标题与正文。 */
export async function saveMemo(input: MemoUpdateInput): Promise<Memo> {
  const result = await apolloClient.mutate<
    MemoData,
    { input: { id: string; title: string; body: string } }
  >({
    mutation: UPDATE_MEMO_MUTATION,
    variables: { input },
  })
  const memo = result.data?.updateMemo
  if (!memo) throw new Error('更新备忘录失败：服务端未返回结果')
  return memo
}

/** 读取备忘录正文。 */
export async function fetchMemoBody(id: string): Promise<string> {
  const result = await apolloClient.query<MemoBodyData, { id: string }>({
    query: MEMO_BODY_QUERY,
    variables: { id },
    fetchPolicy: 'network-only',
  })
  const body = result.data?.memoBody
  if (body === undefined) throw new Error('读取备忘录正文失败')
  return body
}

/** 新增提交记录（actor 来自 context）。 */
export async function addSubmission(input: SubmissionCreateInput): Promise<Submission> {
  const result = await apolloClient.mutate<
    SubmissionData,
    {
      input: {
        taskId: string
        hash: string
        machine: string
        note: string
        prUrl?: string | null
        commitUrl?: string | null
        branch?: string | null
      }
    }
  >({
    mutation: CREATE_SUBMISSION_MUTATION,
    variables: {
      input: {
        taskId: input.taskId,
        hash: input.hash,
        machine: input.machine,
        note: input.note,
        ...(input.prUrl ? { prUrl: input.prUrl } : {}),
        ...(input.commitUrl ? { commitUrl: input.commitUrl } : {}),
        ...(input.branch ? { branch: input.branch } : {}),
      },
    },
    context: actorContext(input.actor),
  })
  const submission = result.data?.createSubmission
  if (!submission) throw new Error('新增提交记录失败：服务端未返回结果')
  return submission
}

/** 新增评论（actor 来自 context）。 */
export async function addReview(input: ReviewCreateInput): Promise<Review> {
  const result = await apolloClient.mutate<
    ReviewData,
    { input: { taskId: string; body: string; kind: 'short' | 'detail'; rating: number } }
  >({
    mutation: CREATE_REVIEW_MUTATION,
    variables: {
      input: {
        taskId: input.taskId,
        body: input.body,
        kind: input.kind,
        rating: input.rating,
      },
    },
    context: actorContext(input.actor),
  })
  const review = result.data?.createReview
  if (!review) throw new Error('新增评论失败：服务端未返回结果')
  return review
}

/** 读取评论正文。 */
export async function fetchReviewBody(id: string): Promise<string> {
  const result = await apolloClient.query<ReviewBodyData, { id: string }>({
    query: REVIEW_BODY_QUERY,
    variables: { id },
    fetchPolicy: 'network-only',
  })
  const body = result.data?.reviewBody
  if (body === undefined) throw new Error('读取评论正文失败')
  return body
}

/** 删除一条协作记录（服务端同时删除正文文件）。 */
export async function removeActivity(kind: ActivityKind, id: string): Promise<void> {
  await apolloClient.mutate<{ deleteActivity: boolean }, { kind: ActivityKind; id: string }>({
    mutation: DELETE_ACTIVITY_MUTATION,
    variables: { kind, id },
  })
}
