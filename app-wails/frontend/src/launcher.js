/*
 * Working Plane 桌面壳启动页（Wails v3 本地前端页面）。
 *
 * 首次打开：显示服务端地址输入框（预填默认地址），用户确认后经 Go 后端
 * Probe 探测可达性、保存到 ~/.workingplane-wails/store.json，并由 Go 后端
 * 将主窗口导航到远程 Working Plane 页面。
 * 再次打开：自动读取已保存地址并连接；不可达时回到本页并保留错误提示。
 *
 * 安全边界：本页由 Wails 本地资源服务器提供，只有本地源能调用 Go 绑定；
 * 跳转到远程页面后 Wails 运行时请求会发往远程 origin 的 /wails/runtime，
 * 不会到达本地 Go 后端（详见 docs/wails-go-spike.md）。
 */
import { AppService } from "../bindings/workingplane/index.ts";

const FALLBACK_DEFAULT_SERVER_URL = "https://m1pro-32-512.tailb66df7.ts.net:8443/";
const PROBE_TIMEOUT_MS = 6000;

let DEFAULT_SERVER_URL = FALLBACK_DEFAULT_SERVER_URL;
let initialDaemonEnabled = true;

const form = document.getElementById("wp-form");
const input = document.getElementById("server-url");
const daemonTokenInput = document.getElementById("daemon-token");
const daemonEnabledInput = document.getElementById("daemon-enabled");
const daemonStatusEl = document.getElementById("daemon-status");
const connectBtn = document.getElementById("connect-btn");
const resetBtn = document.getElementById("reset-btn");
const runtimeBtn = document.getElementById("runtime-btn");
const skipBtn = document.getElementById("skip-btn");
const statusEl = document.getElementById("status");

function setStatus(message, kind) {
  statusEl.textContent = message;
  if (kind) statusEl.dataset.kind = kind;
  else delete statusEl.dataset.kind;
}

function normalizeServerUrl(raw) {
  let value = String(raw || "")
    .trim()
    .replace(/[\s\u200B-\u200D\uFEFF]+/g, "");
  if (value.length === 0) throw new Error("请输入服务端地址（Tailscale 链接和端口）");
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(value)) value = "https://" + value;
  let parsed;
  try {
    parsed = new URL(value);
  } catch {
    throw new Error("地址格式不正确，请输入如 https://your-host.ts.net:8443/ 的地址");
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    throw new Error("仅支持 http:// 或 https:// 地址");
  }
  if (!parsed.hostname) throw new Error("地址缺少主机名 / Tailscale 域名");
  return parsed.href;
}

function formatError(cause) {
  if (cause && typeof cause === "object") {
    const message = typeof cause.message === "string" && cause.message ? cause.message : "";
    if (message) return message;
  }
  return cause instanceof Error ? cause.message : String(cause || "未知错误");
}

function setBusy(busy) {
  input.disabled = busy;
  if (daemonTokenInput) daemonTokenInput.disabled = busy;
  if (daemonEnabledInput) daemonEnabledInput.disabled = busy;
  connectBtn.disabled = busy;
  resetBtn.disabled = busy;
  skipBtn.disabled = busy;
  connectBtn.textContent = busy ? "正在连接…" : "连接并进入";
}

function setDaemonStatus(message, kind) {
  if (!daemonStatusEl) return;
  daemonStatusEl.textContent = message || "";
  if (kind) daemonStatusEl.dataset.kind = kind;
  else delete daemonStatusEl.dataset.kind;
}

function describeDaemon(info) {
  if (!info) return;
  if (daemonEnabledInput) {
    daemonEnabledInput.checked = info.enabled !== false;
    initialDaemonEnabled = daemonEnabledInput.checked;
  }
  if (info.configured) {
    const source = info.tokenSource === "keychain" ? "系统钥匙串" : "~/.workingplane-daemon/config.json";
    const onlineCount = Array.isArray(info.serverRuntimes)
      ? info.serverRuntimes.filter((rt) => rt && rt.online).length
      : 0;
    setDaemonStatus(
      "本地 daemon（Go 内嵌）：已配置（Token 来源：" + source + "），将随桌面 App 自动启动" +
        (info.enabled === false ? "（当前已关闭自动启动）" : "") +
        (onlineCount > 0 ? "；服务端已看到 " + onlineCount + " 个在线 Runtime" : "") +
        "。",
      info.enabled === false ? "info" : "ok",
    );
  } else {
    setDaemonStatus(
      "本地 daemon（Go 内嵌）：尚未配置 Token（可选）。可在上方填写 wp_daemon_...，或终端执行 daemon login 后重新打开 App。",
      "info",
    );
  }
}

