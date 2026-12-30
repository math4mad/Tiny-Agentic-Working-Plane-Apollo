import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { createReadStream, existsSync } from 'node:fs'
import { readFile, stat } from 'node:fs/promises'
import { extname, resolve, sep } from 'node:path'
import { pipeline } from 'node:stream/promises'
import { fileURLToPath } from 'node:url'
import { ApolloServer, HeaderMap } from '@apollo/server'
import { makeExecutableSchema } from '@graphql-tools/schema'
import processRequest from 'graphql-upload/processRequest.mjs'
import { useServer } from 'graphql-ws/use/ws'
import { WebSocketServer } from 'ws'
import { MAX_ATTACHMENT_SIZE } from '../src/shared/attachmentApi'
import { handleAgentMcpRequest } from './agent/mcp'
import { handleContentRequest } from './content'
import { handleRemoteMcpRequest } from './remoteMcp'
import { handleShareRequest } from './share'
import { handleIntakeRequest } from './intake'
import { handleDocumentShareRequest } from './documentShare'
import { tickAuditForwarders } from './auditForward'
import { flushEmailOutbox } from './notificationEmail'
import {
  incCounter,
  incGauge,
  observeHistogram,
  recordHttpRequest,
  recordResolverDuration,
  renderPrometheusMetrics,
  setGauge,
} from './metrics'
import { tickAutomations } from './automations'
import { tickProjectUpdateReminders } from './projectUpdateDraft'
import { tickTaskRecurrences } from './taskRecurrences'
import { purgeExpiredTrash } from './trash'
import { tickWebhookRetries } from './webhooks'
import { getModelConfigSummary, initModelConfig } from './agent/modelConfig'
import {
  buildProjectAttachmentsExport,
  getAttachmentFile,
  resolveServeMime,
} from './attachments'
import {
  buildContext,
  buildWsContext,
  resolveContextParts,
  type GraphQLContext,
} from './context'
import { ensureInstanceOwner } from './auth'
import { hasWildcardInstanceApproval } from './agent/approval'
import { sweepOrphanAgentRuns } from './agent/runs'
import { resolvers } from './graphql/resolvers'
import { typeDefs } from './graphql/schema'
import { closePubSub, getPubSubKind, initPubSub } from './pubsub'
import { initStorage, runWithWorkspace, workspacePaths } from './storage'
import {
  initWorkspaceRegistry,
  listAllWorkspaces,
  resolveRequestWorkspace,
  runtimeOf,
  withRequestWorkspace,
} from './workspaces'

/**
 * B/S 模式服务入口：独立 Node.js 进程。
 *
 * - HTTP POST `/graphql`：Apollo Server 执行查询 / 变更（含 Cookie 会话与 Set-Cookie）；
 * - WebSocket `/graphql`：graphql-ws 处理 GraphQL Subscriptions，复用同一 schema 与 Cookie 会话；
 * - `PORT` 默认 4000，`WORKING_PLANE_ROOT` 默认当前工作目录（数据写入 `<root>/.agentworkingplane/`）。
 */

// 本机服务端环境变量：仓库根目录 `.env`（已被 gitignore；不覆盖进程已设置变量）。
const envFilePath = resolve(process.cwd(), '.env')
if (existsSync(envFilePath)) {
  try {
    process.loadEnvFile(envFilePath)
  } catch (cause) {
    console.warn('[env] 读取 .env 失败:', cause instanceof Error ? cause.message : String(cause))
  }
}

const port = Number(process.env.PORT ?? 4000)
const HOST = process.env.HOST?.trim() || '127.0.0.1'
/** 前端构建产物目录（生产模式与 API 同端口托管）。 */
const DIST_DIR = process.env.WORKING_PLANE_DIST?.trim() || fileURLToPath(new URL('../dist', import.meta.url))

const MIME_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.map': 'application/json; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
}

