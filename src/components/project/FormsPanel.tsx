/**
 * Forms 表单页签（参照 Jira Forms）：
 * - 「创建新表单」：模板选择按钮组（空白表单 / 功能请求 / 缺陷报告 / 事件报告 / 技术审查 / 变更请求）；
 * - 「最近的表单」：模板卡片（紫色缩略图 + 说明），点击打开任务表单大弹窗创建任务；
 * - 「最近的任务」：点击已存在任务，用同一个大弹窗进行编辑 / 显示（表单即编辑也是显示）。
 */
import { useMemo, useState } from 'react'
import {
  CircleDot,
  FileText,
  Flag,
  Layers,
  Plus,
  RefreshCw,
  Search,
  type LucideIcon,
} from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { useT } from '@/i18n'
import { stamp } from '@/components/project/ProjectPanels'
import {
  TASK_TEMPLATES,
  type TaskTemplate,
  type TaskTemplateIcon,
  type TaskTemplateId,
} from '@/domain/taskTemplates'
import { sortTasks, type Task } from '@/domain/task'
import { PRIORITY_META, STATUS_META } from '@/lib/taskMeta'
import { cn } from '@/lib/utils'
import { useAppSelector } from '@/store/hooks'
import { selectAllTasks } from '@/store/todoSelectors'
import { TaskFormDialog } from './TaskFormDialog'
import { IntakeFormsManager } from './IntakeFormsManager'

const RECENT_TEMPLATES_KEY = 'working-plane.forms.recent-templates.v1'

const TEMPLATE_ICONS: Record<TaskTemplateIcon, LucideIcon> = {
  file: FileText,
  sparkles: Layers,
  bug: Flag,
  alert: CircleDot,
  search: Search,
  refresh: RefreshCw,
}

function readRecentTemplates(): TaskTemplateId[] {
  try {
    const raw = localStorage.getItem(RECENT_TEMPLATES_KEY)
    if (raw === null) return []
    const parsed: unknown = JSON.parse(raw)
    if (!Array.isArray(parsed)) return []
    return parsed.filter(
      (item): item is TaskTemplateId =>
        typeof item === 'string' && TASK_TEMPLATES.some((tpl) => tpl.id === item),
    )
  } catch {
    return []
  }
}

function saveRecentTemplates(ids: TaskTemplateId[]): void {
  try {
    localStorage.setItem(RECENT_TEMPLATES_KEY, JSON.stringify(ids))
  } catch {
    // localStorage 不可用时保持内存态。
  }
}

/** Forms 页签属性。 */
export interface FormsPanelProps {
  projectId: string
  onOpenTask: (id: string) => void
}

type FormDialogState =
  | { kind: 'create'; template: TaskTemplate }
  | { kind: 'edit'; task: Task }
  | null

