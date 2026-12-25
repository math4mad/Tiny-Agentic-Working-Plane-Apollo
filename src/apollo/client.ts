/**
 * Apollo Client 实例：浏览器通过 Vite 代理或同源 `/graphql` 访问 Node 服务。
 *
 * 使用 apollo-upload-client 的 `UploadHttpLink`（方案 A）：
 * - 变量中不含 File/Blob 时与普通 HttpLink 等价，发送 JSON GraphQL POST；
 * - 变量中含 `File` 时自动按 GraphQL multipart request spec 发送 `operations` / `map` / 文件；
 * - 固定携带 `Apollo-Require-Preflight` 头，满足 Apollo Server 对 multipart 请求的 CSRF 防护。
 */
import { ApolloClient, InMemoryCache } from '@apollo/client'
import { split } from '@apollo/client/link'
import { GraphQLWsLink } from '@apollo/client/link/subscriptions'
import UploadHttpLink from 'apollo-upload-client/UploadHttpLink.mjs'
import { createClient } from 'graphql-ws'

const httpLink = new UploadHttpLink({
  uri: '/graphql',
  headers: { 'Apollo-Require-Preflight': 'true' },
})

/** WebSocket 订阅地址：开发时经 Vite 代理到 Node 服务。 */
const wsProtocol = window.location.protocol === 'https:' ? 'wss' : 'ws'
let hasConnectedOnce = false
const wsLink = new GraphQLWsLink(
  createClient({
    url: `${wsProtocol}://${window.location.host}/graphql`,
    lazy: true,
    // 服务端重启（例如开发热重启）期间持续重连，避免页面永久失去实时同步。
    retryAttempts: Infinity,
    retryWait: async (retries) => {
      const delay = Math.min(1000 * 2 ** Math.min(retries, 5), 30_000)
      await new Promise<void>((resolve) => {
        window.setTimeout(resolve, delay)
      })
    },
    on: {
      connected: () => {
        if (hasConnectedOnce) {
          // 断线期间可能错过任务变更事件：通知界面主动拉取最新任务/组织信息。
          window.dispatchEvent(new Event('working-plane:ws-reconnected'))
        }
        hasConnectedOnce = true
      },
    },
  }),
)

/** subscription 走 WebSocket，query / mutation（含文件上传）走 HTTP。 */
const link = split(({ operationType }) => operationType === 'subscription', wsLink, httpLink)

/** 全局唯一的 Apollo Client；InMemoryCache 以 Task.id 归一化任务实体。 */
export const apolloClient = new ApolloClient({
  link,
  cache: new InMemoryCache(),
})
