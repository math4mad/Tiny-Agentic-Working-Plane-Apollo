import {
  ArrowUpRight,
  BookOpen,
  Bot,
  Braces,
  FileText,
  Monitor,
  Server,
  Sparkles,
  Waypoints,
} from 'lucide-react'
import { Reveal } from '../components/Reveal'
import { SectionHeading } from '../components/SectionHeading'
import { GithubIcon } from '../components/GithubIcon'

const REPO_URL = 'https://github.com/math4mad/Tiny-Agentic-Working-Plane-Apollo'
const REPO_BLOB = `${REPO_URL}/blob/main`

const RESOURCES = [
  {
    icon: Waypoints,
    title: '工作流图解（静态页）',
    desc: '五张 SVG 图 + 步骤 + 对照表：核心闭环、Task Card、Proposals 三分区、Agent Team 流水线与 Agent Token / MCP。',
    href: './workflow.html',
    linkLabel: '打开工作流图解',
    local: true,
  },
  {
    icon: Braces,
    title: 'TypeDoc API 文档',
    desc: '由 TypeDoc 从 src/ 与 server/ 的源码与 JSDoc 生成，随站点一起发布，覆盖领域模型、服务端与前端模块。',
    href: './api/index.html',
    linkLabel: '打开 API 文档',
    local: true,
  },
  {
    icon: Sparkles,
    title: 'llms.txt · Agent 索引',
    desc: '给外部 Agent 的入口索引：核心概念、Token 与 Scope、两条 MCP 通道、推荐工作流、约束与站点 Markdown 直链，按需取页。',
    href: './llms.txt',
    linkLabel: '打开 llms.txt',
    local: true,
  },
  {
    icon: BookOpen,
    title: 'README（Markdown 直链）',
    desc: '项目定位、特性、快速开始、生产构建、环境变量与文档索引；站点构建时同步发布稳定直链。',
    href: './README.md',
    linkLabel: '阅读 README',
    local: true,
  },
  {
    icon: FileText,
    title: '项目文档',
    desc: 'docs/ 下的项目文档索引；同样随站点发布为 Markdown 直链，方便人和 Agent 直接取用。',
    href: './docs/README.md',
    linkLabel: '打开文档索引',
    local: true,
  },
  {
    icon: Bot,
    title: 'MCP 与 Agent 接入',
    desc: 'Apollo MCP Server 配置、Schema、操作文件与工具清单：用 Agent API Token 让外部 Agent 读写任务与活动。',
    href: `${REPO_BLOB}/mcp/README.md`,
    linkLabel: '查看 MCP 说明',
    local: false,
  },
  {
    icon: Server,
    title: '部署指南',
    desc: '单端口部署、Dockerfile、Nginx 反向代理与 Redis PubSub 多实例的落地说明，以及实例治理相关的 Stage 记录。',
    href: `${REPO_BLOB}/.agentworkingplane/Stage/deployment.md`,
    linkLabel: '阅读部署指南',
    local: false,
  },
  {
    icon: Monitor,
    title: 'Desktop APP 配置与使用说明',
    desc: 'TinyJS 桌面壳（取代原 Neutralinojs 方案）：首次打开输入 Tailscale 链接和端口，自动连接与不可达重试；含 tinyjs.json 配置、构建命令与 WebView 文件能力说明。',
    href: './app/README.md',
    linkLabel: '查看桌面端说明',
    local: true,
  },
  {
    icon: GithubIcon,
    title: 'GitHub 仓库',
    desc: '源码、Stage 阶段报告与 Research 调研记录；欢迎 star、提 Issue 和 PR。',
    href: REPO_URL,
    linkLabel: '前往仓库',
    local: false,
  },
]

/** 文档与资源入口：把 API 文档、Markdown 直链、MCP 与部署指南放在同一屏。 */
export function Resources() {
  return (
    <section id="resources" className="anchor-offset relative mx-auto max-w-6xl px-5 py-20">
      <SectionHeading
        eyebrow="Resources"
        title="文档与入口"
        desc="TypeDoc、README 与 docs 都随站点发布在同一个地址下，使用相对路径，兼容 GitHub Pages 子路径。"
      />

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {RESOURCES.map((resource, index) => {
          const Icon = resource.icon
          return (
            <Reveal key={resource.title} delay={index * 0.05}>
              <a
                href={resource.href}
                target={resource.local ? undefined : '_blank'}
                rel={resource.local ? undefined : 'noreferrer'}
                className="glass card-hover group flex h-full flex-col rounded-2xl p-5"
              >
                <div className="flex items-center justify-between">
                  <span className="flex size-10 items-center justify-center rounded-xl border border-white/10 bg-gradient-to-br from-white/10 to-white/[0.02] text-accent">
                    <Icon className="size-[18px]" />
                  </span>
                  <ArrowUpRight className="size-4 text-white/30 transition-all group-hover:-translate-y-0.5 group-hover:translate-x-0.5 group-hover:text-accent" />
                </div>
                <h3 className="mt-4 text-[15px] font-semibold text-white">{resource.title}</h3>
                <p className="mt-1.5 flex-1 text-[12.5px] leading-relaxed text-white/55">
                  {resource.desc}
                </p>
                <span className="mt-4 text-[12px] font-medium text-accent">
                  {resource.linkLabel} →
                </span>
              </a>
            </Reveal>
          )
        })}
      </div>

      <Reveal delay={0.1}>
        <div className="glass relative mt-10 overflow-hidden rounded-3xl px-6 py-10 text-center sm:px-10">
          <div
            aria-hidden
            className="pointer-events-none absolute inset-0 bg-[radial-gradient(600px_200px_at_50%_0%,rgba(255,174,125,0.22),transparent)]"
          />
          <div className="relative">
            <FileText className="mx-auto size-6 text-accent" />
            <h3 className="mt-4 text-2xl font-semibold tracking-tight text-white">
              把下一件事，放进工作平面
            </h3>
            <p className="mx-auto mt-2 max-w-xl text-[13px] leading-relaxed text-white/55">
              先把应用跑起来，再邀请一位协作成员或一个 Agent；需要查类型与接口时，API
              文档与 Markdown 直链都在同一个站点里。
            </p>
            <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
              <a
                href="./index.html#quickstart"
                className="rounded-xl bg-white px-5 py-2.5 text-[13px] font-medium text-[#0b1020] transition-transform hover:-translate-y-0.5"
              >
                快速开始
              </a>
              <a
                href="./api/index.html"
                className="glass rounded-xl px-5 py-2.5 text-[13px] font-medium text-white/85 transition-colors hover:bg-white/10 hover:text-white"
              >
                API 文档
              </a>
            </div>
          </div>
        </div>
      </Reveal>
    </section>
  )
}