await initModelConfig()
await initStorage()
await initWorkspaceRegistry()
await initPubSub()
// 启动时孤儿运行清理：把上次进程残留的非终态运行显式标记为 server_restart 失败（不伪造成功）。
try {
  const workspaceRecords = await listAllWorkspaces()
  for (const record of workspaceRecords) {
    await runWithWorkspace(runtimeOf(record), async () => {
      try {
        const { marked } = await sweepOrphanAgentRuns()
        if (marked.length > 0) {
          console.log(
            `[agent] 启动孤儿运行清理：工作区 ${record.name ?? record.id} 标记 ${marked.length} 条运行（server_restart）`,
          )
        }
      } catch (cause) {
        console.warn(
          `[agent] 孤儿运行清理失败（工作区 ${record.id}）:`,
          cause instanceof Error ? cause.message : String(cause),
        )
      }
    })
  }
} catch (cause) {
  console.warn(
    '[agent] 孤儿运行清理初始化失败:',
    cause instanceof Error ? cause.message : String(cause),
  )
}
const bootstrappedOwners = await ensureInstanceOwner()
if (bootstrappedOwners.length > 0) {
  console.log(`Instance owner bootstrap: promoted ${bootstrappedOwners.join(', ')}`)
}
if (hasWildcardInstanceApproval()) {
  console.warn(
    '[security] WORKING_PLANE_AGENT_APPROVED_TOOLS=* 表示实例级放行全部高风险工具（write_file / run_command / dispatch_cli_agent）；仅建议在受信任的本地环境使用，可在工作区 Agent 策略中按角色进一步收窄。',
  )
}

const schema = makeExecutableSchema({ typeDefs, resolvers })
const metricsApolloPlugin = {
  requestDidStart() {
    return {
      didResolveOperation(context: { operationName?: string | null }) {
        incCounter('wp_graphql_operations_total', {
          operation: context.operationName || 'anonymous',
        })
      },
      executionDidStart() {
        return {
          willResolveField({ info }: { info: { parentType?: { name?: string }; fieldName: string } }) {
            const startedAt = performance.now()
            return () => {
              recordResolverDuration(
                info.parentType?.name ?? 'Unknown',
                info.fieldName,
                performance.now() - startedAt,
              )
            }
          },
        }
      },
    }
  },
}
const server = new ApolloServer<GraphQLContext>({
  schema,
  plugins: [metricsApolloPlugin as never],
})
await server.start()

/** 读取并解析 JSON 请求体（限制 10MB）。 */
async function readJsonBody(req: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = []
  let size = 0
  for await (const chunk of req) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as Uint8Array)
    size += buffer.length
    if (size > 10 * 1024 * 1024) throw new Error('Request body too large')
    chunks.push(buffer)
  }
  const text = Buffer.concat(chunks).toString('utf8')
  if (text.trim().length === 0) return {}
  return JSON.parse(text) as unknown
}

/** 写回 Apollo Server 的 HTTP 响应（复用 standalone 的处理方式）。 */
async function sendGraphQLResponse(
  res: ServerResponse,
  response: Awaited<ReturnType<ApolloServer<GraphQLContext>['executeHTTPGraphQLRequest']>>,
): Promise<void> {
  for (const [key, value] of response.headers) {
    res.setHeader(key, value)
  }
  res.statusCode = response.status || 200
  if (response.body.kind === 'complete') {
    res.end(response.body.string)
    return
  }
  for await (const chunk of response.body.asyncIterator) {
    res.write(chunk)
  }
  res.end()
}

/** 发送一个静态文件（自动处理 HEAD、缓存头与 Content-Type）。 */
async function sendFile(
  req: IncomingMessage,
  res: ServerResponse,
  filePath: string,
  contentType: string,
  cacheControl: string,
): Promise<void> {
  const data = await readFile(filePath)
  res.statusCode = 200
  res.setHeader('content-type', contentType)
  res.setHeader('content-length', data.byteLength)
  res.setHeader('cache-control', cacheControl)
  res.setHeader('x-content-type-options', 'nosniff')
  if (req.method === 'HEAD') {
    res.end()
    return
  }
  res.end(data)
}

