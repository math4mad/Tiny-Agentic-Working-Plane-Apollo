/**
 * 服务对外访问地址（供远程 Agent 等场景生成可访问链接）。
 *
 * 通过环境变量 `WORKING_PLANE_PUBLIC_URL` 配置，例如 Tailscale Serve 的
 * `https://<host>.<tailnet>.ts.net:8443`。未配置或不是合法 http(s) URL 时返回 null，
 * 调用方不得回退到 localhost / 127.0.0.1。
 */
export function resolvePublicUrl(): string | null {
  const raw = process.env.WORKING_PLANE_PUBLIC_URL?.trim()
  if (!raw) return null
  try {
    const url = new URL(raw)
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null
    const path = url.pathname.replace(/\/+$/, '')
    return `${url.origin}${path === '/' ? '' : path}`
  } catch {
    return null
  }
}
