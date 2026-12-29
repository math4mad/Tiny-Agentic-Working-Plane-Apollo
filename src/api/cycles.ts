/**
 * 项目周期（Cycle）客户端 API（Plane P1-1a/b 筛选选项）。
 */
import { apolloClient } from '@/apollo/client'
import { PROJECT_CYCLES_QUERY } from '@/apollo/cyclesGraphql'
import type { Cycle } from '@/domain/cycle'

export async function fetchProjectCycles(projectId: string): Promise<Cycle[]> {
  const result = await apolloClient.query<{ projectCycles: Cycle[] }, { projectId: string }>({
    query: PROJECT_CYCLES_QUERY,
    variables: { projectId },
    fetchPolicy: 'network-only',
  })
  return result.data?.projectCycles ?? []
}