/** 解析并托管生产前端静态产物（SPA fallback 到 index.html）。 */
async function handleStaticRequest(
  req: IncomingMessage,
  res: ServerResponse,
  pathname: string,
): Promise<void> {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.statusCode = 405
    res.setHeader('allow', 'GET, HEAD')
    res.end()
    return
  }

  let decoded: string
  try {
    decoded = decodeURIComponent(pathname)
  } catch {
    res.statusCode = 400
    res.end('Bad request')
    return
  }
  if (decoded.includes('\0')) {
    res.statusCode = 400
    res.end('Bad request')
    return
  }

  const relative = decoded.replace(/^\/+/, '')
  const candidate = resolve(DIST_DIR, relative)
  if (candidate !== DIST_DIR && !candidate.startsWith(`${DIST_DIR}${sep}`)) {
    res.statusCode = 403
    res.end('Forbidden')
    return
  }

  try {
    const info = await stat(candidate)
    if (info.isFile()) {
      const ext = extname(candidate).toLowerCase()
      const isAsset = decoded.startsWith('/assets/')
      await sendFile(
        req,
        res,
        candidate,
        MIME_TYPES[ext] ?? 'application/octet-stream',
        isAsset ? 'public, max-age=31536000, immutable' : 'no-cache',
      )
      return
    }
  } catch {
    // 文件不存在：SPA 路由回退到 index.html，带扩展名的资源直接 404。
  }

  if (extname(decoded) !== '') {
    res.statusCode = 404
    res.setHeader('content-type', 'text/plain; charset=utf-8')
    res.end('Not found')
    return
  }

  try {
    await sendFile(
      req,
      res,
      resolve(DIST_DIR, 'index.html'),
      'text/html; charset=utf-8',
      'no-cache',
    )
  } catch {
    res.statusCode = 404
    res.setHeader('content-type', 'text/plain; charset=utf-8')
    res.end('Frontend build not found. Run `pnpm build` first (or set WORKING_PLANE_DIST).')
  }
}

/** 发送 JSON 响应（错误 / 鉴权失败等辅助路径）。 */
function sendJson(res: ServerResponse, status: number, payload: unknown): void {
  res.statusCode = status
  res.setHeader('content-type', 'application/json; charset=utf-8')
  res.end(JSON.stringify(payload))
}