async function attemptConnect(raw, options) {
  options = options || {};
  let url;
  try {
    url = normalizeServerUrl(raw);
  } catch (cause) {
    setStatus(formatError(cause), "error");
    input.focus();
    input.select();
    return;
  }
  input.value = url;
  skipBtn.hidden = true;
  setBusy(true);
  setStatus((options.auto ? "正在连接已保存的地址：" : "正在连接：") + url, "info");
  try {
    await AppService.Probe(url, PROBE_TIMEOUT_MS);
  } catch (cause) {
    setBusy(false);
    skipBtn.hidden = false;
    skipBtn.dataset.url = url;
    setStatus(
      "无法连接：" +
        formatError(cause) +
        "。请确认服务端已启动、Tailscale 已连接，以及地址中的域名和端口是否正确，然后重试（或修改地址）。",
      "error",
    );
    input.focus();
    input.select();
    return;
  }
  if (options.save !== false) {
    const tokenValue = daemonTokenInput ? daemonTokenInput.value.trim() : "";
    const enabledValue = daemonEnabledInput ? daemonEnabledInput.checked === true : true;
    if (tokenValue.length > 0 || enabledValue !== initialDaemonEnabled) {
      try {
        const nextDaemon = await AppService.ConfigureDaemon(tokenValue, url, enabledValue, 0);
        describeDaemon(nextDaemon);
        if (daemonTokenInput) daemonTokenInput.value = "";
      } catch (cause) {
        setBusy(false);
        setStatus("本地 daemon 配置失败：" + formatError(cause), "error");
        return;
      }
    }
  }
  setStatus("连接成功，正在打开 " + url + " …", "ok");
  try {
    await AppService.Connect(url, false);
  } catch (cause) {
    setBusy(false);
    setStatus("打开服务端页面失败：" + formatError(cause), "error");
  }
}

form.addEventListener("submit", (event) => {
  event.preventDefault();
  void attemptConnect(input.value, { save: true });
});

resetBtn.addEventListener("click", () => {
  if (input.disabled) return;
  input.value = DEFAULT_SERVER_URL;
  skipBtn.hidden = true;
  setStatus("已填入默认地址；如需修改端口或域名可直接编辑后点击「连接并进入」。", "info");
  input.focus();
});

if (runtimeBtn) {
  runtimeBtn.addEventListener("click", () => {
    void AppService.OpenRuntimeWindow().catch((cause) => {
      setStatus("打开 Runtime 管理窗口失败：" + formatError(cause), "error");
    });
  });
}

skipBtn.addEventListener("click", async () => {
  const url = skipBtn.dataset.url;
  if (!url || input.disabled) return;
  setStatus("正在直接打开 " + url + " …", "info");
  try {
    await AppService.Connect(url, true);
  } catch (cause) {
    setBusy(false);
    setStatus("打开服务端页面失败：" + formatError(cause), "error");
  }
});

async function boot() {
  let saved = null;
  try {
    const info = await AppService.Bootstrap();
    if (info && typeof info.defaultUrl === "string" && info.defaultUrl.trim().length > 0) {
      DEFAULT_SERVER_URL = info.defaultUrl.trim();
    }
    if (info && typeof info.savedUrl === "string" && info.savedUrl.trim().length > 0) {
      saved = info.savedUrl.trim();
    }
    if (info && info.daemon) describeDaemon(info.daemon);
  } catch {
    /* 保持内置默认地址 */
  }
  const params = new URLSearchParams(location.search);
  const forceEdit = params.get("edit") === "1";
  input.value = saved || DEFAULT_SERVER_URL;
  if (saved && !forceEdit) {
    await attemptConnect(saved, { save: false, auto: true });
    return;
  }
  if (saved && forceEdit) {
    setStatus("请检查并修改服务端地址（Tailscale 链接和端口），然后点击「连接并进入」重新连接。", "info");
  } else {
    setStatus("首次使用：请确认服务端地址（含端口）后点击「连接并进入」，保存后下次会自动连接。", "info");
  }
  input.focus();
  input.select();
}

void boot();
