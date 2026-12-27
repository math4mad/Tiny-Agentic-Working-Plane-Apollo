// Working Plane desktop shell backend (tinyjs / txiki.js).
//
// The desktop app is a thin wrapper around the remote Working Plane web app:
// the local launcher page (src/frontend) asks for a server address, probes it
// through this backend, stores it with tiny.store and then navigates the main
// window to that origin. Once on the remote origin the "api" gate in
// tinyjs.json denies every call — the Working Plane page keeps working through
// ordinary GraphQL HTTP / WebSocket, cookies and uploads.
//
// Default server URL shown by the launcher on first run. Edit this value (or
// type another address in the launcher) to point the app at a different
// Working Plane deployment.

const DEFAULT_SERVER_URL = 'https://m1pro-32-512.tailb66df7.ts.net:8443/'
const SERVER_URL_KEY = 'workingPlaneServerUrl'
const PROBE_TIMEOUT_MS = 6000

/** Parse a server address; only http(s) URLs with a hostname are accepted. */
function parseServerUrl(raw) {
  let value = String(raw ?? '')
    .trim()
    .replace(/[\s\u200b-\u200d\ufeff]+/g, '')
  if (!value) throw new Error('请输入服务端地址（Tailscale 链接和端口）')
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(value)) value = 'https://' + value
  let parsed
  try {
    parsed = new URL(value)
  } catch {
    throw new Error('地址格式不正确，请输入如 https://your-host.ts.net:8443/ 的地址')
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw new Error('仅支持 http:// 或 https:// 地址')
  }
  if (!parsed.hostname) throw new Error('地址缺少主机名 / Tailscale 域名')
  return parsed.href
}

/** Origin currently allowed to stay in the main window (set once connected). */
let activeOrigin = null

async function allowedOrigins(app) {
  const origins = new Set()
  try {
    origins.add(new URL(DEFAULT_SERVER_URL).origin)
  } catch {
    /* invalid default URL: ignore */
  }
  if (activeOrigin) origins.add(activeOrigin)
  try {
    const saved = await app.store.get(SERVER_URL_KEY)
    if (typeof saved === 'string' && saved.trim()) origins.add(new URL(saved.trim()).origin)
  } catch {
    /* unreadable or invalid saved URL: ignore */
  }
  return origins
}

export const api = {
  /** Launcher bootstrap: default address shown in the input on first run. */
  bootstrap: async () => ({ defaultUrl: DEFAULT_SERVER_URL }),

  /** Probe the server root before navigating; 2xx/3xx counts as reachable. */
  probe: async ({ url, timeoutMs = PROBE_TIMEOUT_MS } = {}) => {
    const target = parseServerUrl(url)
    const timeout = Number.isFinite(timeoutMs) && timeoutMs > 0 ? timeoutMs : PROBE_TIMEOUT_MS
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), timeout)
    try {
      const response = await fetch(target, {
        method: 'GET',
        redirect: 'follow',
        signal: controller.signal,
      })
      const status = response.status
      if (status < 200 || status > 399) {
        const detail = response.statusText ? ' ' + response.statusText : ''
        throw new Error('服务端返回 HTTP ' + status + detail)
      }
      activeOrigin = new URL(target).origin
      return { url: target, status, statusText: response.statusText }
    } catch (cause) {
      if (cause && cause.name === 'AbortError') throw new Error('连接超时（' + timeout + 'ms）')
      throw cause instanceof Error ? cause : new Error(String(cause))
    } finally {
      clearTimeout(timer)
    }
  },
}

export function init(app) {
  // Match the previous desktop shell window: 1440x900, min 1024x720.
  app.win.setMinSize(1024, 720)
}

// Keep Working Plane pages in-window; hand everything else to the system
// browser (mirrors the old Neutralino "newWindowPolicy": "browser").
export async function onNavigate(info, app) {
  if (info.kind !== 'policy') {
    if (info.kind !== 'start' && info.kind !== 'commit') {
      console.log('[nav]', info.kind, info.url ?? '', info.error ?? '')
    }
    return
  }
  const url = String(info.url ?? '')
  if (/^(https?|file|about|data|blob):/i.test(url)) {
    if (!/^https?:/i.test(url)) return
    let origin = null
    try {
      origin = new URL(url).origin
    } catch {
      /* malformed URL: treat as external */
    }
    const allowed = await allowedOrigins(app)
    if (origin && allowed.has(origin)) return
    console.log('[nav] external', url)
    return 'external'
  }
  if (/^mailto:/i.test(url)) return 'external'
  return 'deny'
}

export function onDownload(info) {
  console.log('[dl]', info.state, info.filename ?? info.url)
}

export function onWindowOpen(info) {
  console.log('[popup]', info.kind ?? info.mode ?? info.action ?? '', info.url ?? '')
}
