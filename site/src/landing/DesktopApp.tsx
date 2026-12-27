import {
  AlertTriangle,
  ArrowRight,
  Check,
  Key,
  Link2,
  Monitor,
  RefreshCw,
  Settings2,
  ShieldCheck,
  Terminal,
} from 'lucide-react'
import { CodeBlock } from '../components/CodeBlock'
import { Reveal } from '../components/Reveal'
import { SectionHeading } from '../components/SectionHeading'

const REPO_URL = 'https://github.com/math4mad/Tiny-Agentic-Working-Plane-Apollo'
const REPO_BLOB = `${REPO_URL}/blob/main`

const DESKTOP_COMMANDS = `# 安装 TinyJS CLI（开发/构建用，运行产物不需要 Node.js）
curl -fsSL https://tinyjs.app/install | sh
tinyjs version

cd app
pnpm run dev              # = tinyjs dev：首次打开在启动页输入 Tailscale 链接 + 端口
pnpm run build            # = tinyjs build → dist/Working Plane.app + working-plane + frontend
pnpm run build:universal  # 可选：Apple Silicon + Intel 通用 .app
pnpm run build:dmg        # 可选：同时生成 .dmg
pnpm run doctor           # 环境自检（只读）`

const DESKTOP_CONFIG = `// app/tinyjs.json（节选）
{
  "name": "working-plane",
  "title": "Working Plane",
  "size": "1440x900",
  "id": "app.workingplane.desktop",
  "inject": "src/fallback.js",        // 加载失败兜底页（文档开始注入）
  "rememberWindows": true,
  "downloads": "ask",
  "popups": "external",
  "api": {
    "disable": ["*"],                 // 默认禁止所有 backend API
    "origins": { "file://*": "all" }  // 仅本地启动页放行
  }
}`

const SERVER_PREREQ = `# 服务端机器：启动后端 + Tailscale Serve（HTTPS 8443 → 4100）
WORKING_PLANE_ROOT="$PWD" pnpm start:remote
tailscale serve --bg --yes --https=8443 http://127.0.0.1:4100

# 排查：期望 /health ok 且 HTTPS 返回 200（502 = 后端未启动）
curl -s http://127.0.0.1:4100/health
tailscale serve status
curl -s -o /dev/null -w '%{http_code}\\n' https://<your-host>:8443/`

const CONFIG_POINTS = [
  {
    icon: Link2,
    title: '默认服务端地址',
    desc: '首次打开启动页通过 backend bootstrap 预填 src/backend/main.js 的 DEFAULT_SERVER_URL（默认 Tailscale 入口 https://m1pro-32-512.tailb66df7.ts.net:8443/）；也可直接输入其他 HTTPS 地址或本地调试地址。',
  },
  {
    icon: Key,
    title: '最小 api 门禁',
    desc: 'tinyjs.json 的 api.disable 为 ["*"]，仅 origins["file://*"] 放行本地启动页调用 bootstrap / probe 与 tiny.store；跳转到远程 Working Plane 页面后，远程源调用 backend API 被门禁拒绝，不授予文件系统 / 命令执行等能力。',
  },
  {
    icon: Settings2,
    title: '地址保存与重置',
    desc: '保存的地址写入 TinyJS 应用存储（store.json 的 workingPlaneServerUrl）：macOS 为 ~/Library/Application Support/app.workingplane.desktop/store.json；删除该文件或点击「恢复默认地址」可重置。',
  },
  {
    icon: ShieldCheck,
    title: '路线 A · 非离线应用',
    desc: '桌面壳只负责打开远程 Web 端：前端与服务端零改动，GraphQL HTTP/WS、Cookie 会话、附件上传/导出同源复用；数据与多用户协作仍在服务端。',
  },
]

const FLOW_STEPS = [
  {
    icon: Link2,
    title: '首次打开：输入 Tailscale 链接和端口',
    desc: '窗口先显示本地启动页并预填默认地址；输入链接（未写协议自动补 https://）后点击「连接并进入」，backend probe 探测 2xx/3xx 成功后保存地址并跳转 Working Plane 页面。',
  },
  {
    icon: Check,
    title: '再次打开：自动读取已保存地址连接',
    desc: '启动页读取保存的地址并探测连接，不再显示输入表单；成功后直接进入 Working Plane。',
  },
  {
    icon: RefreshCw,
    title: '无法进入：地址/端口不可达时回到启动页重输',
    desc: '服务端未启动、端口改动、Tailscale 未连接或返回 502 时，启动页保留原地址并显示错误信息，可修改 Tailscale 链接和端口后重试；另有「恢复默认地址」与「仍然尝试直接打开」。',
  },
  {
    icon: AlertTriangle,
    title: '已进入页面后加载失败：兜底页提示',
    desc: '服务端返回 502 / 空白页时约 4 秒显示「无法连接 Working Plane 服务端」兜底页与「重新连接」（src/fallback.js 通过 inject 注入）；地址变化时退出重开应用回到启动页修改。',
  },
]

