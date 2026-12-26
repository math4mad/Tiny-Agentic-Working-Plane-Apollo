import {
  Bot,
  ChevronDown,
  ChevronRight,
  CircleCheck,
  Clock,
  Radio,
  Waypoints,
} from 'lucide-react'
import { Reveal } from '../components/Reveal'
import { SectionHeading } from '../components/SectionHeading'

const EVENTS = [
  {
    who: 'MA',
    color: 'bg-[#d3642d] text-white',
    text: '认领了任务「项目主页站点基础」',
    time: '刚刚',
  },
  {
    who: 'W',
    color: 'bg-[#5ed6d0]/20 text-[#8fe6e1]',
    text: 'worker 写回了 Submission',
    time: '12s',
  },
  {
    who: 'R',
    color: 'bg-amber-300/15 text-amber-200',
    text: 'reviewer 提交了 Review：请求补充测试',
    time: '1m',
  },
]

const ROLES = [
  { name: 'plan', note: '拆解步骤与验收', state: 'done' },
  { name: 'worker', note: '修改代码并写回提交信息', state: 'done' },
  { name: 'test', note: '运行检查与回归验证', state: 'running' },
  { name: 'reviewer', note: '双轴评审与结论', state: 'queued' },
]

/** 界面一览：用轻量 HTML/CSS 模拟三个常用视图，无外部截图依赖。 */
export function Showcase() {
  return (
    <section id="showcase" className="anchor-offset relative py-20">
      <div className="mx-auto max-w-6xl px-5">
        <SectionHeading
          eyebrow="Showcase"
          title="三个人机协作场景"
          desc="用 HTML/CSS 绘制的界面预览：多用户实时同步、Proposals 三分区，以及 Agent Team 的角色流水线。完整流程图解见工作流页面。"
        />

        <div className="grid gap-4 lg:grid-cols-3">
          {/* 实时协作 */}
          <Reveal>
            <figure className="glass card-hover flex h-full flex-col overflow-hidden rounded-2xl">
              <div className="flex items-center justify-between border-b border-white/5 px-4 py-3">
                <span className="flex items-center gap-2 text-[12.5px] font-medium text-white/85">
                  <Radio className="size-3.5 text-emerald-300" />
                  实时协作动态
                </span>
                <span className="flex items-center gap-1.5 font-mono text-[10px] text-emerald-300/80">
                  <span className="size-1.5 rounded-full bg-emerald-400" />
                  LIVE
                </span>
              </div>
              <div className="flex-1 space-y-2.5 p-4">
                {EVENTS.map((event) => (
                  <div
                    key={event.text}
                    className="flex items-start gap-3 rounded-xl border border-white/5 bg-white/[0.025] px-3 py-2.5"
                  >
                    <span
                      className={`mt-0.5 flex size-6 shrink-0 items-center justify-center rounded-full text-[9.5px] font-semibold ${event.color}`}
                    >
                      {event.who}
                    </span>
                    <div className="min-w-0 flex-1">
                      <p className="text-[12px] leading-snug text-white/75">{event.text}</p>
                      <span className="mt-0.5 flex items-center gap-1 text-[10px] text-white/35">
                        <Clock className="size-2.5" />
                        {event.time}
                      </span>
                    </div>
                  </div>
                ))}
              </div>
              <figcaption className="border-t border-white/5 px-4 py-3">
                <div className="text-[12.5px] font-medium text-white/85">多人实时同步</div>
                <div className="mt-0.5 text-[11px] text-white/40">
                  Human 与 Agent 的活动都经 GraphQL Subscriptions 实时推送到同工作区成员。
                </div>
              </figcaption>
            </figure>
          </Reveal>

          {/* Proposals 三分区 */}
          <Reveal delay={0.05}>
            <figure className="glass card-hover flex h-full flex-col overflow-hidden rounded-2xl">
              <div className="flex items-center justify-between border-b border-white/5 px-4 py-3">
                <span className="flex items-center gap-2 text-[12.5px] font-medium text-white/85">
                  <Waypoints className="size-3.5 text-accent" />
                  Proposals
                </span>
                <span className="font-mono text-[10px] text-white/30">project-working-plane</span>
              </div>
              <div className="flex-1 space-y-2.5 p-4">
                <div className="rounded-xl border border-white/8 bg-white/[0.03] p-3">
                  <div className="flex items-center gap-1.5 text-[11.5px] font-semibold text-white/85">
                    <ChevronDown className="size-3.5 text-accent" />
                    进行中
                    <span className="rounded-full bg-accent/15 px-1.5 text-[10px] text-accent">1</span>
                  </div>
                  <div className="mt-2 rounded-lg border border-white/8 bg-[#0b0f19]/70 p-2.5">
                    <div className="text-[11.5px] font-medium leading-snug text-white/85">
                      项目主页（GitHub Pages 自动发布）
                    </div>
                    <div className="mt-2 flex items-center gap-2">
                      <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-white/8">
                        <div className="h-full w-1/2 rounded-full bg-gradient-to-r from-[#f0a36e] to-[#d3642d]" />
                      </div>
                      <span className="font-mono text-[9.5px] text-white/45">2 / 4</span>
                    </div>
                    <div className="mt-2 flex items-center gap-1.5 text-[10.5px] text-white/45">
                      <ChevronRight className="size-3" />
                      名下任务 4 · 默认折叠
                    </div>
                  </div>
                </div>
                {[
                  { label: '长期', count: 1 },
                  { label: '所有 task 完成', count: 3 },
                ].map((row) => (
                  <div
                    key={row.label}
                    className="flex items-center gap-1.5 rounded-xl border border-white/6 bg-white/[0.02] px-3 py-2.5 text-[11.5px] font-medium text-white/55"
                  >
                    <ChevronRight className="size-3.5 text-white/30" />
                    {row.label}
                    <span className="rounded-full bg-white/6 px-1.5 text-[10px] text-white/45">
                      {row.count}
                    </span>
                  </div>
                ))}
              </div>
              <figcaption className="border-t border-white/5 px-4 py-3">
                <div className="text-[12.5px] font-medium text-white/85">Proposals 三分区</div>
                <div className="mt-0.5 text-[11px] text-white/40">
                  默认只展开「进行中」，提案卡内任务列表默认折叠；?proposal= 深链自动定位。
                </div>
              </figcaption>
            </figure>
          </Reveal>

          {/* Agent Team 流水线 */}
          <Reveal delay={0.1}>
            <figure className="glass card-hover flex h-full flex-col overflow-hidden rounded-2xl">
              <div className="flex items-center justify-between border-b border-white/5 px-4 py-3">
                <span className="flex items-center gap-2 text-[12.5px] font-medium text-white/85">
                  <Bot className="size-3.5 text-accent-2" />
                  Agent Team
                </span>
                <span className="font-mono text-[10px] text-white/30">Mastra Runtime</span>
              </div>
              <div className="flex-1 space-y-2 p-4">
                {ROLES.map((role) => (
                  <div
                    key={role.name}
                    className="flex items-center gap-3 rounded-xl border border-white/5 bg-white/[0.025] px-3 py-2.5"
                  >
                    <span
                      className={[
                        'flex size-6 shrink-0 items-center justify-center rounded-lg text-[10px] font-semibold',
                        role.state === 'done'
                          ? 'bg-emerald-400/15 text-emerald-300'
                          : role.state === 'running'
                            ? 'bg-accent/15 text-accent'
                            : 'bg-white/6 text-white/35',
                      ].join(' ')}
                    >
                      {role.state === 'done' ? (
                        <CircleCheck className="size-3.5" />
                      ) : role.state === 'running' ? (
                        <span className="size-1.5 animate-pulse rounded-full bg-accent" />
                      ) : (
                        <Clock className="size-3" />
                      )}
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="font-mono text-[11.5px] text-white/80">{role.name}</div>
                      <div className="truncate text-[10.5px] text-white/40">{role.note}</div>
                    </div>
                    <span
                      className={[
                        'rounded-full px-2 py-0.5 text-[9.5px] font-medium',
                        role.state === 'done'
                          ? 'bg-emerald-400/10 text-emerald-300/80'
                          : role.state === 'running'
                            ? 'bg-accent/12 text-accent'
                            : 'bg-white/5 text-white/35',
                      ].join(' ')}
                    >
                      {role.state === 'done' ? '完成' : role.state === 'running' ? '执行中' : '排队'}
                    </span>
                  </div>
                ))}
                <div className="flex items-center justify-between rounded-xl border border-dashed border-white/10 px-3 py-2 font-mono text-[10px] text-white/40">
                  <span>Agent Token · Scope 授权</span>
                  <span className="text-accent-2/70">MCP :8001/mcp</span>
                </div>
              </div>
              <figcaption className="border-t border-white/5 px-4 py-3">
                <div className="text-[12.5px] font-medium text-white/85">Agent Team 流水线</div>
                <div className="mt-0.5 text-[11px] text-white/40">
                  plan → worker → test → reviewer 多角色协作，结果写回任务 Activity 与聊天视图。
                </div>
              </figcaption>
            </figure>
          </Reveal>
        </div>
      </div>
    </section>
  )
}
