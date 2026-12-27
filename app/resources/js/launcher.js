/*
 * Working Plane 桌面壳启动页（本地资源，由 Neutralino 内置静态服务器提供）。
 *
 * 首次打开：显示服务端地址输入框（预填默认 Tailscale 地址），用户确认后探测可达性、
 * 保存到 Neutralino storage 并跳转到远程 Working Plane 页面。
 * 再次打开：自动读取已保存地址并连接；不可达（如端口变化、Tailscale 未启动、服务端 502）时
 * 回到本页并保留错误提示，用户可重新输入 Tailscale 链接和端口。
 *
 * 本页只使用最小 native API（nativeAllowList）：
 * - storage.getData / storage.setData：保存/读取服务端地址；
 * - net.get：在跳转前探测服务端可达性（可区分 502 等 HTTP 状态）。
 * 跳转到远程页面后，远程页面无法使用 native API（框架安全限制）。
 */
;(function () {
  var STORAGE_KEY = 'workingPlaneServerUrl'
  var DEFAULT_SERVER_URL =
    typeof NL_WORKING_PLANE_DEFAULT_URL === 'string' && NL_WORKING_PLANE_DEFAULT_URL.trim().length > 0
      ? NL_WORKING_PLANE_DEFAULT_URL.trim()
      : 'https://m1pro-32-512.tailb66df7.ts.net:8443/'
  var PROBE_TIMEOUT_MS = 6000

  var form = document.getElementById('wp-form')
  var input = document.getElementById('server-url')
  var connectBtn = document.getElementById('connect-btn')
  var resetBtn = document.getElementById('reset-btn')
  var skipBtn = document.getElementById('skip-btn')
  var statusEl = document.getElementById('status')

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
      var data = await Neutralino.storage.getData(STORAGE_KEY)
      if (typeof data === 'string' && data.trim().length > 0) return data.trim()
    } catch (_) {
      /* 首次打开没有记录，或 storage 不可用 */
    }
    return null
  }

  /** 保存服务端地址到 Neutralino storage（应用数据目录，跨启动保留）。 */
  async function saveUrl(url) {
    try {
      await Neutralino.storage.setData(STORAGE_KEY, url)
      return true
    } catch (cause) {
      console.warn('[working-plane] 保存服务端地址失败：', cause)
      return false
    }
  }

  /** 使用 Neutralino net.get 探测服务端根地址，避免 502 白屏。 */
  async function probeServer(url) {
    var response = await Neutralino.net.get(url, {
      timeout: PROBE_TIMEOUT_MS,
      allowRedirects: true,
    })
    var status = response && typeof response.status === 'number' ? response.status : 0
    if (status >= 200 && status <= 399) return response
    var detail = response && response.statusText ? ' ' + response.statusText : ''
    throw new Error('服务端返回 HTTP ' + status + detail)
  }

  function setBusy(busy) {
    input.disabled = busy
    connectBtn.disabled = busy
    resetBtn.disabled = busy
    skipBtn.disabled = busy
    connectBtn.textContent = busy ? '正在连接…' : '连接并进入'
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

  skipBtn.addEventListener('click', async function () {
    var url = skipBtn.dataset.url
    if (!url || input.disabled) return
    await saveUrl(url)
    setStatus('正在直接打开 ' + url + ' …', 'info')
    location.replace(url)
  })

  async function boot() {
    Neutralino.init()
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
