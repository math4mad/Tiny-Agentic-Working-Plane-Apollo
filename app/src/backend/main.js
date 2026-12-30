// Working Plane desktop shell backend (tinyjs / txiki.js).
//
// The desktop app is a thin wrapper around the remote Working Plane web app:
// the local launcher page (src/frontend) asks for a server address, probes it
// through this backend, stores it with tiny.store and then navigates the main
// window to that origin. Once on the remote origin the "api" gate in
// tinyjs.json denies every call — the Working Plane page keeps working through
// ordinary GraphQL HTTP / WebSocket, cookies and uploads.
//
// The backend also manages the bundled local CLI daemon sidecar
// (`executables/working-plane-daemon`): it reads the daemon token from the
// system keychain (or `~/.workingplane-daemon/config.json` written by
// `pnpm daemon:dev -- login`), starts the daemon with the app, and stops it
// on quit. The remote page never needs access to backend APIs.

const DEFAULT_SERVER_URL = 'https://m1pro-32-512.tailb66df7.ts.net:8443/'
const SERVER_URL_KEY = 'workingPlaneServerUrl'
const DAEMON_ENABLED_KEY = 'workingPlaneDaemonEnabled'
const DAEMON_TOKEN_SECRET_KEY = 'workingPlaneDaemonToken'
const DAEMON_MAX_CONCURRENT_KEY = 'workingPlaneDaemonMaxConcurrent'
const DAEMON_DEFAULT_MAX_CONCURRENT = 2
const DAEMON_EXE_NAME = 'working-plane-daemon'
const DAEMON_CONFIG_REL = '/.workingplane-daemon/config.json'
const PROBE_TIMEOUT_MS = 6000
const DAEMON_LOG_LIMIT = 80

const decoder = new TextDecoder()
let currentApp = null
let daemonProc = null
let daemonWait = null
let daemonStopRequested = false
let daemonLogs = []

function daemonLog(line) {
  const text = String(line ?? '').trim()
  if (!text) return
  const stamped = new Date().toISOString().slice(11, 19) + ' ' + text
  daemonLogs = [...daemonLogs.slice(-(DAEMON_LOG_LIMIT - 1)), stamped]
  console.log('[daemon]', text)
}

async function readTextFile(path) {
  const bytes = await tjs.readFile(path)
  return decoder.decode(bytes)
}

async function fileExists(path) {
  try {
    await tjs.stat(path)
    return true
  } catch {
    return false
  }
}

async function readDaemonConfigFile() {
  const path = tjs.homeDir + DAEMON_CONFIG_REL
  try {
    const parsed = JSON.parse(await readTextFile(path))
    if (parsed && typeof parsed === 'object') return parsed
  } catch {
    /* no config file or invalid JSON */
  }
  return null
}

async function storedDaemonToken(app) {
  try {
    const value = await app.secrets.get(DAEMON_TOKEN_SECRET_KEY)
    if (typeof value === 'string' && value.trim().length > 0) return value.trim()
  } catch {
    /* keychain unavailable/denied: fall through */
  }
  return null
}

async function isDaemonEnabled(app) {
  try {
    const value = await app.store.get(DAEMON_ENABLED_KEY)
    return value !== false
  } catch {
    return true
  }
}

function isDaemonTokenValid(token) {
  return typeof token === 'string' && /^wp_daemon_[A-Za-z0-9_-]{16,}$/.test(token.trim())
}