/** Forms 表单页签。 */
export function FormsPanel({ projectId, onOpenTask }: FormsPanelProps) {
  const { t, tText } = useT()
  const allTasks = useAppSelector(selectAllTasks)
  const projectTasks = useMemo(
    () => sortTasks(allTasks.filter((task) => task.projectId === projectId)),
    [allTasks, projectId],
  )
  const recentTasks = useMemo(
    () =>
      [...allTasks]
        .filter((task) => task.projectId === projectId)
        .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
        .slice(0, 8),
    [allTasks, projectId],
  )

  const [showTemplates, setShowTemplates] = useState(true)
  const [selectedId, setSelectedId] = useState<TaskTemplateId>('blank')
  const [recentIds, setRecentIds] = useState<TaskTemplateId[]>(() => readRecentTemplates())
  const [dialog, setDialog] = useState<FormDialogState>(null)
  const [notice, setNotice] = useState<string | null>(null)

  const rememberTemplate = (id: TaskTemplateId): void => {
    setRecentIds((current) => {
      const next = [id, ...current.filter((item) => item !== id)].slice(0, 6)
      saveRecentTemplates(next)
      return next
    })
  }

  const openCreate = (template: TaskTemplate): void => {
    setSelectedId(template.id)
    rememberTemplate(template.id)
    setNotice(null)
    setDialog({ kind: 'create', template })
  }

  const recentTemplates = useMemo(() => {
    const ordered: TaskTemplate[] = []
    for (const id of recentIds) {
      const tpl = TASK_TEMPLATES.find((item) => item.id === id)
      if (tpl !== undefined) ordered.push(tpl)
    }
    for (const tpl of TASK_TEMPLATES) {
      if (!ordered.some((item) => item.id === tpl.id)) ordered.push(tpl)
    }
    return ordered
  }, [recentIds])

  // 保留变量以表明 projectTasks 用于统计（当前卡片以任务列表为主）
  const totalTasks = projectTasks.length

  return (
    <section className="mt-2 min-h-0 flex-1 overflow-y-auto px-5 pb-5">
      <div className="mx-auto flex w-full max-w-5xl flex-col gap-5 pt-1">
        <div className="flex items-center justify-between gap-3">
          <h2 className="text-[20px] font-semibold tracking-[-0.01em]">{t('创建新表单')}</h2>
          <button
            type="button"
            onClick={() => setShowTemplates((value) => !value)}
            className="text-[12px] font-medium text-muted-foreground transition-colors hover:text-foreground"
          >
            {showTemplates ? t('隐藏模板') : t('显示模板')}
          </button>
        </div>

        {notice !== null && (
          <div className="flex items-center gap-2 rounded-xl border border-emerald-600/25 bg-emerald-500/5 px-3 py-2 text-[12px] text-emerald-700 dark:text-emerald-400">
            <span className="min-w-0 flex-1 truncate">{notice}</span>
            <button
              type="button"
              onClick={() => setNotice(null)}
              className="shrink-0 text-[11px] underline-offset-2 hover:underline"
            >
              {t('关闭')}
            </button>
          </div>
        )}

        {showTemplates && (
          <div className="rounded-2xl border border-border/70 bg-card/85 p-3 shadow-xs">
            <div className="flex flex-wrap items-center gap-2">
              {TASK_TEMPLATES.map((template) => {
                const Icon = TEMPLATE_ICONS[template.icon]
                const active = selectedId === template.id
                return (
                  <button
                    key={template.id}
                    type="button"
                    onClick={() => openCreate(template)}
                    className={cn(
                      'inline-flex h-8 items-center gap-1.5 rounded-lg border px-3 text-[12px] font-medium transition-colors',
                      active
                        ? 'border-primary bg-primary text-primary-foreground shadow-xs'
                        : 'border-border/80 bg-background text-muted-foreground hover:bg-accent hover:text-foreground',
                    )}
                  >
                    <Icon className="size-3.5 shrink-0" />
                    {tText(template.name)}
                  </button>
                )
              })}
            </div>
          </div>
        )}

        <div>
          <h3 className="mb-3 text-[15px] font-semibold">{t('最近的表单')}</h3>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
            {recentTemplates.map((template) => {
              const Icon = TEMPLATE_ICONS[template.icon]
              return (
                <button
                  key={template.id}
                  type="button"
                  onClick={() => openCreate(template)}
                  className="group flex flex-col overflow-hidden rounded-xl border border-border/70 bg-card text-left shadow-xs transition-all hover:-translate-y-0.5 hover:border-primary/40 hover:shadow-md focus-visible:ring-[3px] focus-visible:ring-ring/40 focus-visible:outline-none"
                >
                  <div className="flex h-28 items-center justify-center bg-gradient-to-br from-violet-500 via-purple-500 to-fuchsia-400">
                    <div className="flex h-20 w-16 flex-col items-center justify-center gap-1.5 rounded-md bg-card/95 p-2 shadow-sm">
                      <Icon className="size-4 text-violet-600" />
                      <span className="h-1 w-8 rounded-full bg-muted-foreground/25" />
                      <span className="h-1 w-10 rounded-full bg-muted-foreground/20" />
                      <span className="h-1 w-7 rounded-full bg-muted-foreground/20" />
                    </div>
                  </div>
                  <div className="flex flex-1 flex-col gap-1 p-3">
                    <div className="flex items-center justify-between gap-2">
                      <span className="truncate text-[13px] font-medium">
                        {tText(template.name)}
                      </span>
                      <Plus className="size-3.5 shrink-0 text-muted-foreground/50 transition-colors group-hover:text-primary" />
                    </div>
                    <p className="line-clamp-2 text-[11px] leading-5 text-muted-foreground">
                      {tText(template.description)}
                    </p>
                    <span className="mt-1 text-[10px] text-muted-foreground/65">
                      {tText(template.category)} · {t('点击打开任务表单')}
                    </span>
                  </div>
                </button>
              )
            })}
          </div>
        </div>

        <div>
          <div className="mb-3 flex items-center justify-between gap-2">
            <h3 className="text-[15px] font-semibold">
              {t('最近的任务')}
              <span className="ml-1.5 text-[11px] font-normal text-muted-foreground tabular-nums">
                {totalTasks}
              </span>
            </h3>
            <span className="text-[11px] text-muted-foreground">
              {t('点击任务以在表单大弹窗中查看 / 编辑')}
            </span>
          </div>
          {recentTasks.length === 0 ? (
            <div className="rounded-xl border border-dashed border-border/70 px-4 py-8 text-center text-[12px] text-muted-foreground">
              {t('还没有任务。选择一个模板创建第一个任务。')}
            </div>
          ) : (
            <ul className="flex flex-col divide-y divide-border/60 rounded-2xl border border-border/70 bg-card/85 px-2 shadow-xs">
              {recentTasks.map((task) => {
                const priority = PRIORITY_META[task.priority]
                return (
                  <li key={task.id} className="flex items-center gap-1 px-1">
                    <button
                      type="button"
                      onClick={() => {
                        setNotice(null)
                        setDialog({ kind: 'edit', task })
                      }}
                      className="flex min-w-0 flex-1 items-center gap-2 rounded-lg px-2 py-2.5 text-left text-[12.5px] transition-colors hover:bg-accent/50"
                    >
                      <Flag
                        className="size-3 shrink-0"
                        style={{ color: priority.color, fill: priority.color }}
                      />
                      <span className="min-w-0 flex-1 truncate">{task.title}</span>
                      <Badge
                        variant="outline"
                        className="h-4.5 shrink-0 rounded-md border-border/80 px-1.5 text-[10px] font-normal text-muted-foreground"
                      >
                        {tText(STATUS_META[task.status].label)}
                      </Badge>
                      <span className="hidden shrink-0 text-[10px] text-muted-foreground/60 sm:inline">
                        {stamp(task.updatedAt)}
                      </span>
                    </button>
                    <button
                      type="button"
                      onClick={() => onOpenTask(task.id)}
                      className="shrink-0 rounded-md px-2 py-1 text-[10.5px] text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
                    >
                      {t('详情')}
                    </button>
                  </li>
                )
              })}
            </ul>
          )}
        </div>

        <IntakeFormsManager projectId={projectId} />
      </div>

      {dialog?.kind === 'create' && (
        <TaskFormDialog
          key={`create:${dialog.template.id}`}
          defaultProjectId={projectId}
          template={dialog.template}
          onClose={() => setDialog(null)}
          onCreated={(task) => {
            setNotice(t('已创建任务「{{title}}」', { title: task.title }))
          }}
        />
      )}
      {dialog?.kind === 'edit' && (
        <TaskFormDialog
          key={`edit:${dialog.task.id}:${dialog.task.version}`}
          defaultProjectId={projectId}
          task={dialog.task}
          onClose={() => setDialog(null)}
          onSaved={(task) => {
            setNotice(t('已保存任务「{{title}}」', { title: task.title }))
          }}
        />
      )}
    </section>
  )
}
