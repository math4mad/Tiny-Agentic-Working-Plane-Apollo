/*
 * Working Plane 桌面壳加载失败兜底页。
 *
 * 由 neutralino.config.json 的 modes.window.injectScript 注入到 webview：
 * 远程服务端未启动（Tailscale Serve 返回 502）或返回错误页时，页面没有
 * Working Plane 的 #root 应用节点；等待应用启动超时后，把空白/错误页替换为
 * 可读的提示页（服务端地址、排查提示与「重新连接」按钮）。正常加载的
 * 应用页面与本地启动页不会被修改。
 *
 * 首次打开或启动时地址不可达（端口变化 / 服务端未启动）由本地启动页
 * （resources/index.html + resources/js/launcher.js）负责重新输入 Tailscale
 * 链接与端口；本兜底页只处理已经进入远程页面后加载失败的情况，提示用户
 * 重试或重新打开应用回到启动页修改地址。
 */
;(function () {
  if (window.__wpShellFallbackInstalled) return
  window.__wpShellFallbackInstalled = true

  var CHECK_DELAY_MS = 4000
  var shown = false

  function appReady() {
    // 本地启动页（resources/index.html）不是远程应用，注入脚本不得覆盖它。
    if (document.documentElement && document.documentElement.getAttribute('data-wp-launcher') === '1') {
      return true
    }
    var root = document.getElementById('root')
    return !!(root && root.childElementCount > 0)
  }

  function renderFallback() {
    if (shown || appReady()) return
    shown = true
    var target = location.href
    try {
      document.title = 'Working Plane — 无法连接服务端'
      var style = document.createElement('style')
      style.textContent =
        'html,body{margin:0;height:100%;background:#faf9f7;color:#1f1d1a;' +
        'font-family:-apple-system,BlinkMacSystemFont,"Segoe UI","PingFang SC","Microsoft YaHei",sans-serif}' +
        '.wp-shell-fallback{min-height:100%;display:flex;align-items:center;justify-content:center;padding:24px;box-sizing:border-box}' +
        '.wp-shell-card{max-width:560px;width:100%;background:#fff;border:1px solid #e6e1da;border-radius:14px;' +
        'padding:28px;box-shadow:0 8px 30px rgba(31,29,26,.06)}' +
        '.wp-shell-card h1{margin:0 0 8px;font-size:20px;font-weight:600}' +
        '.wp-shell-card p{margin:10px 0;font-size:14px;line-height:1.65;color:#57534d}' +
        '.wp-shell-url{margin:12px 0;padding:10px 12px;border-radius:8px;background:#f5f2ed;' +
        'font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:12px;word-break:break-all;color:#3f3b36}' +
        '.wp-shell-card ul{margin:10px 0;padding-left:20px;font-size:13px;line-height:1.8;color:#57534d}' +
        '.wp-shell-retry{display:inline-flex;align-items:center;justify-content:center;margin-top:12px;' +
        'padding:9px 20px;border:0;border-radius:8px;background:#b4532a;color:#fff;font-size:14px;' +
        'font-weight:500;cursor:pointer}' +
        '.wp-shell-retry:hover{background:#984522}'
      ;(document.head || document.documentElement).appendChild(style)
      document.body.innerHTML =
        '<main class="wp-shell-fallback"><section class="wp-shell-card">' +
        '<h1>无法连接 Working Plane 服务端</h1>' +
        '<p>桌面壳暂时无法加载页面。这通常是因为服务端尚未启动、端口 / 地址已变化，或当前设备无法访问下面的地址（Tailscale / 网络未连接）。</p>' +
        '<div class="wp-shell-url" id="wp-shell-url"></div>' +
        '<ul>' +
        '<li>确认服务端已启动：在服务器上运行 <code>WORKING_PLANE_ROOT="$PWD" pnpm start:remote</code></li>' +
        '<li>确认 <code>tailscale serve</code> 已把 HTTPS 入口指向服务端端口（默认 4100）</li>' +
        '<li>确认当前设备已登录同一 Tailscale 账号；若地址或端口已变化，请退出并重新打开应用，在启动页重新填写 Tailscale 链接和端口</li>' +
        '</ul>' +
        '<button type="button" class="wp-shell-retry" id="wp-shell-retry">重新连接</button>' +
        '</section></main>'
      var urlEl = document.getElementById('wp-shell-url')
      if (urlEl) urlEl.textContent = target
      var retry = document.getElementById('wp-shell-retry')
      if (retry) {
        retry.addEventListener('click', function () {
          shown = false
          location.reload()
        })
      }
      document.body.style.cssText = 'margin:0'
    } catch (_) {
      /* 兜底页失败时保持原页面 */
    }
  }

  function scheduleCheck() {
    window.setTimeout(function () {
      if (!appReady()) renderFallback()
    }, CHECK_DELAY_MS)
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', scheduleCheck, { once: true })
  } else {
    scheduleCheck()
  }
  window.setTimeout(function () {
    if (!appReady()) renderFallback()
  }, CHECK_DELAY_MS + 4000)
})()