/** 解析 daemon 可执行文件、服务端地址与 Token（不返回 Token 给页面）。 */
async function resolveDaemonTarget(app) {
  let exePath = null
  try {
    const paths = await app.paths()
    const dir = paths && paths.executables ? String(paths.executables) : null
    const name = tjs.env.OS === 'Windows_NT' ? DAEMON_EXE_NAME + '.exe' : DAEMON_EXE_NAME
    if (dir) {
      const candidate = dir.replace(/\/+$/, '') + '/' + name
      if (await fileExists(candidate)) exePath = candidate
    }
  } catch {
    exePath = null
  }

  let serverUrl = DEFAULT_SERVER_URL
  try {
    const saved = await app.store.get(SERVER_URL_KEY)
    if (typeof saved === 'string' && saved.trim().length > 0) serverUrl = saved.trim()
  } catch {
    /* keep default */
  }
  const configFile = await readDaemonConfigFile()
  if (configFile && typeof configFile.serverUrl === 'string' && configFile.serverUrl.trim().length > 0) {
    // Prefer the address the desktop app actually connected to; fall back only when unset.
    const saved = await app.store.get(SERVER_URL_KEY).catch(() => null)
    if (typeof saved !== 'string' || saved.trim().length === 0) {
      serverUrl = configFile.serverUrl.trim()
    }
  }
  const secretToken = await storedDaemonToken(app)
  const configToken =
    configFile && typeof configFile.token === 'string' ? configFile.token.trim() : ''
  const token = secretToken || configToken
  const tokenSource = secretToken ? 'keychain' : configToken ? 'config' : null
  const enabled = await isDaemonEnabled(app)
  let maxConcurrent = DAEMON_DEFAULT_MAX_CONCURRENT
  try {
    const storedMax = await app.store.get(DAEMON_MAX_CONCURRENT_KEY)
    if (typeof storedMax === 'number' && Number.isFinite(storedMax)) {
      maxConcurrent = Math.min(10, Math.max(1, Math.trunc(storedMax)))
    } else if (configFile && typeof configFile.maxConcurrent === 'number') {
      maxConcurrent = Math.min(10, Math.max(1, Math.trunc(configFile.maxConcurrent)))
    }
  } catch {
    /* default */
  }
  return {
    exePath,
    serverUrl,
    token,
    tokenSource,
    enabled,
    maxConcurrent,
    configured: isDaemonTokenValid(token),
  }
}

/** 使用 daemon Token 读取服务端 Runtime 列表（用于 App 内显示 Runtime 状态）。 */
async function fetchServerRuntimes(serverUrl, token) {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 2500)
  try {
    const response = await fetch(serverUrl.replace(/\/+$/, '') + '/graphql', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: 'Bearer ' + token,
      },
      body: JSON.stringify({
        query:
          '{ localRuntimes { id name os arch online activeRunCount lastHeartbeatAt tools { tool version available } } }',
      }),
      signal: controller.signal,
    })
    const text = await response.text()
    let parsed = null
    try {
      parsed = JSON.parse(text)
    } catch {
      parsed = null
    }
    if (parsed && Array.isArray(parsed.errors) && parsed.errors.length > 0) {
      return {
        serverRuntimes: [],
        serverError: String(parsed.errors[0].message ?? 'GraphQL 错误'),
      }
    }
    const list = parsed && parsed.data && Array.isArray(parsed.data.localRuntimes)
      ? parsed.data.localRuntimes
      : []
    return { serverRuntimes: list, serverError: null }
  } catch (cause) {
    const message = cause && cause.name === 'AbortError' ? '连接服务端超时' : (cause instanceof Error ? cause.message : String(cause))
    return { serverRuntimes: [], serverError: message }
  } finally {
    clearTimeout(timer)
  }
}

async function describeDaemon(app) {
  const target = await resolveDaemonTarget(app)
  let runtimeState = { serverRuntimes: [], serverError: null }
  if (target.configured) {
    runtimeState = await fetchServerRuntimes(target.serverUrl, target.token)
  }
  return {
    enabled: target.enabled,
    configured: target.configured,
    tokenSource: target.tokenSource,
    running: daemonProc !== null,
    exeAvailable: target.exePath !== null,
    serverUrl: target.serverUrl,
    maxConcurrent: target.maxConcurrent,
    serverRuntimes: runtimeState.serverRuntimes,
    serverError: runtimeState.serverError,
    logs: daemonLogs.slice(-20),
  }
}

