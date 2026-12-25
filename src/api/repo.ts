/**
 * Stage 文档与 Git 仓库信息 API（客户端契约层，Step 3 迁移到 Apollo Client）。
 */
import { apolloClient } from '@/apollo/client'
import {
  GIT_TREE_QUERY,
  README_QUERY,
  STAGE_BODY_QUERY,
  STAGES_QUERY,
} from '@/apollo/repoGraphql'
import type { GitTree, ReadmeResult, StageFile } from '@/shared/repoApi'

interface StagesData {
  stages: StageFile[]
}

interface StageBodyData {
  stageBody: string
}

interface GitTreeData {
  gitTree: GitTree
}

interface ReadmeData {
  readme: ReadmeResult
}

/** 读取 Stage 目录列表。 */
export async function fetchStages(): Promise<StageFile[]> {
  const result = await apolloClient.query<StagesData>({
    query: STAGES_QUERY,
    fetchPolicy: 'network-only',
  })
  return result.data?.stages ?? []
}

/** 读取 Stage 正文。 */
export async function fetchStageBody(name: string): Promise<string> {
  const result = await apolloClient.query<StageBodyData, { name: string }>({
    query: STAGE_BODY_QUERY,
    variables: { name },
    fetchPolicy: 'network-only',
  })
  const body = result.data?.stageBody
  if (body === undefined) throw new Error('读取 Stage 文档失败')
  return body
}

/** 读取 Git 提交与 worktree。 */
export async function fetchGitTree(): Promise<GitTree | null> {
  const result = await apolloClient.query<GitTreeData>({
    query: GIT_TREE_QUERY,
    fetchPolicy: 'network-only',
  })
  return result.data?.gitTree ?? null
}

/** 读取工作区根目录 README。 */
export async function fetchReadme(): Promise<ReadmeResult | null> {
  const result = await apolloClient.query<ReadmeData>({
    query: README_QUERY,
    fetchPolicy: 'network-only',
  })
  return result.data?.readme ?? null
}
