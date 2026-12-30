/*
 * 本地 Runtime 管理窗口（Wails v3 本地前端页面，调用 Go 后端绑定）。
 * 展示内嵌 Go daemon 进程 / 服务端 Runtime 状态，支持启动、停止、重启、
 * Token、自动启动开关与并发上限配置。
 */
import { AppService } from "../bindings/workingplane/index.ts";

const daemonBadge = document.getElementById("daemon-badge");
const daemonInfo = document.getElementById("daemon-info");
const serverRuntimesEl = document.getElementById("server-runtimes");
const serverErrorEl = document.getElementById("server-error");
const logsEl = document.getElementById("logs");
const statusEl = document.getElementById("status");
const tokenInput = document.getElementById("token-input");
const concurrentInput = document.getElementById("concurrent-input");
const enabledInput = document.getElementById("enabled-input");
const startBtn = document.getElementById("start-btn");
const restartBtn = document.getElementById("restart-btn");
const stopBtn = document.getElementById("stop-btn");
const refreshBtn = document.getElementById("refresh-btn");
const saveBtn = document.getElementById("save-btn");
let busy = false;

function formatError(cause) {
  if (cause && typeof cause === "object") {
    const message = typeof cause.message === "string" && cause.message ? cause.message : "";
    if (message) return message;
  }
  return cause instanceof Error ? cause.message : String(cause || "未知错误");
}

function setStatus(message, kind) {
  statusEl.textContent = message || "";
  statusEl.className = "status" + (kind ? " " + kind : "");
}

function setBusy(value) {
  busy = value;
  [startBtn, restartBtn, stopBtn, refreshBtn, saveBtn].forEach((btn) => {
    if (btn) btn.disabled = value;
  });
}

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined && text !== null) node.textContent = text;
  return node;
}

function renderDaemon(info) {
  if (!info) return;
  if (daemonBadge) {
    daemonBadge.className = "badge " + (info.running ? "ok" : "err");
    daemonBadge.textContent = info.running ? "daemon 运行中" : "daemon 未运行";
  }
  if (daemonInfo) {
    daemonInfo.innerHTML = "";
    const tokenLabel = info.configured
      ? "已配置（来源：" + (info.tokenSource === "keychain" ? "系统钥匙串" : "~/.workingplane-daemon/config.json") + "）"
      : "未配置";
    const rows = [
      ["进程状态", info.running ? "运行中（内嵌 Go daemon）" : "未运行"],
      ["自动启动", info.enabled === false ? "已关闭" : "已开启"],
      ["Token", tokenLabel],
      ["服务端", info.serverUrl || "—"],
      ["运行方式", info.embedded || info.exeAvailable ? "已内嵌于 App 二进制（无需 Bun sidecar）" : "未找到 daemon"],
      ["并发上限", String(info.maxConcurrent || 2)],
    ];
    rows.forEach((row) => {
      daemonInfo.appendChild(el("div", "k", row[0]));
      daemonInfo.appendChild(el("div", "", row[1]));
    });
  }
  if (enabledInput && document.activeElement !== enabledInput) {
    enabledInput.checked = info.enabled !== false;
  }
  if (concurrentInput && document.activeElement !== concurrentInput) {
    concurrentInput.value = String(info.maxConcurrent || 2);
  }
  renderServerRuntimes(info);
  if (logsEl) {
    const logs = Array.isArray(info.logs) ? info.logs : [];
    logsEl.textContent = logs.length > 0 ? logs.join("\n") : "（暂无日志）";
    logsEl.scrollTop = logsEl.scrollHeight;
  }
}