function pumpStream(stream, prefix) {
  if (!stream) return
  void (async () => {
    try {
      const reader = stream.getReader()
      let pending = ''
      for (;;) {
        const { value, done } = await reader.read()
        if (done) break
        if (value) pending += decoder.decode(value, { stream: true })
        const lines = pending.split('\n')
        pending = lines.pop() ?? ''
        for (const line of lines) {
          const text = line.trim()
          if (text) daemonLog(prefix + text)
        }
      }
      const tail = pending.trim()
      if (tail) daemonLog(prefix + tail)
    } catch {
      /* stream closed */
    }
  })()
}

async function spawnDaemon(app, { force = false } = {}) {
  if (daemonProc !== null) return true
  const target = await resolveDaemonTarget(app)
  if (!force && !target.enabled) {
    daemonLog('自动启动已关闭')
    return false
  }
  if (!target.exePath) {
    daemonLog('未找到 executables/working-plane-daemon，跳过自动启动（请先执行 pnpm run build:daemon）')
    return false
  }
  if (!target.configured) {
    daemonLog('尚未配置 daemon Token（可在启动页填写，或终端执行 daemon login）')
    return false
  }
  const env = {
    ...tjs.env,
    WORKING_PLANE_DAEMON_TOKEN: target.token,
    WORKING_PLANE_SERVER_URL: target.serverUrl,
  }
  try {
    const proc = tjs.spawn(
      [
        target.exePath,
        'start',
        '--server',
        target.serverUrl,
        '--max-concurrent',
        String(target.maxConcurrent),
      ],
      {
        stdin: 'ignore',
        stdout: 'pipe',
        stderr: 'pipe',
        env,
      },
    )
    daemonProc = proc
    daemonStopRequested = false
    daemonLog(
      '已启动本地 daemon：' +
        target.serverUrl +
        '（token 来源：' +
        target.tokenSource +
        '，并发上限 ' +
        target.maxConcurrent +
        '）',
    )
    pumpStream(proc.stdout, '')
    pumpStream(proc.stderr, '[stderr] ')
    daemonWait = Promise.resolve(proc.wait())
      .then((status) => {
        if (daemonProc === proc) {
          daemonProc = null
          daemonWait = null
        }
        if (!daemonStopRequested) {
          daemonLog('daemon 退出：' + JSON.stringify(status ?? null))
        } else {
          daemonLog('daemon 已停止')
        }
      })
      .catch((cause) => {
        if (daemonProc === proc) {
          daemonProc = null
          daemonWait = null
        }
        daemonLog('daemon 等待失败：' + (cause instanceof Error ? cause.message : String(cause)))
      })
    return true
  } catch (cause) {
    daemonLog('启动 daemon 失败：' + (cause instanceof Error ? cause.message : String(cause)))
    daemonProc = null
    daemonWait = null
    return false
  }
}

async function stopDaemon(timeoutMs = 1800) {
  const proc = daemonProc
  if (!proc) return
  daemonStopRequested = true
  try {
    proc.kill()
  } catch {
    /* already exited */
  }
  const wait = daemonWait
  await Promise.race([
    wait ?? Promise.resolve(),
    new Promise((resolve) => {
      setTimeout(resolve, timeoutMs)
    }),
  ])
  if (daemonProc === proc) {
    // 超时后强制杀掉并清理引用（应用退出时进程会被系统回收）。
    try {
      proc.kill()
    } catch {
      /* ignore */
    }
    daemonProc = null
    daemonWait = null
  }
}

