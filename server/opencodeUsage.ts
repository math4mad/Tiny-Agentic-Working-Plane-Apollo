/**
 * OpenCode Go 用量抓取与项目同步。
 *
 * 凭证只从服务端环境变量读取（`OPENCODE_GO_API_KEY`，兼容 `OPENCODE_API_KEY`），
 * 不写入仓库、日志或 GraphQL 响应。
 */
import {
  parseOpenCodeGoUsage,
  type ProjectOpenCodeUsage,
} from '../src/domain/opencodeUsage'
import { publishWorkspaceOrgChange } from './graphql/resolverHelpers'
import { updateProjectOpenCodeUsage } from './workspaceOrg'

export const OPENCODE_GO_USAGE_URL = 'https://opencode.ai/inference/go/v1/usage'

export interface FetchOpenCodeGoUsageOptions {
  /** 测试注入；省略时读取服务端环境变量。 */
  token?: string | null
  /** 测试注入。 */
  fetchImpl?: typeof fetch
  /** 测试注入。 */
  now?: () => Date
}

/** 读取 OpenCode Go API Key（每次调用动态读取，便于进程重启/环境更新）。 */
export function getOpenCodeGoApiKey(env: NodeJS.ProcessEnv = process.env): string | null {
  const primary = env.OPENCODE_GO_API_KEY?.trim()
  if (primary !== undefined && primary.length > 0) return primary
  const fallback = env.OPENCODE_API_KEY?.trim()
  return fallback !== undefined && fallback.length > 0 ? fallback : null
}

/** 请求 OpenCode Go 用量接口并归一化月度剩余百分比。 */
export async function fetchOpenCodeGoUsage(
  options: FetchOpenCodeGoUsageOptions = {},
): Promise<ProjectOpenCodeUsage> {
  const token = options.token !== undefined ? options.token : getOpenCodeGoApiKey()
  if (token === null || token.trim().length === 0) {
    throw new Error(
      '未配置 OpenCode Go 凭证：请在服务端设置环境变量 OPENCODE_GO_API_KEY（或 OPENCODE_API_KEY）',
    )
  }
  const fetchImpl = options.fetchImpl ?? fetch
  const response = await fetchImpl(OPENCODE_GO_USAGE_URL, {
    method: 'GET',
    headers: {
      Authorization: `Bearer ${token.trim()}`,
      Accept: 'application/json',
      'User-Agent': 'working-plane-opencode-usage/1.0',
    },
    signal: AbortSignal.timeout(15_000),
  })
  if (!response.ok) {
    throw new Error(`OpenCode Go 用量接口返回 HTTP ${response.status}`)
  }
  const payload = (await response.json()) as unknown
  const now = options.now !== undefined ? options.now() : new Date()
  return parseOpenCodeGoUsage(payload, now.toISOString())
}

/** 抓取用量并写入目标项目，同时通过 `workspaceOrgChanged` 推送前端刷新。 */
export async function syncOpenCodeGoUsageToProject(
  projectId: string,
  options: FetchOpenCodeGoUsageOptions = {},
): Promise<ProjectOpenCodeUsage> {
  const usage = await fetchOpenCodeGoUsage(options)
  await updateProjectOpenCodeUsage(projectId, usage)
  await publishWorkspaceOrgChange()
  return usage
}
