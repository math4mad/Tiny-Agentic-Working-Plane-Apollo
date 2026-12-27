/**
 * Agent Session 事件出站 Webhook（可选、best-effort）。
 *
 * 配置环境变量 `WORKING_PLANE_AGENT_SESSION_WEBHOOK_URLS`（逗号分隔的 HTTP(S) URL）后，
 * 任务委派变化与 AgentRun 状态迁移会向这些地址 POST JSON；失败只记录日志，绝不阻断主流程。
 * 不包含模型密钥、Prompt 全文或 Token 明文。
 */
export const AGENT_SESSION_EVENT_HEADER = 'x-working-plane-event'
export const AGENT_SESSION_EVENT = 'agent:session'

export interface AgentSessionWebhookPayload {
  event: typeof AGENT_SESSION_EVENT
  workspaceId: string
  type: 'delegate_changed' | 'run_state_changed'
  at: string
  taskId: string
  delegate: { kind: string; id: string; name: string; modelId: string | null } | null
  run?: {
    runId: string
    role: string
    lifecycleState: string | null
    eventType: string
    reason: string | null
    error: string | null
  }
}

/** 解析当前配置的 Webhook 地址（过滤非法协议与空值）。 */
export function agentSessionWebhookUrls(): string[] {
  const raw = process.env.WORKING_PLANE_AGENT_SESSION_WEBHOOK_URLS?.trim() ?? ''
  if (raw.length === 0) return []
  const urls: string[] = []
  for (const part of raw.split(',')) {
    const candidate = part.trim()
    if (candidate.length === 0) continue
    try {
      const parsed = new URL(candidate)
      if (parsed.protocol === 'http:' || parsed.protocol === 'https:') urls.push(parsed.toString())
    } catch {
      // 忽略非法 URL
    }
  }
  return [...new Set(urls)]
}

/** 发送一次 best-effort 出站事件；每个请求 5 秒超时。 */
export async function emitAgentSessionWebhook(payload: AgentSessionWebhookPayload): Promise<void> {
  const urls = agentSessionWebhookUrls()
  if (urls.length === 0) return
  const body = JSON.stringify(payload)
  await Promise.allSettled(
    urls.map(async (url) => {
      try {
        const response = await fetch(url, {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            [AGENT_SESSION_EVENT_HEADER]: AGENT_SESSION_EVENT,
          },
          body,
          signal: AbortSignal.timeout(5000),
        })
        if (!response.ok) {
          console.warn(
            `[agent] session webhook failed: ${url} responded ${response.status} for task ${payload.taskId}`,
          )
        }
      } catch (cause) {
        console.warn(
          `[agent] session webhook failed: ${url} ${cause instanceof Error ? cause.message : String(cause)}`,
        )
      }
    }),
  )
}
