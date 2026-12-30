/*
 * 本地 Runtime 管理窗口（TinyJS 本地页面，file:// 源可调用 backend API）。
 * 展示 daemon 进程 / 服务端 Runtime 状态，支持启动、停止、重启、Token、自动启动开关与并发上限配置。
 */
;(function () {
  var daemonBadge = document.getElementById('daemon-badge')
  var daemonInfo = document.getElementById('daemon-info')
  var serverRuntimesEl = document.getElementById('server-runtimes')
  var serverErrorEl = document.getElementById('server-error')
  var logsEl = document.getElementById('logs')
  var statusEl = document.getElementById('status')
  var tokenInput = document.getElementById('token-input')
  var concurrentInput = document.getElementById('concurrent-input')
  var enabledInput = document.getElementById('enabled-input')
  var startBtn = document.getElementById('start-btn')
  var restartBtn = document.getElementById('restart-btn')
  var stopBtn = document.getElementById('stop-btn')
  var refreshBtn = document.getElementById('refresh-btn')
  var saveBtn = document.getElementById('save-btn')
  var busy = false

  function formatError(cause) {
    if (cause && typeof cause === 'object') {
      var message = typeof cause.message === 'string' && cause.message ? cause.message : ''
      if (message) return message
    }
    return cause instanceof Error ? cause.message : String(cause || '未知错误')
  }

  function setStatus(message, kind) {
    statusEl.textContent = message || ''
    statusEl.className = 'status' + (kind ? ' ' + kind : '')
  }

  function setBusy(value) {
    busy = value
    ;[startBtn, restartBtn, stopBtn, refreshBtn, saveBtn].forEach(function (btn) {
      if (btn) btn.disabled = value
    })
  }

  function el(tag, className, text) {
    var node = document.createElement(tag)
    if (className) node.className = className
    if (text !== undefined && text !== null) node.textContent = text
    return node
  }

  function renderDaemon(info) {
    if (!info) return
    if (daemonBadge) {
      daemonBadge.className = 'badge ' + (info.running ? 'ok' : 'err')
      daemonBadge.textContent = info.running ? 'daemon 运行中' : 'daemon 未运行'
    }
    if (daemonInfo) {
      daemonInfo.innerHTML = ''
      var rows = [
        ['进程状态', info.running ? '运行中' : '未运行'],
        ['自动启动', info.enabled === false ? '已关闭' : '已开启'],
        ['Token', info.configured ? '已配置（来源：' + (info.tokenSource === 'keychain' ? '系统钥匙串' : '~/.workingplane-daemon/config.json') + '）' : '未配置'],
        ['服务端', info.serverUrl || '—'],
        ['可执行文件', info.exeAvailable ? '已内置' : '未找到 executables/working-plane-daemon'],
        ['并发上限', String(info.maxConcurrent || 2)],
      ]
      rows.forEach(function (row) {
        daemonInfo.appendChild(el('div', 'k', row[0]))
        daemonInfo.appendChild(el('div', '', row[1]))
      })
    }
    if (enabledInput && document.activeElement !== enabledInput) {
      enabledInput.checked = info.enabled !== false
    }
    if (concurrentInput && document.activeElement !== concurrentInput) {
      concurrentInput.value = String(info.maxConcurrent || 2)
    }
    renderServerRuntimes(info)
    if (logsEl) {
      var logs = Array.isArray(info.logs) ? info.logs : []
      logsEl.textContent = logs.length > 0 ? logs.join('\n') : '（暂无日志）'
      logsEl.scrollTop = logsEl.scrollHeight
    }
  }

  function renderServerRuntimes(info) {
    if (!serverRuntimesEl) return
    serverRuntimesEl.innerHTML = ''
    var list = Array.isArray(info.serverRuntimes) ? info.serverRuntimes : []
    if (!info.configured) {
      serverRuntimesEl.appendChild(el('div', 'muted', '尚未配置 daemon Token，无法读取服务端 Runtime 状态。'))
      if (serverErrorEl) serverErrorEl.textContent = ''
      return
    }
    if (serverErrorEl) {
      serverErrorEl.textContent = info.serverError ? '读取服务端状态失败：' + info.serverError : ''
    }
    if (list.length === 0) {
      serverRuntimesEl.appendChild(el('div', 'muted', '服务端尚未看到 Runtime（daemon 启动并连接服务端后会出现）。'))
      return
    }
    list.forEach(function (rt) {
      var item = el('div', 'runtime-item')
      var head = el('div', 'row')
      head.style.justifyContent = 'space-between'
      var left = el('div', 'row')
      var dot = el('span', 'dot' + (rt.online ? ' on' : ''))
      left.appendChild(dot)
      left.appendChild(el('strong', '', rt.name || rt.id))
      left.appendChild(el('span', 'muted', (rt.os || '') + ' / ' + (rt.arch || '')))
      var right = el(
        'span',
        'muted',
        (rt.online ? '在线' : '离线') +
          (rt.activeRunCount > 0 ? ' · 运行中 ' + rt.activeRunCount : '') +
          (rt.lastHeartbeatAt ? ' · 最近心跳 ' + new Date(rt.lastHeartbeatAt).toLocaleTimeString() : ''),
      )
      head.appendChild(left)
      head.appendChild(right)
      item.appendChild(head)
      var toolsRow = el('div', 'row')
      toolsRow.style.marginTop = '6px'
      var tools = Array.isArray(rt.tools) ? rt.tools : []
      if (tools.length === 0) {
        toolsRow.appendChild(el('span', 'muted', '未检测到 CLI'))
      } else {
        tools.forEach(function (tool) {
          toolsRow.appendChild(
            el(
              'span',
              'tool' + (tool.available ? ' ok' : ''),
              tool.tool + (tool.version ? ' ' + tool.version : '') + (tool.available ? '' : '（未安装）'),
            ),
          )
        })
      }
      item.appendChild(toolsRow)
      serverRuntimesEl.appendChild(item)
    })
  }

  async function refresh() {
    try {
      var info = await tiny.api.call('daemonStatus')
      renderDaemon(info)
    } catch (cause) {
      if (daemonBadge) {
        daemonBadge.className = 'badge err'
        daemonBadge.textContent = '状态读取失败'
      }
      setStatus(formatError(cause), 'err')
    }
  }

  async function runAction(fn, okMessage) {
    if (busy) return
    setBusy(true)
    setStatus('处理中…', '')
    try {
      var info = await fn()
      renderDaemon(info)
      setStatus(okMessage, 'ok')
    } catch (cause) {
      setStatus(formatError(cause), 'err')
    } finally {
      setBusy(false)
    }
  }

  if (startBtn) {
    startBtn.addEventListener('click', function () {
      void runAction(function () {
        return tiny.api.call('startDaemon')
      }, '已请求启动 daemon')
    })
  }
  if (stopBtn) {
    stopBtn.addEventListener('click', function () {
      void runAction(function () {
        return tiny.api.call('stopDaemon')
      }, '已停止 daemon')
    })
  }
  if (restartBtn) {
    restartBtn.addEventListener('click', function () {
      void runAction(function () {
        return tiny.api.call('restartDaemon')
      }, '已重启 daemon')
    })
  }
  if (refreshBtn) {
    refreshBtn.addEventListener('click', function () {
      void refresh()
    })
  }
  if (saveBtn) {
    saveBtn.addEventListener('click', function () {
      var token = tokenInput ? tokenInput.value.trim() : ''
      var maxConcurrent = concurrentInput ? Number(concurrentInput.value) : 2
      var enabled = enabledInput ? enabledInput.checked : true
      if (!Number.isFinite(maxConcurrent) || maxConcurrent < 1 || maxConcurrent > 10) {
        setStatus('并发上限必须为 1–10 的整数', 'err')
        return
      }
      void runAction(function () {
        return tiny.api.call('configureDaemon', {
          token: token,
          enabled: enabled,
          maxConcurrent: Math.trunc(maxConcurrent),
        })
      }, '已保存配置并应用').then(function () {
        if (tokenInput) tokenInput.value = ''
      })
    })
  }

  void refresh()
  window.setInterval(function () {
    if (!busy) void refresh()
  }, 2500)
})()