async function startDaemonIfConfigured(app) {
  if (daemonProc !== null) return
  await spawnDaemon(app)
}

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
  /** Launcher bootstrap: default address + local daemon configuration summary. */
  bootstrap: async () => {
    const app = currentApp
    if (!app) return { defaultUrl: DEFAULT_SERVER_URL, daemon: null }
    return { defaultUrl: DEFAULT_SERVER_URL, daemon: await describeDaemon(app) }
  },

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

  /** Current local daemon summary (no token exposed). */
  daemonStatus: async () => {
    const app = currentApp
    if (!app) return { enabled: true, configured: false, running: false, logs: [] }
    return await describeDaemon(app)
  },

  /** Manually start the daemon (even when auto-start is disabled). */
  startDaemon: async () => {
    const app = currentApp
    if (!app) throw new Error('桌面应用尚未初始化')
    await stopDaemon()
    await spawnDaemon(app, { force: true })
    return await describeDaemon(app)
  },

  /** Stop the daemon spawned by this App. */
  stopDaemon: async () => {
    const app = currentApp
    if (!app) throw new Error('桌面应用尚未初始化')
    await stopDaemon()
    return await describeDaemon(app)
  },

  /** Restart the daemon with current config. */
  restartDaemon: async () => {
    const app = currentApp
    if (!app) throw new Error('桌面应用尚未初始化')
    await stopDaemon()
    await spawnDaemon(app, { force: true })
    return await describeDaemon(app)
  },

  /** Open the local Runtime management window. */
  openRuntimeWindow: async () => {
    const app = currentApp
    if (!app) throw new Error('桌面应用尚未初始化')
    openRuntimeWindow(app)
    return true
  },

  /**
   * Save launcher daemon settings and restart the sidecar if needed.
   * Token is optional (empty reuses existing keychain/config token).
   */
  configureDaemon: async ({ token, serverUrl, enabled, maxConcurrent } = {}) => {
    const app = currentApp
    if (!app) throw new Error('桌面应用尚未初始化')
    const cleanToken = typeof token === 'string' ? token.trim() : ''
    if (cleanToken.length > 0) {
      if (!isDaemonTokenValid(cleanToken)) {
        throw new Error('Daemon Token 格式不正确（应以 wp_daemon_ 开头）')
      }
      try {
        await app.secrets.set(DAEMON_TOKEN_SECRET_KEY, cleanToken)
      } catch (cause) {
        throw new Error(
          '保存 Daemon Token 到系统钥匙串失败：' +
            (cause instanceof Error ? cause.message : String(cause)),
        )
      }
    }
    if (typeof serverUrl === 'string' && serverUrl.trim().length > 0) {
      const normalized = parseServerUrl(serverUrl)
      await app.store.set(SERVER_URL_KEY, normalized)
    }
    if (typeof enabled === 'boolean') {
      await app.store.set(DAEMON_ENABLED_KEY, enabled)
    }
    if (maxConcurrent !== undefined && maxConcurrent !== null) {
      const parsed = Number(maxConcurrent)
      if (!Number.isFinite(parsed) || parsed < 1 || parsed > 10) {
        throw new Error('并发上限必须为 1–10 的整数')
      }
      await app.store.set(DAEMON_MAX_CONCURRENT_KEY, Math.trunc(parsed))
    }
    await stopDaemon()
    const target = await resolveDaemonTarget(app)
    if (target.enabled) {
      await spawnDaemon(app)
    } else {
      daemonLog('已关闭随 App 自动启动本地 daemon')
    }
    return await describeDaemon(app)
  },
}

function openRuntimeWindow(app) {
  try {
    app.win.open('runtime', {
      page: 'runtime.html',
      title: 'Working Plane · 本地 Runtime',
      size: '780x700',
      minSize: '620x520',
    })
  } catch (cause) {
    daemonLog('打开 Runtime 管理窗口失败：' + (cause instanceof Error ? cause.message : String(cause)))
  }
}

/** 菜单项：本地 Runtime 管理窗口。 */
export function onMenu(id, app) {
  if (id === 'wp-runtime') openRuntimeWindow(app)
}

export function init(app) {
  currentApp = app
  // Match the previous desktop shell window: 1440x900, min 1024x720.
  app.win.setMinSize(1024, 720)
  try {
    app.menu.set([
      {
        title: 'Runtime',
        items: [{ id: 'wp-runtime', label: '本地 Runtime…', key: 'r' }],
      },
    ])
  } catch (cause) {
    console.log('[daemon] 设置菜单失败:', cause instanceof Error ? cause.message : String(cause))
  }
  void startDaemonIfConfigured(app).catch((cause) => {
    console.log('[daemon] init 启动失败:', cause instanceof Error ? cause.message : String(cause))
  })
}

export async function onQuit(app) {
  currentApp = app ?? currentApp
  await stopDaemon(1800)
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