/** 构造带 UTF-8 文件名回退的 Content-Disposition。 */
function contentDisposition(kind: 'inline' | 'attachment', filename: string): string {
  const fallback = filename.replace(/[^\x20-\x7e]/g, '_').replace(/["\\]/g, '_')
  return `${kind}; filename="${fallback}"; filename*=UTF-8''${encodeURIComponent(filename)}`
}

/** 附件下载 / 导出统一鉴权：工作区成员会话或带 WORKSPACE_READ 的本工作区 Agent Token。 */
async function authorizeAttachmentRead(
  req: IncomingMessage,
  res: ServerResponse,
): Promise<boolean> {
  const parts = await resolveContextParts(req)
  if (parts.user === null && parts.agent === null) {
    sendJson(res, 401, {
      errors: [{ message: '请先登录或提供有效的 Agent Token', extensions: { code: 'UNAUTHENTICATED' } }],
    })
    return false
  }
  if (parts.agent !== null && !parts.agent.scopes.includes('WORKSPACE_READ')) {
    sendJson(res, 403, {
      errors: [
        {
          message: 'Agent Token 缺少权限：WORKSPACE_READ',
          extensions: { code: 'FORBIDDEN', requiredScope: 'WORKSPACE_READ' },
        },
      ],
    })
    return false
  }
  return true
}

/** GET `/attachments/:id`：浏览（安全类型内联）或 `?download=1` 原文件导出。 */
async function handleAttachmentDownload(
  req: IncomingMessage,
  res: ServerResponse,
  url: URL,
  rawId: string,
): Promise<void> {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.setHeader('allow', 'GET, HEAD')
    sendJson(res, 405, { errors: [{ message: 'Method not allowed' }] })
    return
  }
  let id: string
  try {
    id = decodeURIComponent(rawId)
  } catch {
    sendJson(res, 400, { errors: [{ message: 'Bad attachment id' }] })
    return
  }

  await withRequestWorkspace(req, async () => {
    try {
      if (!(await authorizeAttachmentRead(req, res))) return
      const file = await getAttachmentFile(id)
      if (file === null) {
        sendJson(res, 404, { errors: [{ message: '附件不存在或已被删除' }] })
        return
      }
      const { attachment, path } = file
      const { contentType, inline } = resolveServeMime(attachment.mimeType)
      const forceDownload = url.searchParams.get('download') === '1' || !inline
      res.statusCode = 200
      res.setHeader('content-type', contentType)
      res.setHeader('content-length', attachment.size)
      res.setHeader(
        'content-disposition',
        contentDisposition(forceDownload ? 'attachment' : 'inline', attachment.filename),
      )
      res.setHeader('cache-control', 'private, no-cache')
      res.setHeader('x-content-type-options', 'nosniff')
      if (req.method === 'HEAD') {
        res.end()
        return
      }
      await pipeline(createReadStream(path), res)
    } catch (cause) {
      if (!res.headersSent) {
        sendJson(res, 404, {
          errors: [{ message: cause instanceof Error ? cause.message : '读取附件失败' }],
        })
      } else if (!res.writableEnded) {
        res.end()
      }
    }
  })
}

/** GET `/projects/:projectId/attachments/export`：打包导出项目全部附件 + 清单。 */
async function handleProjectAttachmentsExport(
  req: IncomingMessage,
  res: ServerResponse,
  rawProjectId: string,
): Promise<void> {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.setHeader('allow', 'GET, HEAD')
    sendJson(res, 405, { errors: [{ message: 'Method not allowed' }] })
    return
  }
  let projectId: string
  try {
    projectId = decodeURIComponent(rawProjectId)
  } catch {
    sendJson(res, 400, { errors: [{ message: 'Bad project id' }] })
    return
  }

  await withRequestWorkspace(req, async () => {
    if (!(await authorizeAttachmentRead(req, res))) return
    try {
      const { projectName, zip, count } = await buildProjectAttachmentsExport(projectId)
      const safeName = `${projectName.replace(/[\\/:*?"<>|]/g, '_') || 'project'}-attachments.zip`
      res.statusCode = 200
      res.setHeader('content-type', 'application/zip')
      res.setHeader('content-length', zip.byteLength)
      res.setHeader('content-disposition', contentDisposition('attachment', safeName))
      res.setHeader('cache-control', 'private, no-store')
      res.setHeader('x-content-type-options', 'nosniff')
      res.setHeader('x-attachment-count', String(count))
      if (req.method === 'HEAD') {
        res.end()
        return
      }
      res.end(zip)
    } catch (cause) {
      sendJson(res, 404, {
        errors: [{ message: cause instanceof Error ? cause.message : '导出附件失败' }],
      })
    }
  })
}

function httpRouteLabel(rawUrl: string | undefined): string {
  try {
    const path = new URL(rawUrl ?? '/', 'http://localhost').pathname
    if (path.startsWith('/doc/')) return '/doc/:token'
    if (path.startsWith('/intake/')) return '/intake/:token'
    if (path.startsWith('/share/')) return '/share/:token'
    if (path.startsWith('/attachments/')) return '/attachments/:id'
    if (path.startsWith('/projects/') && path.endsWith('/attachments/export')) {
      return '/projects/:id/attachments/export'
    }
    if (path.startsWith('/automations/') && path.endsWith('/webhook')) {
      return '/automations/:id/webhook'
    }
    if (path.startsWith('/content/')) return '/content/:kind/:id'
    if (
      path === '/graphql' ||
      path === '/health' ||
      path === '/metrics' ||
      path === '/mcp' ||
      path === '/readonly/mcp' ||
      path === '/agent-mcp' ||
      path === '/content'
    ) {
      return path
    }
    return path.startsWith('/assets/') ? '/assets/*' : '/static'
  } catch {
    return 'unknown'
  }
}

function isLoopbackRequest(req: IncomingMessage): boolean {
  const address = req.socket?.remoteAddress ?? ''
  return address === '127.0.0.1' || address === '::1' || address === '::ffff:127.0.0.1'
}

