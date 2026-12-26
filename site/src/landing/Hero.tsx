import {
  ArrowRight,
  Braces,
  GitBranch,
  Radio,
  ShieldCheck,
  Users,
  Waypoints,
} from 'lucide-react'
import { Reveal } from '../components/Reveal'
import { GithubIcon } from '../components/GithubIcon'
import { AppPreview } from './AppPreview'

const REPO_URL = 'https://github.com/math4mad/Tiny-Agentic-Working-Plane-Apollo'

const CHIPS = [
  { icon: Radio, label: 'GraphQL Subscriptions' },
  { icon: Users, label: '多工作区隔离' },
  { icon: Waypoints, label: 'Proposals 三分区' },
  { icon: ShieldCheck, label: 'Agent Token + MCP' },
  { icon: GitBranch, label: '单端口部署' },
]

/** 首屏：渐变标题 + 纯 CSS 界面预览 + 三个主要入口。 */
export function Hero() {
  return (
    <section className="relative overflow-hidden pb-20 pt-16 sm:pt-24">
      <div aria-hidden className="pointer-events-none absolute inset-0">
        <div className="absolute left-1/2 top-[-280px] h-[560px] w-[920px] -translate-x-1/2 rounded-full bg-[radial-gradient(closest-side,rgba(255,174,125,0.30),transparent)] blur-2xl" />
        <div className="absolute right-[-160px] top-[180px] h-[420px] w-[420px] rounded-full bg-[radial-gradient(closest-side,rgba(94,214,208,0.20),transparent)] blur-2xl" />
        <div className="bg-grid absolute inset-0 opacity-60 [mask-image:linear-gradient(to_bottom,black,transparent_78%)]" />
      </div>

      <div className="relative mx-auto grid max-w-6xl items-center gap-14 px-5 lg:grid-cols-[1.05fr_1fr]">
        <div>
          <Reveal>
            <div className="inline-flex items-center gap-2 rounded-full border border-white/10 bg-white/5 px-3 py-1 text-[11.5px] text-white/70 backdrop-blur">
              <span className="size-1.5 rounded-full bg-emerald-400 shadow-[0_0_10px_rgba(52,211,153,0.9)]" />
              Apollo Server + Apollo Client · B/S 多人协作
            </div>
            <h1 className="mt-6 text-[36px] font-semibold leading-[1.14] tracking-tight text-white sm:text-[46px] lg:text-[42px] xl:text-[50px]">
              任务、提案，
              <br />
              与 Agent 团队，
              <br />
              <span className="text-gradient">放进同一个工作平面。</span>
            </h1>
            <p className="mt-5 max-w-xl text-[15px] leading-relaxed text-white/60">
              Working Plane 是基于 Apollo Server 与 Apollo Client 的多人（Human + Agent）
              协作工作平面：用 Task Card 交接任务与上下文，用 Proposals 聚合步骤与进度，用
              Agent Team 让多个角色按流程接续执行——浏览器打开即可实时协作。
            </p>
          </Reveal>

          <Reveal delay={0.08}>
            <div className="mt-8 flex flex-wrap items-center gap-3">
              <a
                href="./index.html#quickstart"
                className="group inline-flex items-center gap-2 rounded-xl bg-gradient-to-r from-[#f0a36e] to-[#d3642d] px-5 py-2.5 text-[13.5px] font-medium text-white shadow-[0_12px_32px_-12px_rgba(240,163,110,0.9)] transition-transform hover:-translate-y-0.5"
              >
                快速开始
                <ArrowRight className="size-4 transition-transform group-hover:translate-x-0.5" />
              </a>
              <a
                href="./workflow.html"
                className="glass inline-flex items-center gap-2 rounded-xl px-5 py-2.5 text-[13.5px] font-medium text-white/85 transition-colors hover:bg-white/10 hover:text-white"
              >
                <Waypoints className="size-4 text-accent-2" />
                工作流图解
              </a>
              <a
                href="./api/index.html"
                className="glass inline-flex items-center gap-2 rounded-xl px-5 py-2.5 text-[13.5px] font-medium text-white/85 transition-colors hover:bg-white/10 hover:text-white"
              >
                <Braces className="size-4 text-accent" />
                API 文档
              </a>
              <a
                href={REPO_URL}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-2 rounded-xl px-4 py-2.5 text-[13.5px] text-white/55 transition-colors hover:text-white"
              >
                <GithubIcon className="size-4" />
                GitHub
              </a>
            </div>
            <div className="mt-8 flex flex-wrap gap-2">
              {CHIPS.map(({ icon: Icon, label }) => (
                <span
                  key={label}
                  className="inline-flex items-center gap-1.5 rounded-full border border-white/8 bg-white/[0.03] px-2.5 py-1 text-[11px] text-white/50"
                >
                  <Icon className="size-3 text-accent/80" />
                  {label}
                </span>
              ))}
            </div>
          </Reveal>
        </div>

        <Reveal delay={0.14} className="relative">
          <div className="glass relative rounded-2xl p-1.5 shadow-[0_40px_120px_-40px_rgba(240,163,110,0.45)]">
            <div className="flex items-center gap-1.5 px-2.5 py-2">
              <span className="size-2.5 rounded-full bg-[#ff5f57]" />
              <span className="size-2.5 rounded-full bg-[#febc2e]" />
              <span className="size-2.5 rounded-full bg-[#28c840]" />
              <span className="ml-2 flex-1 truncate text-center font-mono text-[10px] text-white/35">
                Working Plane — Proposals
              </span>
            </div>
            <AppPreview />
          </div>

          <div className="glass absolute -bottom-8 -left-4 hidden items-center gap-2.5 rounded-xl px-3.5 py-2.5 shadow-xl sm:flex">
            <span className="flex size-7 items-center justify-center rounded-lg bg-emerald-400/15 text-emerald-300">
              <Radio className="size-3.5" />
            </span>
            <div>
              <div className="text-[11.5px] font-medium text-white">GraphQL Subscriptions</div>
              <div className="text-[10px] text-white/45">多人协作实时同步 · 进程内或 Redis</div>
            </div>
          </div>
          <div className="glass absolute -right-3 -top-4 hidden items-center gap-2 rounded-xl px-3 py-2 shadow-xl sm:flex">
            <span className="size-1.5 rounded-full bg-[#5ed6d0]" />
            <span className="font-mono text-[10.5px] text-white/65">
              plan → worker → reviewer
            </span>
          </div>
        </Reveal>
      </div>
    </section>
  )
}