const WEBVIEW_NOTES = [
  {
    tag: 'Windows',
    title: 'WebView2（Chromium）',
    desc: '支持 File System Access API（Local Files 的目录选择 / 句柄恢复 / 变更监听，需按版本实测）。',
  },
  {
    tag: 'macOS / Linux',
    title: 'WKWebView / WebKitGTK',
    desc: '无目录 picker，Local Files 自动回退为 <input webkitdirectory> 只读快照与拖拽；需要完整 Chromium 文件能力时直接使用浏览器访问 Web 端（桌面壳不再提供 chrome 模式）。',
  },
  {
    tag: 'Build',
    title: '产物与分发',
    desc: 'tinyjs build 产出 dist/Working Plane.app（约 10MB，含 txiki.js 运行时与系统 WebView 容器）、dist/working-plane（约 6.1MB）与 dist/frontend；内置 --universal / --dmg，正式分发仍建议配置签名 / 公证。',
  },
]

/** 桌面 APP（TinyJS 壳）：配置要点、首次启动 / 不可达重试流程、构建命令与 WebView 能力说明。 */
export function DesktopApp() {
  return (
    <section id="desktop" className="anchor-offset relative py-20">
      <div className="mx-auto max-w-6xl px-5">
        <SectionHeading
          eyebrow="Desktop APP"
          title="把 Web 端装进桌面独立窗口"
          desc="TinyJS 桌面壳（取代原 Neutralinojs 方案）：首次打开在启动页输入 Tailscale 链接和端口，保存后自动连接；地址或端口不可达时回到启动页重新输入。前端与服务端零改动，文件操作继续依赖系统 WebView 能力。"
        />

        <div className="grid gap-6 lg:grid-cols-[1.02fr_1fr]">
          <Reveal className="space-y-4">
            <div className="glass rounded-2xl p-5">
              <h3 className="flex items-center gap-2 text-[15px] font-semibold text-white">
                <Settings2 className="size-4 text-accent" />
                配置要点
              </h3>
              <div className="mt-4 grid gap-3 sm:grid-cols-2">
                {CONFIG_POINTS.map((point) => {
                  const Icon = point.icon
                  return (
                    <div
                      key={point.title}
                      className="rounded-xl border border-white/8 bg-white/[0.025] p-3.5"
                    >
                      <div className="flex items-center gap-2 text-[12.5px] font-medium text-white/90">
                        <Icon className="size-3.5 shrink-0 text-accent" />
                        {point.title}
                      </div>
                      <p className="mt-1.5 text-[11.5px] leading-relaxed text-white/50">
                        {point.desc}
                      </p>
                    </div>
                  )
                })}
              </div>
            </div>
            <CodeBlock code={DESKTOP_CONFIG} label="app/tinyjs.json" />
            <CodeBlock code={SERVER_PREREQ} label="server + tailscale" />
          </Reveal>

          <Reveal delay={0.08} className="space-y-4">
            <div className="glass rounded-2xl p-5">
              <h3 className="flex items-center gap-2 text-[15px] font-semibold text-white">
                <Monitor className="size-4 text-accent" />
                使用流程
              </h3>
              <ol className="mt-4 space-y-3">
                {FLOW_STEPS.map((step, index) => {
                  const Icon = step.icon
                  return (
                    <li key={step.title} className="flex gap-3">
                      <span className="mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-lg bg-accent/12 text-accent">
                        <Icon className="size-3.5" />
                      </span>
                      <div>
                        <div className="flex items-center gap-2 text-[12.5px] font-medium text-white/90">
                          <span className="font-mono text-[10px] text-white/30">0{index + 1}</span>
                          {step.title}
                        </div>
                        <p className="mt-1 text-[11.5px] leading-relaxed text-white/50">
                          {step.desc}
                        </p>
                      </div>
                    </li>
                  )
                })}
              </ol>
            </div>
            <CodeBlock code={DESKTOP_COMMANDS} label="app — setup / dev / build" />
            <div className="flex flex-wrap items-center gap-2">
              <a
                href="./app/README.md"
                className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 bg-white/5 px-3 py-1.5 text-[12px] text-white/80 transition-colors hover:bg-white/10 hover:text-white"
              >
                桌面端使用说明（Markdown）
                <ArrowRight className="size-3.5" />
              </a>
              <a
                href={`${REPO_BLOB}/.agentworkingplane/Stage/step44-tinyjs-desktop-shell.md`}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 bg-white/5 px-3 py-1.5 text-[12px] text-white/80 transition-colors hover:bg-white/10 hover:text-white"
              >
                Step 44 实现与验证
                <ArrowRight className="size-3.5" />
              </a>
              <a
                href={`${REPO_BLOB}/.agentworkingplane/Research/research-web-app-packaging-neutralino.md`}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 bg-white/5 px-3 py-1.5 text-[12px] text-white/80 transition-colors hover:bg-white/10 hover:text-white"
              >
                背景调研报告
                <ArrowRight className="size-3.5" />
              </a>
            </div>
          </Reveal>
        </div>

        <Reveal delay={0.12}>
          <div className="mt-6 grid gap-4 md:grid-cols-3">
            {WEBVIEW_NOTES.map((note) => (
              <div key={note.tag} className="glass card-hover rounded-2xl p-4">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-mono text-[10px] uppercase tracking-[0.16em] text-accent">
                    {note.tag}
                  </span>
                  <Terminal className="size-3.5 text-white/30" />
                </div>
                <h3 className="mt-2.5 text-[13px] font-semibold text-white">{note.title}</h3>
                <p className="mt-1.5 text-[11.5px] leading-relaxed text-white/50">{note.desc}</p>
              </div>
            ))}
          </div>
        </Reveal>
      </div>
    </section>
  )
}