/** 处理普通 HTTP 请求：/graphql、/health、/metrics、附件下载 / 导出与前端静态资源。 */
async function handleHttpRequest(req: IncomingMessage, res: ServerResponse): Promise<void> {
  const url = new URL(req.url ?? '/', `http://${req.headers.host ?? 'localhost'}`)
  if (url.pathname === '/health') {
    res.statusCode = 200
    res.setHeader('content-type', 'application/json; charset=utf-8')
    res.setHeader('cache-control', 'no-store')
    res.end(JSON.stringify({ status: 'ok', pubsub: getPubSubKind() }))
    return
  }
  if (url.pathname === '/metrics') {
    const requiredToken = process.env.WORKING_PLANE_METRICS_TOKEN?.trim()
    const headerTokenRaw = req.headers['x-wp-metrics-token']
    const headerToken = Array.isArray(headerTokenRaw) ? headerTokenRaw[0] : headerTokenRaw
    const authRaw = req.headers.authorization
    const auth = Array.isArray(authRaw) ? authRaw.join('') : (authRaw ?? '')
    const bearer = /^Bearer\s+(.+)$/i.exec(auth.trim())?.[1]
    const authorized =
      requiredToken !== undefined && requiredToken.length > 0
        ? headerToken === requiredToken || bearer === requiredToken
        : isLoopbackRequest(req)
    if (!authorized) {
      res.statusCode = 403
      res.setHeader('content-type', 'application/json; charset=utf-8')
      res.end(JSON.stringify({ error: 'forbidden' }))
      return
    }
    res.statusCode = 200
    res.setHeader('content-type', 'text/plain; version=0.0.4; charset=utf-8')
    res.setHeader('cache-control', 'no-store')
    res.end(req.method === 'HEAD' ? undefined : renderPrometheusMetrics())
    return
  }
  if (url.pathname === '/agent-mcp') {
    await handleAgentMcpRequest(req, res, url)
    return
  }
  if (url.pathname === '/mcp' || url.pathname === '/readonly/mcp') {
    await handleRemoteMcpRequest(req, res, url, schema)
    return
  }
  if (url.pathname === '/content' || url.pathname.startsWith('/content/')) {
    await handleContentRequest(req, res, url)
    return
  }
  const shareMatch = /^\/share\/([^/]+)$/.exec(url.pathname)
  if (shareMatch !== null) {
    await handleShareRequest(req, res, url, shareMatch[1])
    return
  }
  const intakeMatch = /^\/intake\/([^/]+)(?:\/submit)?$/.exec(url.pathname)
  if (intakeMatch !== null) {
    await handleIntakeRequest(req, res, url, intakeMatch[1])
    return
  }
  const docShareMatch = /^\/doc\/([^/]+)$/.exec(url.pathname)
  if (docShareMatch !== null) {
    await handleDocumentShareRequest(req, res, url, docShareMatch[1])
    return
  }
  const automationWebhookMatch = /^\/automations\/([^/]+)\/webhook$/.exec(url.pathname)
  if (automationWebhookMatch !== null) {
    await withRequestWorkspace(req, async () => {
      if (req.method !== 'POST') {
        res.setHeader('allow', 'POST')
        sendJson(res, 405, { errors: [{ message: 'Method not allowed' }] })
        return
      }
      try {
        const rawId = decodeURIComponent(automationWebhookMatch[1])
        const headerSecret = req.headers['x-automation-secret']
        const secret = Array.isArray(headerSecret) ? headerSecret[0] ?? '' : (headerSecret ?? '')
        let payload: unknown = null
        try {
          payload = await readJsonBody(req)
        } catch {
          payload = null
        }
        const { triggerWebhookAutomation } = await import('./automations')
        const result = await triggerWebhookAutomation(rawId, secret, payload)
        sendJson(res, 200, { ok: true, runId: result.runId, role: result.role })
      } catch (cause) {
        sendJson(res, 400, { errors: [{ message: cause instanceof Error ? cause.message : 'Webhook 触发失败' }] })
      }
    })
    return
  }
  const attachmentMatch = /^\/attachments\/([^/]+)$/.exec(url.pathname)
  if (attachmentMatch !== null) {
    await handleAttachmentDownload(req, res, url, attachmentMatch[1])
    return
  }
  const exportMatch = /^\/projects\/([^/]+)\/attachments\/export$/.exec(url.pathname)
  if (exportMatch !== null) {
    await handleProjectAttachmentsExport(req, res, exportMatch[1])
    return
  }
  if (url.pathname !== '/graphql') {
    await handleStaticRequest(req, res, url.pathname)
    return
  }
  if (req.method !== 'POST') {
    res.statusCode = 405
    res.setHeader('allow', 'POST')
    res.setHeader('content-type', 'application/json')
    res.end(JSON.stringify({ errors: [{ message: 'Method not allowed' }] }))
    return
  }

  try {
    await withRequestWorkspace(req, async () => {
      const rawContentType = req.headers['content-type']
      const contentType = (Array.isArray(rawContentType) ? rawContentType[0] : rawContentType ?? '')
        .toLowerCase()
      let body: unknown
      if (contentType.startsWith('multipart/form-data')) {
        // 保持 Apollo Server 的 CSRF 防护：multipart 属于浏览器简单请求内容类型，
        // 必须带非空 Apollo-Require-Preflight（或 X-Apollo-Operation-Name）头才解析文件。
        const rawPreflight =
          req.headers['apollo-require-preflight'] ?? req.headers['x-apollo-operation-name']
        const preflight = Array.isArray(rawPreflight) ? rawPreflight.join('') : (rawPreflight ?? '')
        if (preflight.trim().length === 0) {
          sendJson(res, 400, {
            errors: [
              {
                message:
                  'CSRF prevention: multipart requests require a non-empty Apollo-Require-Preflight header',
              },
            ],
          })
          return
        }
        try {
          body = await processRequest(req, res, {
            maxFileSize: MAX_ATTACHMENT_SIZE,
            maxFiles: 4,
          })
        } catch (cause) {
          const status = (cause as { status?: unknown } | null)?.status
          const statusCode = typeof status === 'number' && status >= 400 ? status : 400
          if (!res.headersSent) {
            res.statusCode = statusCode
            res.setHeader('content-type', 'application/json; charset=utf-8')
          }
          if (!res.writableEnded) {
            res.end(
              JSON.stringify({
                errors: [
                  { message: cause instanceof Error ? cause.message : '上传请求解析失败' },
                ],
              }),
            )
          }
          return
        }
      } else {
        body = await readJsonBody(req)
      }

      const headers = new HeaderMap()
      for (const [key, value] of Object.entries(req.headers)) {
        if (value === undefined) continue
        headers.set(key, Array.isArray(value) ? value.join(', ') : value)
      }
      const abortController = new AbortController()
      res.once('close', () => {
        if (!res.writableFinished) abortController.abort()
      })
      const response = await server.executeHTTPGraphQLRequest({
        httpGraphQLRequest: {
          method: 'POST',
          headers,
          search: url.search,
          body,
          signal: abortController.signal,
        },
        context: () => buildContext({ req, res }),
      })
      await sendGraphQLResponse(res, response)
    })
  } catch (cause) {
    const message = cause instanceof Error ? cause.message : 'Request failed'
    if (!res.headersSent) {
      res.statusCode = message === 'Request body too large' ? 413 : 400
      res.setHeader('content-type', 'application/json')
    }
    if (!res.writableEnded) {
      res.end(JSON.stringify({ errors: [{ message }] }))
    }
  }
}

