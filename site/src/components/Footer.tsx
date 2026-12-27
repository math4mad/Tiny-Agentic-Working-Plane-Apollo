import { GithubIcon } from './GithubIcon'

const REPO_URL = 'https://github.com/math4mad/Tiny-Agentic-Working-Plane-Apollo'
const REPO_BLOB = `${REPO_URL}/blob/main`

const COLUMNS: { title: string; links: { label: string; href: string }[] }[] = [
  {
    title: '站点',
    links: [
      { label: '项目主页', href: './index.html' },
      { label: '工作流图解', href: './workflow.html' },
      { label: '界面预览', href: './index.html#showcase' },
      { label: '快速开始', href: './index.html#quickstart' },
      { label: 'Desktop APP', href: './index.html#desktop' },
      { label: 'API 文档（TypeDoc）', href: './api/index.html' },
    ],
  },
  {
    title: '文档',
    links: [
      { label: 'llms.txt · Agent 索引', href: './llms.txt' },
      { label: 'README', href: './README.md' },
      { label: '项目文档', href: './docs/README.md' },
      { label: '架构总览', href: './docs/architecture.md' },
      { label: 'Agent 接入指南', href: './docs/agent-guide.md' },
      { label: 'MCP 与 Agent', href: `${REPO_BLOB}/mcp/README.md` },
      { label: 'Agent Skill', href: `${REPO_BLOB}/skills/working-plane/SKILL.md` },
      { label: '部署指南', href: `${REPO_BLOB}/.agentworkingplane/Stage/deployment.md` },
    ],
  },
  {
    title: '仓库',
    links: [
      { label: 'GitHub', href: REPO_URL },
      { label: 'Stage 记录', href: `${REPO_URL}/tree/main/.agentworkingplane/Stage` },
      { label: 'Research 记录', href: `${REPO_URL}/tree/main/.agentworkingplane/Research` },
      { label: 'MCP 配置', href: `${REPO_BLOB}/mcp/apollo-mcp.yaml` },
    ],
  },
]

/** 全站共用页脚：站点地图 + 仓库链接 + 发布说明。 */
export function Footer() {
  return (
    <footer className="border-t border-white/5 bg-[#04060b]">
      <div className="mx-auto max-w-6xl px-5 py-14">
        <div className="grid gap-10 md:grid-cols-[1.3fr_repeat(3,1fr)]">
          <div>
            <div className="flex items-center gap-2.5">
              <img src="./favicon.svg" alt="" className="size-7 rounded-lg" />
              <span className="text-[15px] font-semibold tracking-tight text-white">
                Working Plane
              </span>
            </div>
            <p className="mt-3 max-w-xs text-[12.5px] leading-relaxed text-white/45">
              基于 Apollo Server / Client 与 GraphQL Subscriptions 的多人（Human +
              Agent）协作工作平面：用 Task Card 交接任务与上下文，让多用户与 Agent Team
              在浏览器里实时协作。
            </p>
            <a
              href={REPO_URL}
              target="_blank"
              rel="noreferrer"
              className="mt-4 inline-flex items-center gap-1.5 text-[12.5px] text-white/55 transition-colors hover:text-white"
            >
              <GithubIcon className="size-3.5" />
              math4mad/Tiny-Agentic-Working-Plane-Apollo
            </a>
          </div>

          {COLUMNS.map((column) => (
            <div key={column.title}>
              <h3 className="text-[11px] font-medium uppercase tracking-[0.16em] text-white/35">
                {column.title}
              </h3>
              <ul className="mt-3 space-y-2">
                {column.links.map((link) => (
                  <li key={link.label}>
                    <a
                      href={link.href}
                      target={link.href.startsWith('http') ? '_blank' : undefined}
                      rel={link.href.startsWith('http') ? 'noreferrer' : undefined}
                      className="text-[12.5px] text-white/55 transition-colors hover:text-white"
                    >
                      {link.label}
                    </a>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>

        <div className="mt-12 flex flex-col gap-2 border-t border-white/5 pt-6 text-[11.5px] text-white/35 sm:flex-row sm:items-center sm:justify-between">
          <span>
            © 2026 Working Plane · Apollo Server, Apollo Client, React 19, Tailwind CSS &amp;
            Motion
          </span>
          <span>Vite 构建 → gh-pages 分支发布 · 相对路径兼容 Pages 子路径</span>
        </div>
      </div>
    </footer>
  )
}