function renderServerRuntimes(info) {
  if (!serverRuntimesEl) return;
  serverRuntimesEl.innerHTML = "";
  const list = Array.isArray(info.serverRuntimes) ? info.serverRuntimes : [];
  if (!info.configured) {
    serverRuntimesEl.appendChild(el("div", "muted", "尚未配置 daemon Token，无法读取服务端 Runtime 状态。"));
    if (serverErrorEl) serverErrorEl.textContent = "";
    return;
  }
  if (serverErrorEl) {
    serverErrorEl.textContent = info.serverError ? "读取服务端状态失败：" + info.serverError : "";
  }
  if (list.length === 0) {
    serverRuntimesEl.appendChild(el("div", "muted", "服务端尚未看到 Runtime（daemon 启动并连接服务端后会出现）。"));
    return;
  }
  list.forEach((rt) => {
    const item = el("div", "runtime-item");
    const head = el("div", "row");
    head.style.justifyContent = "space-between";
    const left = el("div", "row");
    const dot = el("span", "dot" + (rt.online ? " on" : ""));
    left.appendChild(dot);
    left.appendChild(el("strong", "", rt.name || rt.id));
    left.appendChild(el("span", "muted", (rt.os || "") + " / " + (rt.arch || "")));
    const right = el(
      "span",
      "muted",
      (rt.online ? "在线" : "离线") +
        (rt.activeRunCount > 0 ? " · 运行中 " + rt.activeRunCount : "") +
        (rt.lastHeartbeatAt ? " · 最近心跳 " + new Date(rt.lastHeartbeatAt).toLocaleTimeString() : ""),
    );
    head.appendChild(left);
    head.appendChild(right);
    item.appendChild(head);
    const toolsRow = el("div", "row");
    toolsRow.style.marginTop = "6px";
    const tools = Array.isArray(rt.tools) ? rt.tools : [];
    if (tools.length === 0) {
      toolsRow.appendChild(el("span", "muted", "未检测到 CLI"));
    } else {
      tools.forEach((tool) => {
        toolsRow.appendChild(
          el(
            "span",
            "tool" + (tool.available ? " ok" : ""),
            tool.tool + (tool.version ? " " + tool.version : "") + (tool.available ? "" : "（未安装）"),
          ),
        );
      });
    }
    item.appendChild(toolsRow);
    serverRuntimesEl.appendChild(item);
  });
}

async function refresh() {
  try {
    const info = await AppService.DaemonStatus();
    renderDaemon(info);
  } catch (cause) {
    if (daemonBadge) {
      daemonBadge.className = "badge err";
      daemonBadge.textContent = "状态读取失败";
    }
    setStatus(formatError(cause), "err");
  }
}

async function runAction(fn, okMessage) {
  if (busy) return;
  setBusy(true);
  setStatus("处理中…", "");
  try {
    const info = await fn();
    renderDaemon(info);
    setStatus(okMessage, "ok");
  } catch (cause) {
    setStatus(formatError(cause), "err");
  } finally {
    setBusy(false);
  }
}

if (startBtn) {
  startBtn.addEventListener("click", () => {
    void runAction(() => AppService.StartDaemon(), "已请求启动 daemon");
  });
}
if (stopBtn) {
  stopBtn.addEventListener("click", () => {
    void runAction(() => AppService.StopDaemon(), "已停止 daemon");
  });
}
if (restartBtn) {
  restartBtn.addEventListener("click", () => {
    void runAction(() => AppService.RestartDaemon(), "已重启 daemon");
  });
}
if (refreshBtn) {
  refreshBtn.addEventListener("click", () => {
    void refresh();
  });
}
if (saveBtn) {
  saveBtn.addEventListener("click", () => {
    const token = tokenInput ? tokenInput.value.trim() : "";
    const maxConcurrent = concurrentInput ? Number(concurrentInput.value) : 2;
    const enabled = enabledInput ? enabledInput.checked : true;
    if (!Number.isFinite(maxConcurrent) || maxConcurrent < 1 || maxConcurrent > 10) {
      setStatus("并发上限必须为 1–10 的整数", "err");
      return;
    }
    void runAction(
      () => AppService.ConfigureDaemon(token, "", enabled, Math.trunc(maxConcurrent)),
      "已保存配置并应用",
    ).then(() => {
      if (tokenInput) tokenInput.value = "";
    });
  });
}

void refresh();
window.setInterval(() => {
  if (!busy) void refresh();
}, 2500);