const httpServer = createServer((req, res) => {
  const startedAt = performance.now()
  const method = req.method ?? 'GET'
  const route = httpRouteLabel(req.url)
  res.on('finish', () => {
    recordHttpRequest(method, route, res.statusCode, performance.now() - startedAt)
  })
  void handleHttpRequest(req, res)
})

const wsServer = new WebSocketServer({ server: httpServer, path: '/graphql' })
wsServer.on('connection', (socket) => {
  incGauge('wp_ws_connections', 1)
  socket.on('close', () => incGauge('wp_ws_connections', -1))
})
const wsCleanup = useServer(
  {
    schema,
    context: async (ctx) => {
      const runtime = await resolveRequestWorkspace(ctx.extra.request)
      return runWithWorkspace(runtime, () => buildWsContext(ctx.extra.request))
    },
  },
  wsServer,
)

await new Promise<void>((resolve) => {
  httpServer.listen(port, HOST, resolve)
})

const paths = workspacePaths()
console.log(`Model config: ${getModelConfigSummary().detail}`)
console.log(`Working Plane GraphQL server ready at http://${HOST}:${port}/graphql`)
console.log(`Working Plane Subscriptions ready at ws://${HOST}:${port}/graphql`)
console.log(`Realtime PubSub: ${getPubSubKind()}`)
console.log(`Frontend dist: ${DIST_DIR}`)
console.log(`Workspace data: ${paths.dataDir}`)

