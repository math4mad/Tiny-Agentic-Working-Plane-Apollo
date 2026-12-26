import {
  ArrowRight,
  Bot,
  CircleCheck,
  ClipboardList,
  FileText,
  ListTodo,
  MessagesSquare,
  Users,
  Waypoints,
} from 'lucide-react'
import { Reveal } from '../components/Reveal'
import { SectionHeading } from '../components/SectionHeading'

const FLOW = [
  {
    icon: Users,
    step: '01',
    title: '建立工作区与项目',
    desc: '工作区隔离成员与数据；项目承载 Overview、README 与任务流，成员在页面内按权限协作。',
  },
  {
    icon: ClipboardList,
    step: '02',
    title: '写下 Task Card 或 Proposal',
    desc: '把问题写进卡片 notes 作为 Agent 提示词；复杂工作用 Proposal 聚合步骤，完成度由名下任务实时推导。',
  },
  {
    icon: Bot,
    step: '03',
    title: '配置 Agent Team',
    desc: '为任务配置 plan / coding / test / reviewer 等角色与模型；Human 也可以直接认领同一张卡。',
  },
  {
    icon: MessagesSquare,
    step: '04',
    title: '执行并写回 Activity',
    desc: 'Agent 经 GraphQL 或 Apollo MCP 认领任务，写 Memo / Submission / Review；Subscriptions 把变化实时推给协作者。',
  },
  {
    icon: CircleCheck,
    step: '05',
    title: '评审、落盘与完成',
    desc: 'reviewer 给出结论，Stage / Research 报告落盘，提案进度、项目 Overview 与看板同步更新。',
  },
]

const LEVELS = [
  {
    icon: ListTodo,
    key: '1 · Task Card',
    title: '单任务闭环',
    desc: '适合边界清晰的任务。提示词、角色 Team、活动记录（Memo / Submission / Review）与认领、乐观锁、动态阻塞数都在同一张卡上。',
    href: './workflow.html#task',
    accent: 'text-sky-300',
  },
  {
    icon: Waypoints,
    key: '2 · Proposal',
    title: '聚合任务卡片',
    desc: '复杂任务的总卡片：只保存标题、目标与状态，名下任务按步骤拆开执行，提案进度与分区视图实时反映完成情况。',
    href: './workflow.html#proposal',
    accent: 'text-amber-300',
  },
  {
    icon: FileText,
    key: '3 · Agent Team',
    title: '多角色接续执行',
    desc: '服务端 Mastra Agent Runtime 驱动 plan → coding → test → reviewer 流水线；也可经 Apollo MCP Server 由外部 Agent 读写任务与活动。',
    href: './workflow.html#team',
    accent: 'text-teal-300',
  },
]

/** 落地页工作流区块：五步核心闭环 + 三种粒度说明。 */
export function Workflow() {
  return (
    <section id="workflow" className="anchor-offset relative mx-auto max-w-6xl px-5 py-20">
      <SectionHeading
        eyebrow="Workflow"
        title="从写下问题，到评审落盘"
        desc="Working Plane 的核心是一条围绕 Task Card 的协作闭环：人负责定义问题与评审，Agent Team 负责执行与写回，Proposals 聚合步骤与进度。"
      />

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
        {FLOW.map((item, index) => {
          const Icon = item.icon
          return (
            <Reveal key={item.title} delay={index * 0.04}>
              <article className="glass card-hover relative h-full rounded-2xl p-4">
                <div className="flex items-center justify-between">
                  <span className="flex size-9 items-center justify-center rounded-xl border border-white/10 bg-gradient-to-br from-white/10 to-white/[0.02] text-accent">
                    <Icon className="size-4" />
                  </span>
                  <span className="font-mono text-[10px] tracking-[0.18em] text-white/30">
                    {item.step}
                  </span>
                </div>
                <h3 className="mt-4 text-[14px] font-semibold tracking-tight text-white">
                  {item.title}
                </h3>
                <p className="mt-1.5 text-[12px] leading-relaxed text-white/55">{item.desc}</p>
              </article>
            </Reveal>
          )
        })}
      </div>

      <div className="mt-4 grid gap-4 md:grid-cols-3">
        {LEVELS.map((level, index) => {
          const Icon = level.icon
          return (
            <Reveal key={level.title} delay={index * 0.05}>
              <a
                href={level.href}
                className="glass card-hover group flex h-full flex-col rounded-2xl p-5"
              >
                <div className="flex items-center gap-2">
                  <Icon className={`size-4 ${level.accent}`} />
                  <span
                    className={`font-mono text-[10px] uppercase tracking-[0.16em] ${level.accent}`}
                  >
                    {level.key}
                  </span>
                </div>
                <h3 className="mt-3 text-[15px] font-semibold tracking-tight text-white">
                  {level.title}
                </h3>
                <p className="mt-2 flex-1 text-[12.5px] leading-relaxed text-white/55">
                  {level.desc}
                </p>
                <span className="mt-4 inline-flex items-center gap-1.5 text-[12px] text-white/65 transition-colors group-hover:text-white">
                  查看图解
                  <ArrowRight className="size-3.5 transition-transform group-hover:translate-x-0.5" />
                </span>
              </a>
            </Reveal>
          )
        })}
      </div>

      <div className="mt-6 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-white/10 bg-white/[0.03] px-4 py-3.5">
        <div className="flex items-start gap-2.5">
          <CircleCheck className="mt-0.5 size-4 shrink-0 text-emerald-300" />
          <div>
            <div className="text-[12.5px] font-medium text-white">完整工作流图解（静态页）</div>
            <div className="mt-0.5 text-[11.5px] leading-relaxed text-white/45">
              五张 SVG 图 + 步骤列表 + 三张对照表：核心闭环、Task 生命周期、Proposals 三分区、Agent Team 流水线、Agent Token 与 MCP。
            </div>
          </div>
        </div>
        <a
          href="./workflow.html"
          className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 bg-white/5 px-3 py-1.5 text-[12px] text-white/80 transition-colors hover:bg-white/10 hover:text-white"
        >
          打开工作流图解
          <ArrowRight className="size-3.5" />
        </a>
      </div>
    </section>
  )
}
