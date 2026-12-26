import { ArrowRight, BookOpen, Rocket, SlidersHorizontal, Terminal } from 'lucide-react'
import { Reveal } from '../components/Reveal'
import { SectionHeading } from '../components/SectionHeading'
import { CodeBlock } from '../components/CodeBlock'

const REPO_URL = 'https://github.com/math4mad/Tiny-Agentic-Working-Plane-Apollo'

const QUICK_START = `git clone ${REPO_URL}.git
cd Tiny-Agentic-Working-Plane-Apollo
pnpm install
cp config.example.yml config.yml   # 可选：多模型配置（也可命名为 config.yaml）
pnpm dev:server   # GraphQL + WS: http://127.0.0.1:4000/graphql
pnpm dev          # 前端: http://127.0.0.1:5173`

const QUICK_START_PROD = `pnpm build       # dist/（前端）+ dist-server/index.mjs
pnpm start       # 单端口 http://127.0.0.1:4000/`

const MODEL_CONFIG = `# config.yml（或 config.yaml）——多模型按角色分配
providers:
  opencode-go: { apiKeyEnv: OPENCODE_API_KEY }
  deepseek: { apiKeyEnv: DEEPSEEK_API_KEY }
  # 任意 OpenAI 兼容端点
  local-vllm: { baseUrl: "http://127.0.0.1:8000/v1", apiKeyEnv: LOCAL_VLLM_API_KEY }

models:
  flash: { provider: opencode-go, model: deepseek-v4.1-flash }
  reviewer-pro: { provider: deepseek, model: deepseek-chat }
  coder: { provider: local-vllm, model: qwen2.5-coder-32b-instruct }

defaultModel: flash
roles:
  plan: flash
  coding: coder
  test: flash
  reviewer: reviewer-pro
  research: flash`

const STEPS = [
  {
    icon: Terminal,
    title: '准备环境',
    desc: 'Node.js 24+ 与 pnpm；无需外部数据库，运行数据默认落在仓库根的 .agentworkingplane/，也可用 WORKING_PLANE_DATA_DIR 指向独立目录。',
  },
  {
    icon: SlidersHorizontal,
    title: '配置多模型（可选）',
    desc: '复制 config.example.yml 为 config.yml（或 config.yaml）：providers 声明端点与 apiKeyEnv，models 定义模型别名，roles 按 plan / coding / test / reviewer / research 分配模型；不配置时使用内置默认模型。',
  },
  {
    icon: Rocket,
    title: '启动服务端与前端',
    desc: '两个终端分别执行 pnpm dev:server 与 pnpm dev；首次打开页面在登录页注册账号，自动加入默认工作区，可再创建工作区邀请成员。',
  },
  {
    icon: BookOpen,
    title: '生产部署与 Agent 接入',
    desc: 'pnpm build && pnpm start 用单端口同时托管前端、GraphQL HTTP 与 WebSocket；Agent 侧在 Settings 生成 Agent API Token，再启动 Apollo MCP Server。',
  },
]

/** 快速开始：四步说明 + 可复制命令 + 多模型配置示例 + 部署与 Agent 文档入口。 */
export function QuickStart() {
  return (
    <section id="quickstart" className="anchor-offset relative py-20">
      <div className="mx-auto max-w-6xl px-5">
        <SectionHeading
          eyebrow="Quick start"
          title="几分钟内跑起来"
          desc="浏览器 + Node 服务端即可开始：不需要桌面壳，也不需要额外的数据库服务；模型可在 config.yml 中按角色配置。"
        />

        <div className="grid gap-6 lg:grid-cols-[1fr_1.05fr]">
          <Reveal className="space-y-4">
            {STEPS.map((step, index) => {
              const Icon = step.icon
              return (
                <div key={step.title} className="glass card-hover flex gap-4 rounded-2xl p-4">
                  <span className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-accent/12 text-accent">
                    <Icon className="size-4" />
                  </span>
                  <div>
                    <h3 className="flex items-center gap-2 text-[14px] font-semibold text-white">
                      <span className="font-mono text-[11px] text-white/35">0{index + 1}</span>
                      {step.title}
                    </h3>
                    <p className="mt-1.5 text-[12.5px] leading-relaxed text-white/55">
                      {step.desc}
                    </p>
                  </div>
                </div>
              )
            })}
          </Reveal>

          <Reveal delay={0.08} className="space-y-4">
            <CodeBlock code={QUICK_START} label="development" />
            <CodeBlock code={MODEL_CONFIG} label="config.yml / config.yaml" />
            <CodeBlock code={QUICK_START_PROD} label="production" />
            <div className="flex flex-wrap items-center justify-between gap-2 px-1 text-[11.5px] text-white/45">
              <span>
                config.yml / config.yaml 已被 .gitignore 忽略；apiKeyEnv 引用环境变量，不要提交密钥。
              </span>
              <a href="./docs/agent-guide.md" className="text-accent hover:underline">
                模型配置说明 →
              </a>
            </div>
            <div className="glass flex flex-wrap items-center justify-between gap-3 rounded-2xl px-4 py-3.5">
              <div>
                <div className="text-[12.5px] font-medium text-white">需要部署与接入细节？</div>
                <div className="mt-0.5 text-[11.5px] text-white/45">
                  部署指南覆盖 Docker、Nginx 与多实例；MCP README 说明工具清单与启动方式。
                </div>
              </div>
              <a
                href={`${REPO_URL}/blob/main/.agentworkingplane/Stage/deployment.md`}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 bg-white/5 px-3 py-1.5 text-[12px] text-white/80 transition-colors hover:bg-white/10 hover:text-white"
              >
                打开部署指南
                <ArrowRight className="size-3.5" />
              </a>
            </div>
          </Reveal>
        </div>
      </div>
    </section>
  )
}
