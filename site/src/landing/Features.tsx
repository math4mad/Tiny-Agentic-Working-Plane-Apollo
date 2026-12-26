import {
  Bot,
  ListTodo,
  Radio,
  Server,
  ShieldCheck,
  Users,
  Waypoints,
} from 'lucide-react'
import type { ComponentType } from 'react'
import { Reveal } from '../components/Reveal'
import { SectionHeading } from '../components/SectionHeading'

interface Feature {
  icon: ComponentType<{ className?: string }>
  tag: string
  title: string
  desc: string
  span: string
}

const FEATURES: Feature[] = [
  {
    icon: Radio,
    tag: 'GraphQL',
    title: 'Apollo Server + Client 的实时内核',
    desc: 'GraphQL HTTP 与 WebSocket 订阅跑在同一个 Node 进程里：Apollo Client 通过 GraphQLWsLink + graphql-ws 接收任务、活动与工作区变更，单实例用进程内 PubSub，多实例切 Redis PubSub。',
    span: 'lg:col-span-2',
  },
  {
    icon: ListTodo,
    tag: 'Task Card',
    title: '一张卡片交接任务与上下文',
    desc: '标题与 notes 是交给 Agent 的提示词，Team 配置角色，Activity 沉淀 Memo / Submission / Review；认领 30 分钟超时释放，乐观锁 version 与动态 blockers 兜住并发。',
    span: '',
  },
  {
    icon: Waypoints,
    tag: 'Proposals',
    title: 'Proposals 聚合步骤与进度',
    desc: '提案只保存标题、目标与状态，完成度由名下任务实时推导；页面按进行中 / 长期 / 所有 task 完成三分区展示，任务列表默认折叠，深链自动展开所在分区。',
    span: '',
  },
  {
    icon: Users,
    tag: 'Multi-user',
    title: '多用户与多工作区隔离',
    desc: '用户名 + 密码 + HTTP-only Cookie 会话；工作区拥有独立数据目录与成员列表，owner 管理成员，页面内即可切换工作区。任务支持工作区 / 私有可见性，负责人、认领与活动 actor 精确到人或 Agent。',
    span: 'lg:col-span-2',
  },
  {
    icon: Bot,
    tag: 'Agents',
    title: 'Agent Team 与 Apollo MCP Server',
    desc: 'Agent API Token 按权限 Scope 授权，Apollo MCP Server 以操作文件暴露任务、Memo、Submission 与 Review 工具；服务端接入 Mastra Agent Runtime，plan → coding → test → reviewer 多角色在 Chat 视图里接续执行并写回 Activity；多模型在 config.yml 中按角色配置。',
    span: '',
  },
  {
    icon: Server,
    tag: 'Deploy',
    title: '单端口部署，带实例治理',
    desc: '生产环境由单个端口同时托管前端静态文件、GraphQL HTTP 与 WebSocket，提供 Dockerfile 与部署指南。实例治理覆盖账号禁用与强制下线、注册策略、Agent Token 管理权限、审计日志，以及跨工作区的 Agent Fleet 盘点与应急吊销。',
    span: 'lg:col-span-2',
  },
]

const GOVERNANCE = [
  { icon: ShieldCheck, label: '账号与注册策略' },
  { icon: Bot, label: 'Agent Fleet 应急吊销' },
  { icon: Server, label: 'Docker 单端口部署' },
]

/** 功能 bento 网格：每个卡片自带图标、标签与说明，首尾两张占两列保持节奏。 */
export function Features() {
  return (
    <section id="features" className="anchor-offset relative mx-auto max-w-6xl px-5 py-20">
      <SectionHeading
        eyebrow="Features"
        title="一个工作平面，装下多人和 Agent 的协作"
        desc="不是单机清单的浏览器版：从 GraphQL 实时同步、多人任务管理，到 Agent Team 执行与实例治理，都在同一套 B/S 架构里。"
      />

      <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
        {FEATURES.map((feature, index) => {
          const Icon = feature.icon
          return (
            <Reveal key={feature.title} delay={index * 0.04} className={feature.span}>
              <article className="glass card-hover flex h-full flex-col rounded-2xl p-5">
                <div className="flex items-start justify-between">
                  <span className="flex size-10 items-center justify-center rounded-xl border border-white/10 bg-gradient-to-br from-white/10 to-white/[0.02] text-accent">
                    <Icon className="size-[18px]" />
                  </span>
                  <span className="font-mono text-[10px] uppercase tracking-[0.18em] text-white/30">
                    {feature.tag}
                  </span>
                </div>
                <h3 className="mt-5 text-[15.5px] font-semibold tracking-tight text-white">
                  {feature.title}
                </h3>
                <p className="mt-2 text-[13px] leading-relaxed text-white/55">{feature.desc}</p>
              </article>
            </Reveal>
          )
        })}
      </div>

      <Reveal delay={0.1}>
        <div className="mt-6 flex flex-wrap items-center gap-x-6 gap-y-2 rounded-2xl border border-white/8 bg-white/[0.02] px-4 py-3">
          {GOVERNANCE.map(({ icon: Icon, label }) => (
            <span key={label} className="inline-flex items-center gap-2 text-[12px] text-white/50">
              <Icon className="size-3.5 text-accent-2/80" />
              {label}
            </span>
          ))}
        </div>
      </Reveal>
    </section>
  )
}
