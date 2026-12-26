import {
  ChevronDown,
  ChevronRight,
  KanbanSquare,
  LayoutDashboard,
  List,
  Waypoints,
} from 'lucide-react'

const NAV_ITEMS = [
  { icon: LayoutDashboard, label: 'Overview', active: false },
  { icon: KanbanSquare, label: 'Board', active: false },
  { icon: List, label: 'List', active: false },
  { icon: Waypoints, label: 'Proposals', active: true },
]

/**
 * 首屏右侧的界面预览：用纯 CSS 复刻 Working Plane 的 Proposals 视图
 * （暖沙底色 + 陶土强调色），不依赖外部截图，任意分辨率下都保持清晰。
 */
export function AppPreview() {
  return (
    <div
      role="img"
      aria-label="Working Plane 应用的 Proposals 视图预览：按进行中、长期、所有 task 完成三分区展示提案，任务列表默认折叠"
      className="select-none overflow-hidden rounded-xl border border-black/10 bg-[#f5efe6] text-[#2c241c]"
    >
      <div className="flex min-h-[330px] text-left sm:min-h-[360px]">
        {/* 侧栏 */}
        <aside className="hidden w-[142px] shrink-0 flex-col justify-between border-r border-[#3a2f27]/10 bg-[#ece3d6] px-2.5 pb-5 pt-3 sm:flex">
          <div>
            <div className="flex items-center gap-1.5 px-1">
              <span className="flex size-5 items-center justify-center rounded-md bg-gradient-to-br from-[#f0a36e] to-[#d3642d] text-[9px] font-bold text-white">
                W
              </span>
              <div className="min-w-0">
                <div className="truncate text-[10px] font-semibold leading-tight">
                  Working Plane
                </div>
                <div className="truncate text-[8px] leading-tight text-[#7a6a5b]">
                  Tiny-Agentic…
                </div>
              </div>
            </div>

            <div className="mt-3 space-y-0.5">
              {NAV_ITEMS.map((item) => {
                const Icon = item.icon
                return (
                  <div
                    key={item.label}
                    className={[
                      'flex items-center gap-1.5 rounded-md px-1.5 py-1 text-[9.5px]',
                      item.active
                        ? 'bg-[#d3642d]/12 font-medium text-[#b04f1f]'
                        : 'text-[#5f5145]',
                    ].join(' ')}
                  >
                    <Icon className="size-3" />
                    {item.label}
                  </div>
                )
              })}
            </div>

            <div className="mt-4 px-1.5 text-[8px] font-medium uppercase tracking-[0.14em] text-[#94816f]">
              项目
            </div>
            <div className="mt-1 space-y-0.5 text-[9.5px]">
              <div className="flex items-center gap-1.5 rounded-md bg-white/70 px-1.5 py-1 font-medium text-[#2c241c]">
                <span className="size-1.5 rounded-full bg-[#d3642d]" />
                project-working-plane
              </div>
              <div className="flex items-center gap-1.5 px-1.5 py-1 text-[#5f5145]">
                <span className="size-1.5 rounded-full bg-[#7fa8a3]" />
                Agent Fleet 计划
              </div>
            </div>
          </div>

          <div className="mt-3 flex items-center gap-1.5 border-t border-[#3a2f27]/10 px-1 pt-2">
            <span className="flex size-5 items-center justify-center rounded-full bg-[#3d3229] text-[8px] font-semibold text-[#f5efe6]">
              MA
            </span>
            <div className="min-w-0">
              <div className="truncate text-[9px] font-medium leading-tight">math4mad</div>
              <div className="flex items-center gap-1 text-[8px] leading-tight text-[#7a6a5b]">
                <span className="size-1 rounded-full bg-emerald-500" />
                owner · 在线
              </div>
            </div>
          </div>
        </aside>

        {/* 主区域 */}
        <div className="min-w-0 flex-1 bg-[#f7f2ea] p-3 pb-6 sm:p-3.5 sm:pb-6">
          <div className="flex items-center justify-between gap-2">
            <div className="min-w-0">
              <div className="truncate text-[8.5px] text-[#8a7867]">
                project-working-plane / Proposals
              </div>
              <div className="text-[12px] font-semibold tracking-tight">Proposals</div>
            </div>
            <div className="flex items-center gap-1.5">
              <span className="flex items-center gap-1 rounded-full border border-emerald-600/20 bg-emerald-500/10 px-1.5 py-0.5 text-[8px] font-medium text-emerald-700">
                <span className="size-1 rounded-full bg-emerald-500" />
                实时同步
              </span>
              <span className="flex size-5 items-center justify-center rounded-full bg-[#d3642d] text-[8px] font-semibold text-white">
                MA
              </span>
            </div>
          </div>

          {/* 进行中（展开） */}
          <div className="mt-3">
            <div className="flex items-center gap-1.5 text-[9.5px] font-semibold text-[#2c241c]">
              <ChevronDown className="size-3 text-[#94816f]" />
              进行中
              <span className="rounded-full bg-[#d3642d]/12 px-1.5 text-[8.5px] font-medium text-[#b04f1f]">
                1
              </span>
            </div>

            <div className="mt-1.5 rounded-xl border border-[#3a2f27]/10 bg-white p-2.5 shadow-[0_8px_24px_-18px_rgba(60,40,20,0.5)]">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0 text-[10px] font-semibold leading-snug">
                  项目主页（GitHub Pages → Actions → 工作流程页 → llms.txt）
                </div>
                <span className="shrink-0 rounded-full border border-[#d3642d]/25 bg-[#d3642d]/10 px-1.5 py-0.5 text-[7.5px] font-medium uppercase tracking-wide text-[#b04f1f]">
                  active
                </span>
              </div>
              <p className="mt-1 line-clamp-2 text-[8.5px] leading-relaxed text-[#7a6a5b]">
                参照 Tiny-Todo 站点，建立 site/ 主页与 gh-pages 分支，逐步完成自动发布、工作流图解与
                llms.txt 入口。
              </p>

              <div className="mt-2.5 flex items-center gap-2">
                <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-[#3a2f27]/8">
                  <div className="h-full w-1/2 rounded-full bg-gradient-to-r from-[#f0a36e] to-[#d3642d]" />
                </div>
                <span className="font-mono text-[8px] text-[#7a6a5b]">2 / 4</span>
              </div>

              <div className="mt-2.5 flex items-center justify-between border-t border-dashed border-[#3a2f27]/10 pt-2 text-[8.5px] text-[#5f5145]">
                <span className="flex items-center gap-1">
                  <ChevronRight className="size-3 text-[#94816f]" />
                  名下任务
                  <span className="rounded-full bg-[#3a2f27]/6 px-1.5 text-[8px] font-medium">4</span>
                  <span className="text-[#94816f]">· 默认折叠</span>
                </span>
                <span className="flex items-center gap-1 text-[8px] text-[#7a6a5b]">
                  <span className="size-3.5 rounded-full bg-[#e9dfd2] text-center text-[7px] leading-3.5 font-semibold text-[#5f5145]">
                    P
                  </span>
                  <span className="size-3.5 rounded-full bg-[#d3642d]/15 text-center text-[7px] leading-3.5 font-semibold text-[#b04f1f]">
                    W
                  </span>
                  <span className="size-3.5 rounded-full bg-[#3f8f88]/15 text-center text-[7px] leading-3.5 font-semibold text-[#2e6f69]">
                    R
                  </span>
                  <span className="ml-0.5">Agent Team</span>
                </span>
              </div>
            </div>
          </div>

          {/* 折叠分区 */}
          <div className="mt-2.5 space-y-1.5">
            {[
              { label: '长期', count: 1 },
              { label: '所有 task 完成', count: 3 },
            ].map((section) => (
              <div
                key={section.label}
                className="flex items-center gap-1.5 rounded-lg border border-[#3a2f27]/8 bg-white/50 px-2.5 py-2 text-[9.5px] font-medium text-[#5f5145]"
              >
                <ChevronRight className="size-3 text-[#94816f]" />
                {section.label}
                <span className="rounded-full bg-[#3a2f27]/6 px-1.5 text-[8.5px] text-[#7a6a5b]">
                  {section.count}
                </span>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  )
}
