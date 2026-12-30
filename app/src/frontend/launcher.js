/*
 * Working Plane 桌面壳启动页（tinyjs 本地前端页面）。
 *
 * 首次打开：显示服务端地址输入框（预填默认地址），用户确认后探测可达性、
 * 保存到 tiny.store 并跳转到远程 Working Plane 页面。
 * 再次打开：自动读取已保存地址并连接；不可达（如端口变化、Tailscale 未启动、服务端 502）时
 * 回到本页并保留错误提示，用户可重新输入 Tailscale 链接和端口。
 *
 * 本页是 tinyjs 自带页面（file:// 源），tinyjs.json 的 "api".origins 仅对
 * file://* 放行；跳转到远程页面后，远程源被 api 门禁禁止调用 backend API。
 * 本页只使用：
 * - tiny.store.get / set：保存 / 读取服务端地址（tinyjs 应用存储）；
 * - api.probe：由 backend 探测服务端根地址可达性；
 * - api.bootstrap：读取默认地址。
 */
;(function () {
  var STORAGE_KEY = 'workingPlaneServerUrl'
  var FALLBACK_DEFAULT_SERVER_URL = 'https://m1pro-32-512.tailb66df7.ts.net:8443/'
  var DEFAULT_SERVER_URL = FALLBACK_DEFAULT_SERVER_URL
  var PROBE_TIMEOUT_MS = 6000

  var form = document.getElementById('wp-form')
  var input = document.getElementById('server-url')
  var daemonTokenInput = document.getElementById('daemon-token')
  var daemonEnabledInput = document.getElementById('daemon-enabled')
  var daemonStatusEl = document.getElementById('daemon-status')
  var connectBtn = document.getElementById('connect-btn')
  var resetBtn = document.getElementById('reset-btn')
  var runtimeBtn = document.getElementById('runtime-btn')
  var skipBtn = document.getElementById('skip-btn')
  var statusEl = document.getElementById('status')
  var initialDaemonEnabled = true

  /** 更新状态文案与样式（info / error / ok）。 */
  function setStatus(message, kind) {
    statusEl.textContent = message
    if (kind) statusEl.dataset.kind = kind
    else delete statusEl.dataset.kind
  }

  /** 规范化用户输入的服务端地址；非法时抛出带中文说明的错误。 */
  function normalizeServerUrl(raw) {
    var value = String(raw || '')
      .trim()
      .replace(/[\s\u200B-\u200D\uFEFF]+/g, '')
    if (value.length === 0) throw new Error('请输入服务端地址（Tailscale 链接和端口）')
    if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(value)) {
      value = 'https://' + value
    }
    // 使用 anchor 解析（不依赖 URL 构造函数，兼容不同 WebView 实现）。
    var anchor = document.createElement('a')
    anchor.href = value
    var protocol = String(anchor.protocol || '').toLowerCase()
    if (protocol !== 'https:' && protocol !== 'http:') {
      throw new Error('仅支持 http:// 或 https:// 地址')
    }
    if (!anchor.hostname) {
      throw new Error('地址缺少主机名 / Tailscale 域名')
    }
    if (anchor.href.indexOf(protocol + '//') !== 0) {
      throw new Error('地址格式不正确，请输入如 https://your-host.ts.net:8443/ 的地址')
    }
    return anchor.href
  }

  /** 把异常 / 原生错误对象格式化为可读信息。 */
  function formatError(cause) {
    if (cause && typeof cause === 'object') {
      var code = typeof cause.code === 'string' && cause.code ? cause.code : ''
      var message = typeof cause.message === 'string' && cause.message ? cause.message : ''
      if (code && message) return message + ' (' + code + ')'
      if (message) return message
      if (code) return code
    }
    return cause instanceof Error ? cause.message : String(cause || '未知错误')
  }

  /** 读取已保存的服务端地址；首次打开或读取失败返回 null。 */
  async function readSavedUrl() {
    try {
      var data = await tiny.store.get(STORAGE_KEY)
      if (typeof data === 'string' && data.trim().length > 0) return data.trim()
    } catch {
      /* 首次打开没有记录，或 store 不可用 */
    }
    return null
  }

  /** 保存服务端地址到 tinyjs 应用存储（跨启动保留）。 */
  async function saveUrl(url) {
    try {
      await tiny.store.set(STORAGE_KEY, url)
      return true
    } catch (cause) {
      console.warn('[working-plane] 保存服务端地址失败：', cause)
      return false
    }
  }

  /** 通过 backend probe 探测服务端根地址，避免 502 白屏。 */
  async function probeServer(url) {
    try {
      return await tiny.api.call('probe', { url: url, timeoutMs: PROBE_TIMEOUT_MS })
    } catch (cause) {
      throw new Error(formatError(cause))
    }
  }

  function setBusy(busy) {
    input.disabled = busy
    if (daemonTokenInput) daemonTokenInput.disabled = busy
    if (daemonEnabledInput) daemonEnabledInput.disabled = busy
    connectBtn.disabled = busy
    resetBtn.disabled = busy
    skipBtn.disabled = busy
    connectBtn.textContent = busy ? '正在连接…' : '连接并进入'
  }

  function setDaemonStatus(message, kind) {
    if (!daemonStatusEl) return
    daemonStatusEl.textContent = message || ''
    if (kind) daemonStatusEl.dataset.kind = kind
    else delete daemonStatusEl.dataset.kind
  }

  function describeDaemon(info) {
    if (!info) return
    if (daemonEnabledInput) {
      daemonEnabledInput.checked = info.enabled !== false
      initialDaemonEnabled = daemonEnabledInput.checked
    }
    if (info.configured) {
      var source = info.tokenSource === 'keychain' ? '系统钥匙串' : '~/.workingplane-daemon/config.json'
      var onlineCount = Array.isArray(info.serverRuntimes)
        ? info.serverRuntimes.filter(function (rt) {
            return rt && rt.online
          }).length
        : 0
      setDaemonStatus(
        '本地 daemon：已配置（Token 来源：' + source + '），将随桌面 App 自动启动' +
          (info.enabled === false ? '（当前已关闭自动启动）' : '') +
          (onlineCount > 0 ? '；服务端已看到 ' + onlineCount + ' 个在线 Runtime' : '') +
          '。',
        info.enabled === false ? 'info' : 'ok',
      )
    } else {
      setDaemonStatus(
        '本地 daemon：尚未配置 Token（可选）。可在上方填写 wp_daemon_...，或终端执行 daemon login 后重新打开 App。',
        'info',
      )
    }
  }

  /** 探测并跳转；auto=true 表示启动时自动尝试已保存地址（不重新写入 storage）。 */
  async function attemptConnect(raw, options) {
    options = options || {}
    var url
    try {
      url = normalizeServerUrl(raw)
    } catch (cause) {
      setStatus(formatError(cause), 'error')
      input.focus()
      input.select()
      return
    }
    input.value = url
    skipBtn.hidden = true
    setBusy(true)
    setStatus((options.auto ? '正在连接已保存的地址：' : '正在连接：') + url, 'info')
    try {
      await probeServer(url)
    } catch (cause) {
      setBusy(false)
      skipBtn.hidden = false
      skipBtn.dataset.url = url
      setStatus(
        '无法连接：' +
          formatError(cause) +
          '。请确认服务端已启动、Tailscale 已连接，以及地址中的域名和端口是否正确，然后重试（或修改地址）。',
        'error',
      )
      input.focus()
      input.select()
      return
    }
    if (options.save !== false) {
      var saved = await saveUrl(url)
      if (!saved) {
        setStatus('连接成功，但保存地址失败（下次启动需重新输入）。正在打开 ' + url + ' …', 'info')
        window.setTimeout(function () {
          location.replace(url)
        }, 600)
        return
      }
    }
    if (options.save !== false) {
      var tokenValue = daemonTokenInput ? daemonTokenInput.value.trim() : ''
      var enabledValue = daemonEnabledInput ? daemonEnabledInput.checked === true : true
      if (tokenValue.length > 0 || enabledValue !== initialDaemonEnabled) {
        try {
          var nextDaemon = await tiny.api.call('configureDaemon', {
            token: tokenValue,
            serverUrl: url,
            enabled: enabledValue,
          })
          describeDaemon(nextDaemon)
          if (daemonTokenInput) daemonTokenInput.value = ''
        } catch (cause) {
          setBusy(false)
          setStatus('本地 daemon 配置失败：' + formatError(cause), 'error')
          return
        }
      }
    }
    setStatus('连接成功，正在打开 ' + url + ' …', 'ok')
    location.replace(url)
  }

  form.addEventListener('submit', function (event) {
    event.preventDefault()
    void attemptConnect(input.value, { save: true })
  })

  resetBtn.addEventListener('click', function () {
    if (input.disabled) return
    input.value = DEFAULT_SERVER_URL
    skipBtn.hidden = true
    setStatus('已填入默认地址；如需修改端口或域名可直接编辑后点击「连接并进入」。', 'info')
    input.focus()
  })

  if (runtimeBtn) {
    runtimeBtn.addEventListener('click', function () {
      void tiny.api.call('openRuntimeWindow').catch(function (cause) {
        setStatus('打开 Runtime 管理窗口失败：' + formatError(cause), 'error')
      })
    })
  }

  skipBtn.addEventListener('click', async function () {
    var url = skipBtn.dataset.url
    if (!url || input.disabled) return
    await saveUrl(url)
    setStatus('正在直接打开 ' + url + ' …', 'info')
    location.replace(url)
  })

  async function boot() {
    try {
      var info = await tiny.api.call('bootstrap')
      if (info && typeof info.defaultUrl === 'string' && info.defaultUrl.trim().length > 0) {
        DEFAULT_SERVER_URL = info.defaultUrl.trim()
      }
      if (info && info.daemon) describeDaemon(info.daemon)
    } catch {
      /* 保持内置默认地址 */
    }
    var params = new URLSearchParams(location.search)
    var forceEdit = params.get('edit') === '1'
    var saved = await readSavedUrl()
    input.value = saved || DEFAULT_SERVER_URL
    if (saved && !forceEdit) {
      await attemptConnect(saved, { save: false, auto: true })
      return
    }
    if (saved && forceEdit) {
      setStatus('请检查并修改服务端地址（Tailscale 链接和端口），然后点击「连接并进入」重新连接。', 'info')
    } else {
      setStatus('首次使用：请确认服务端地址（含端口）后点击「连接并进入」，保存后下次会自动连接。', 'info')
    }
    input.focus()
    input.select()
  }

  void boot()
})()