// Automation 定时调度器（单实例进程内；多实例部署需外部 cron 或后续队列化）。
const automationIntervalMs = (() => {
  const raw = process.env.WORKING_PLANE_AUTOMATION_INTERVAL_MS?.trim()
  const parsed = raw ? Number.parseInt(raw, 10) : 60_000
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 0
})()
let automationTimer: NodeJS.Timeout | null = null
if (automationIntervalMs > 0) {
  const runAutomationTick = async (): Promise<void> => {
    const tickStartedAt = performance.now()
    try {
      const workspaceRecords = await listAllWorkspaces()
      for (const record of workspaceRecords) {
        await runWithWorkspace(runtimeOf(record), async () => {
          const result = await tickAutomations()
          if (result.triggered.length > 0 || result.errors.length > 0) {
            console.log(
              `[automation] workspace=${record.id} triggered=${result.triggered.length} errors=${result.errors.length}`,
            )
          }
          const reminders = await tickProjectUpdateReminders()
          if (reminders.triggered.length > 0) {
            console.log(
              `[project-update-reminder] workspace=${record.id} triggered=${reminders.triggered.length}`,
            )
          }
          const recurrences = await tickTaskRecurrences()
          if (recurrences.triggered.length > 0) {
            console.log(
              `[task-recurrence] workspace=${record.id} triggered=${recurrences.triggered.length}`,
            )
          }
          const trash = await purgeExpiredTrash()
          if (trash.purged.length > 0) {
            console.log(`[trash] workspace=${record.id} purged=${trash.purged.length}`)
          }
        })
      }
    } catch (cause) {
      incCounter('wp_background_tick_errors_total', { task: 'automation' })
      console.warn(
        '[automation] 调度扫描失败:',
        cause instanceof Error ? cause.message : String(cause),
      )
    } finally {
      observeHistogram('wp_background_tick_ms', performance.now() - tickStartedAt, {
        task: 'automation',
      })
    }
  }
  automationTimer = setInterval(() => void runAutomationTick(), automationIntervalMs)
  automationTimer.unref?.()
}

// Webhook 投递重试调度器（单实例进程内；多实例部署需 leader 锁或后续队列化）。
const webhookRetryIntervalMs = (() => {
  const raw = process.env.WORKING_PLANE_WEBHOOK_RETRY_INTERVAL_MS?.trim()
  const parsed = raw ? Number.parseInt(raw, 10) : 5_000
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 0
})()
let webhookRetryTimer: NodeJS.Timeout | null = null
if (webhookRetryIntervalMs > 0) {
  const runWebhookRetryTick = async (): Promise<void> => {
    const tickStartedAt = performance.now()
    try {
      const workspaceRecords = await listAllWorkspaces()
      for (const record of workspaceRecords) {
        await runWithWorkspace(runtimeOf(record), async () => {
          const result = await tickWebhookRetries()
          if (result.attempted > 0) {
            console.log(
              `[webhook] workspace=${record.id} attempted=${result.attempted} succeeded=${result.succeeded} failed=${result.failed}`,
            )
          }
        })
      }
    } catch (cause) {
      incCounter('wp_background_tick_errors_total', { task: 'webhook_retry' })
      console.warn(
        '[webhook] 重试扫描失败:',
        cause instanceof Error ? cause.message : String(cause),
      )
    } finally {
      observeHistogram('wp_background_tick_ms', performance.now() - tickStartedAt, {
        task: 'webhook_retry',
      })
    }
  }
  webhookRetryTimer = setInterval(() => void runWebhookRetryTick(), webhookRetryIntervalMs)
  webhookRetryTimer.unref?.()
}

