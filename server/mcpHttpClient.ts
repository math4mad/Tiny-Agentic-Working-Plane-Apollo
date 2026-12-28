/**
 * 最小 MCP Streamable HTTP 客户端（无额外依赖）。
 *
 * 用于服务端 Agent 的外部 MCP connector 桥接（listTools / callTool），
 * 支持 JSON 与 text/event-stream 响应、mcp-session-id 会话头与分页工具列表。
 */
export interface McpRemoteTool {
  name: string
  description: string
  inputSchema: Record<string, unknown>
  annotations?: { readOnlyHint?: boolean; destructiveHint?: boolean; title?: string } | null
}

export interface McpToolCallResult {
  content?: Array<{ type?: string; text?: string; [key: string]: unknown }>
  structuredContent?: unknown
  isError?: boolean
  [key: string]: unknown
}

interface JsonRpcResponse {
  jsonrpc?: string
  id?: number | string | null
  result?: unknown
  error?: { code?: number; message?: string; data?: unknown }
}

const PROTOCOL_VERSION = '2025-03-26'

function parseSseJson(text: string, id: number): unknown {
  // 按 SSE 事件流解析，选择 id 匹配的 JSON-RPC 响应。
  const events = text.split(/\r?\n\r?\n/)
  let fallback: unknown = null
  for (const event of events) {
    const dataLines = event
      .split(/\r?\n/)
      .filter((line) => line.startsWith('data:'))
      .map((line) => line.slice(5).trimStart())
    if (dataLines.length === 0) continue
    const payload = dataLines.join('\n').trim()
    if (payload.length === 0 || payload === '[DONE]') continue
    let parsed: unknown
    try {
      parsed = JSON.parse(payload) as unknown
    } catch {
      continue
    }
    const response = parsed as JsonRpcResponse
    if (response.id === id) return parsed
    if (response.id !== undefined && response.id !== null) fallback = parsed
  }
  return fallback
}

export class McpHttpClient {
  private readonly url: string
  private readonly timeoutMs: number
  private readonly headers: Record<string, string>
  private sessionId: string | null = null
  private nextId = 1
  private initialized = false

  constructor(url: string, options: { timeoutMs?: number; headers?: Record<string, string> } = {}) {
    this.url = url
    this.timeoutMs = options.timeoutMs ?? 15_000
    this.headers = options.headers ?? {}
  }

  private async post(body: unknown, expectResponse: boolean): Promise<{ response: Response; text: string }> {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), this.timeoutMs)
    try {
      const headers: Record<string, string> = {
        'content-type': 'application/json',
        accept: 'application/json, text/event-stream',
        ...this.headers,
      }
      if (this.sessionId !== null) headers['mcp-session-id'] = this.sessionId
      const response = await fetch(this.url, {
        method: 'POST',
        headers,
        body: JSON.stringify(body),
        signal: controller.signal,
      })
      const session = response.headers.get('mcp-session-id')
      if (session !== null && session.length > 0) this.sessionId = session
      const text = expectResponse || response.status !== 202 ? await response.text() : ''
      if (!response.ok && expectResponse) {
        throw new Error(`MCP HTTP ${response.status}: ${text.slice(0, 300)}`)
      }
      return { response, text }
    } catch (cause) {
      if (cause instanceof Error && cause.name === 'AbortError') {
        throw new Error(`MCP 请求超时（${this.timeoutMs}ms）`)
      }
      throw cause
    } finally {
      clearTimeout(timer)
    }
  }

  private async request(method: string, params: Record<string, unknown> = {}): Promise<unknown> {
    const id = this.nextId++
    const { response, text } = await this.post({ jsonrpc: '2.0', id, method, params }, true)
    let payload: unknown = null
    const contentType = response.headers.get('content-type') ?? ''
    if (contentType.includes('text/event-stream')) {
      payload = parseSseJson(text, id)
    } else {
      const trimmed = text.trim()
      payload = trimmed.length === 0 ? null : (JSON.parse(trimmed) as unknown)
    }
    const rpc = payload as JsonRpcResponse | null
    if (rpc === null || typeof rpc !== 'object') {
      throw new Error(`MCP 响应为空（${method}）`)
    }
    if (rpc.error !== undefined && rpc.error !== null) {
      throw new Error(`MCP ${method} 错误：${rpc.error.message ?? 'unknown'}`)
    }
    return rpc.result ?? null
  }

  private async notify(method: string, params: Record<string, unknown> = {}): Promise<void> {
    await this.post({ jsonrpc: '2.0', method, params }, false)
  }

  /** 完成 initialize 握手（只执行一次）。 */
  async initialize(): Promise<void> {
    if (this.initialized) return
    await this.request('initialize', {
      protocolVersion: PROTOCOL_VERSION,
      capabilities: {},
      clientInfo: { name: 'working-plane', version: '1.0.0' },
    })
    try {
      await this.notify('notifications/initialized')
    } catch {
      // 某些简化服务器不接受通知；握手已成功即可继续。
    }
    this.initialized = true
  }

  /** 列出远端工具（自动分页，最多 10 页）。 */
  async listTools(): Promise<McpRemoteTool[]> {
    await this.initialize()
    const tools: McpRemoteTool[] = []
    let cursor: string | undefined
    for (let page = 0; page < 10; page += 1) {
      const result = (await this.request('tools/list', cursor !== undefined ? { cursor } : {})) as {
        tools?: unknown
        nextCursor?: unknown
      } | null
      const rawTools = Array.isArray(result?.tools) ? result.tools : []
      for (const raw of rawTools) {
        if (typeof raw !== 'object' || raw === null) continue
        const item = raw as Record<string, unknown>
        if (typeof item.name !== 'string' || item.name.length === 0) continue
        tools.push({
          name: item.name,
          description: typeof item.description === 'string' ? item.description : '',
          inputSchema:
            typeof item.inputSchema === 'object' && item.inputSchema !== null
              ? (item.inputSchema as Record<string, unknown>)
              : { type: 'object', properties: {} },
          annotations:
            typeof item.annotations === 'object' && item.annotations !== null
              ? (item.annotations as McpRemoteTool['annotations'])
              : null,
        })
      }
      if (typeof result?.nextCursor !== 'string' || result.nextCursor.length === 0) break
      cursor = result.nextCursor
    }
    return tools
  }

  /** 调用远端工具。 */
  async callTool(name: string, args: Record<string, unknown>): Promise<McpToolCallResult> {
    await this.initialize()
    const result = await this.request('tools/call', { name, arguments: args })
    if (typeof result !== 'object' || result === null) return {}
    return result as McpToolCallResult
  }
}

/** 把 MCP tools/call 结果转为文本（供 Mastra 工具 / 运行输出）。 */
export function formatMcpToolResult(result: McpToolCallResult): string {
  if (Array.isArray(result.content)) {
    const parts = result.content
      .map((item) => {
        if (typeof item?.text === 'string') return item.text
        if (typeof item?.type === 'string') return `[${item.type}] ${JSON.stringify(item)}`
        return ''
      })
      .filter((part) => part.length > 0)
    if (parts.length > 0) return parts.join('\n')
  }
  if (result.structuredContent !== undefined) {
    return JSON.stringify(result.structuredContent)
  }
  return JSON.stringify(result)
}
