import { gql } from '@apollo/client'

const STAGE_FIELDS = gql`
  fragment StageFields on StageFile {
    name
    title
    summary
    updatedAt
    size
  }
`

/** Stage 文档列表。 */
export const STAGES_QUERY = gql`
  ${STAGE_FIELDS}
  query Stages {
    stages {
      ...StageFields
    }
  }
`

/** 读取一份 Stage 文档正文。 */
export const STAGE_BODY_QUERY = gql`
  query StageBody($name: String!) {
    stageBody(name: $name)
  }
`

/** Git 提交与 worktree。 */
export const GIT_TREE_QUERY = gql`
  query GitTree {
    gitTree {
      isRepo
      branch
      commits {
        hash
        shortHash
        author
        date
        refs
        subject
      }
      worktrees {
        path
        head
        branch
        bare
        detached
      }
      error
    }
  }
`

/** 工作区根目录 README。 */
export const README_QUERY = gql`
  query Readme {
    readme {
      exists
      name
      body
    }
  }
`
