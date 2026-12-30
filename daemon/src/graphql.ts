/** 极简 GraphQL HTTP 客户端（Node 内置 fetch，无额外依赖）。 */
export interface GraphqlClientOptions {
  serverUrl: string
  token: string
  workspaceId?: string | null
}

interface GraphqlResponse<T> {
  data?: T
  errors?: Array<{ message?: string; extensions?: Record<string, unknown> }>
}

export class GraphqlError extends Error {
  readonly extensions?: Record<string, unknown>
  constructor(message: string, extensions?: Record<string, unknown>) {
    super(message)
    this.name = 'GraphqlError'
    this.extensions = extensions
  }
}

export class GraphqlClient {
  private readonly endpoint: string
  private readonly token: string
  private readonly workspaceId: string | null

  constructor(options: GraphqlClientOptions) {
    this.endpoint = `${options.serverUrl.replace(/\/+$/, '')}/graphql`
    this.token = options.token
    this.workspaceId = options.workspaceId ?? null
  }

  async request<T>(query: string, variables: Record<string, unknown> = {}): Promise<T> {
    const headers: Record<string, string> = {
      'content-type': 'application/json',
      authorization: `Bearer ${this.token}`,
    }
    if (this.workspaceId) headers['x-working-plane-workspace'] = this.workspaceId
    let response: Response
    try {
      response = await fetch(this.endpoint, {
        method: 'POST',
        headers,
        body: JSON.stringify({ query, variables }),
      })
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : String(cause)
      throw new GraphqlError(`无法连接服务端 ${this.endpoint}：${message}`)
    }
    const text = await response.text()
    let parsed: GraphqlResponse<T>
    try {
      parsed = JSON.parse(text) as GraphqlResponse<T>
    } catch {
      throw new GraphqlError(`服务端返回非 JSON（HTTP ${response.status}）：${text.slice(0, 200)}`)
    }
    if (Array.isArray(parsed.errors) && parsed.errors.length > 0) {
      const first = parsed.errors[0]
      throw new GraphqlError(first?.message ?? 'GraphQL 请求失败', first?.extensions)
    }
    if (!response.ok) {
      throw new GraphqlError(`GraphQL HTTP ${response.status}`)
    }
    if (parsed.data === undefined) throw new GraphqlError('GraphQL 响应缺少 data')
    return parsed.data
  }
}
