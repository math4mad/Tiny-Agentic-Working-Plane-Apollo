import { gql } from '@apollo/client'

const ACTOR_FIELDS = gql`
  fragment ActorFields on Actor {
    kind
    name
    modelId
  }
`

const MEMO_FIELDS = gql`
  fragment MemoFields on Memo {
    id
    taskId
    title
    summary
    actor {
      ...ActorFields
    }
    createdAt
    updatedAt
  }
`

const SUBMISSION_FIELDS = gql`
  fragment SubmissionFields on Submission {
    id
    taskId
    actor {
      ...ActorFields
    }
    hash
    machine
    note
    prUrl
    commitUrl
    branch
    createdAt
  }
`

const ACCEPTANCE_FIELDS = gql`
  fragment TaskAcceptanceFields on TaskAcceptance {
    id
    taskId
    conclusion
    comment
    evidence
    commit
    decisionIds
    reviewer {
      ...ActorFields
    }
    createdAt
  }
`

const REVIEW_FIELDS = gql`
  fragment ReviewFields on Review {
    id
    taskId
    actor {
      ...ActorFields
    }
    rating
    kind
    summary
    createdAt
  }
`

/** 读取某个任务的全部协作记录。 */
export const ACTIVITY_QUERY = gql`
  ${ACTOR_FIELDS}
  ${MEMO_FIELDS}
  ${SUBMISSION_FIELDS}
  ${REVIEW_FIELDS}
  ${ACCEPTANCE_FIELDS}
  query Activity($taskId: ID!) {
    activity(taskId: $taskId) {
      memos {
        ...MemoFields
      }
      submissions {
        ...SubmissionFields
      }
      reviews {
        ...ReviewFields
      }
      acceptances {
        ...TaskAcceptanceFields
      }
    }
  }
`

/** 读取备忘录正文。 */
export const MEMO_BODY_QUERY = gql`
  query MemoBody($id: ID!) {
    memoBody(id: $id)
  }
`

/** 新建备忘录（actor 由 GraphQL context 从请求头解析）。 */
export const CREATE_MEMO_MUTATION = gql`
  ${ACTOR_FIELDS}
  ${MEMO_FIELDS}
  mutation CreateMemo($input: MemoCreateInput!) {
    createMemo(input: $input) {
      ...MemoFields
    }
  }
`

/** 更新备忘录标题与正文。 */
export const UPDATE_MEMO_MUTATION = gql`
  ${ACTOR_FIELDS}
  ${MEMO_FIELDS}
  mutation UpdateMemo($input: MemoUpdateInput!) {
    updateMemo(input: $input) {
      ...MemoFields
    }
  }
`

/** 新增提交记录。 */
export const CREATE_SUBMISSION_MUTATION = gql`
  ${ACTOR_FIELDS}
  ${SUBMISSION_FIELDS}
  mutation CreateSubmission($input: SubmissionCreateInput!) {
    createSubmission(input: $input) {
      ...SubmissionFields
    }
  }
`

/** 新增评论。 */
export const CREATE_REVIEW_MUTATION = gql`
  ${ACTOR_FIELDS}
  ${REVIEW_FIELDS}
  mutation CreateReview($input: ReviewCreateInput!) {
    createReview(input: $input) {
      ...ReviewFields
    }
  }
`

/** 读取评论正文。 */
export const REVIEW_BODY_QUERY = gql`
  query ReviewBody($id: ID!) {
    reviewBody(id: $id)
  }
`

/** 删除一条协作记录。 */
export const DELETE_ACTIVITY_MUTATION = gql`
  mutation DeleteActivity($kind: ActivityKind!, $id: ID!) {
    deleteActivity(kind: $kind, id: $id)
  }
`

/** 协作记录实时订阅（按 taskId 过滤）。 */
export const ACTIVITY_CHANGED_SUBSCRIPTION = gql`
  ${ACTOR_FIELDS}
  ${MEMO_FIELDS}
  ${SUBMISSION_FIELDS}
  ${REVIEW_FIELDS}
  ${ACCEPTANCE_FIELDS}
  subscription ActivityChanged($taskId: ID) {
    activityChanged(taskId: $taskId) {
      type
      taskId
      activity {
        memos {
          ...MemoFields
        }
        submissions {
          ...SubmissionFields
        }
        reviews {
          ...ReviewFields
        }
        acceptances {
          ...TaskAcceptanceFields
        }
      }
    }
  }
`