const auditForwardIntervalMs = (() => {
  const raw = process.env.WORKING_PLANE_AUDIT_FORWARD_INTERVAL_MS?.trim()
  const parsed = raw ? Number.parseInt(raw, 10) : 30_000
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 0
})()
let auditForwardTimer: NodeJS.Timeout | null = null
if (auditForwardIntervalMs > 0) {
  const runAuditForwardTick = async (): Promise<void> => {
    const startedAt = performance.now()
    try {
      const workspaceRecords = await listAllWorkspaces()
      for (const record of workspaceRecords) {
        await runWithWorkspace(runtimeOf(record), async () => {
          const result = await tickAuditForwarders()
          if (result.attempted > 0) {
            console.log(
              `[audit-forward] workspace=${record.id} attempted=${result.attempted} succeeded=${result.succeeded} failed=${result.failed}`,
            )
          }
        })
      }
    } catch (cause) {
      incCounter('wp_background_tick_errors_total', { task: 'audit_forward' })
      console.warn(
        '[audit-forward] 扫描失败:',
        cause instanceof Error ? cause.message : String(cause),
      )
    } finally {
      observeHistogram('wp_background_tick_ms', performance.now() - startedAt, {
        task: 'audit_forward',
      })
    }
  }
  auditForwardTimer = setInterval(() => void runAuditForwardTick(), auditForwardIntervalMs)
  auditForwardTimer.unref?.()
}

const emailOutboxIntervalMs = (() => {
  const raw = process.env.WORKING_PLANE_EMAIL_OUTBOX_INTERVAL_MS?.trim()
  const parsed = raw ? Number.parseInt(raw, 10) : 30_000
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 0
})()
let emailOutboxTimer: NodeJS.Timeout | null = null
if (emailOutboxIntervalMs > 0) {
  const runEmailOutboxTick = async (): Promise<void> => {
    const startedAt = performance.now()
    try {
      const workspaceRecords = await listAllWorkspaces()
      for (const record of workspaceRecords) {
        await runWithWorkspace(runtimeOf(record), async () => {
          const result = await flushEmailOutbox()
          if (result.emails > 0) {
            console.log(
              `[email-outbox] workspace=${record.id} emails=${result.emails} sent=${result.sent} failed=${result.failed} skipped=${result.skipped}`,
            )
          }
        })
      }
    } catch (cause) {
      incCounter('wp_background_tick_errors_total', { task: 'email_outbox' })
      console.warn(
        '[email-outbox] 发送扫描失败:',
        cause instanceof Error ? cause.message : String(cause),
      )
    } finally {
      observeHistogram('wp_background_tick_ms', performance.now() - startedAt, {
        task: 'email_outbox',
      })
    }
  }
  emailOutboxTimer = setInterval(() => void runEmailOutboxTick(), emailOutboxIntervalMs)
  emailOutboxTimer.unref?.()
}

const metricsSampleIntervalMs = (() => {
  const raw = process.env.WORKING_PLANE_METRICS_INTERVAL_MS?.trim()
  const parsed = raw ? Number.parseInt(raw, 10) : 5_000
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 5_000
})()
const metricsSampleTimer = setInterval(() => {
  const startedAt = performance.now()
  setImmediate(() => {
    setGauge('wp_event_loop_lag_ms', performance.now() - startedAt)
    const memory = process.memoryUsage()
    setGauge('wp_process_memory_rss_bytes', memory.rss)
    setGauge('wp_process_heap_used_bytes', memory.heapUsed)
    setGauge('wp_process_uptime_seconds', process.uptime())
  })
}, metricsSampleIntervalMs)
metricsSampleTimer.unref?.()

let shuttingDown = false
const shutdown = async (): Promise<void> => {
  if (metricsSampleTimer !== undefined) clearInterval(metricsSampleTimer)
  if (auditForwardTimer !== null) clearInterval(auditForwardTimer)
  if (emailOutboxTimer !== null) clearInterval(emailOutboxTimer)
  if (shuttingDown) return
  shuttingDown = true
  if (automationTimer !== null) clearInterval(automationTimer)
  if (webhookRetryTimer !== null) clearInterval(webhookRetryTimer)
  await wsCleanup.dispose()
  for (const client of wsServer.clients) client.terminate()
  await new Promise<void>((resolve) => httpServer.close(() => resolve()))
  await closePubSub()
  await server.stop()
  process.exit(0)
}

process.once('SIGINT', () => void shutdown())
process.once('SIGTERM', () => void shutdown())
