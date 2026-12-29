/**
 * Linear P1 项目页签面板：
 * TriagePanel / AutomationsPanel / InsightsPanel / DocumentsPanel / ReviewQueuePanel。
 */
import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { MarkdownView } from '@/components/MarkdownView'
import {
  normalizeReviewQueueStateFilter,
  reviewQueueFilterStorageKey,
  type ReviewQueueState,
} from '@/domain/reviewQueue'
import { useT } from '@/i18n'
import { copyToClipboard } from '@/lib/taskLink'
import {
  addDocumentComment,
  createAutomation,
  createDocument,
  createDocumentPublicLink,
  createTriageRule,
  deleteAutomation,
  deleteDocument,
  deleteTriageRule,
  fetchAutomationRuns,
  fetchAutomations,
  exportDocument,
  fetchDocumentDiff,
  fetchDocumentTemplates,
  fetchDocuments,
  fetchDocumentVersions,
  fetchInsights,
  fetchReviewQueue,
  fetchTriageQueue,
  fetchTriageRules,
  fetchWorkflowSettings,
  restoreDocumentVersion,
  revokeDocumentPublicLink,
  rotateDocumentPublicLink,
  rotateDocumentShareToken,
  runAutomationNow,
  triageAction,
  updateAutomation,
  updateDocument,
  updateWorkflowSettings,
  type Automation,
  type AutomationRunItem,
  type DocumentDiff,
  type DocumentItem,
  type DocumentTemplate,
  type DocumentVersion,
  type ReviewQueueItem,
  type TaskInsights,
  type TriageRule,
  type WorkflowSettings,
} from '@/api/linearP1'

function PanelShell({
  title,
  subtitle,
  children,
  actions,
}: {
  title: string
  subtitle?: string
  children: ReactNode
  actions?: ReactNode
}) {
  return (
    <section className="mx-auto flex min-h-0 w-full max-w-5xl flex-1 flex-col gap-4 overflow-y-auto px-7 py-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-[15px] font-semibold">{title}</h2>
          {subtitle && <p className="mt-0.5 text-[11.5px] text-muted-foreground">{subtitle}</p>}
        </div>
        {actions}
      </div>
      {children}
    </section>
  )
}

function Badge({ children, tone = 'muted' }: { children: ReactNode; tone?: 'muted' | 'primary' | 'success' | 'warn' | 'danger' }) {
  const cls =
    tone === 'primary'
      ? 'bg-primary/10 text-primary'
      : tone === 'success'
        ? 'bg-emerald-500/10 text-emerald-600'
        : tone === 'warn'
          ? 'bg-amber-500/10 text-amber-600'
          : tone === 'danger'
            ? 'bg-destructive/10 text-destructive'
            : 'bg-muted text-muted-foreground'
  return <span className={`inline-flex items-center rounded-full px-2 py-0.5 text-[10.5px] font-medium ${cls}`}>{children}</span>
}

/* -------------------------------- Triage -------------------------------- */

interface QueueTask {
  id: string
  title: string
  notes: string
  priority: string
  origin: string
  triageState: string
  tags: string[]
  projectId: string | null
}

export function TriagePanel({ projectId }: { projectId: string }) {
  const { t } = useT()
  const [queue, setQueue] = useState<QueueTask[]>([])
  const [rules, setRules] = useState<TriageRule[]>([])
  const [settings, setSettings] = useState<WorkflowSettings | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [ruleName, setRuleName] = useState('')
  const [ruleKeyword, setRuleKeyword] = useState('')
  const [rulePriority, setRulePriority] = useState('high')
  const [busy, setBusy] = useState(false)

  const load = useCallback(async () => {
    try {
      const [q, r, s] = await Promise.all([
        fetchTriageQueue(projectId),
        fetchTriageRules(),
        fetchWorkflowSettings(projectId),
      ])
      setQueue(q as unknown as QueueTask[])
      setRules(r)
      setSettings(s)
      setError(null)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t('加载失败'))
    }
  }, [projectId, t])

  useEffect(() => {
    void load()
  }, [load])

  const runAction = async (fn: () => Promise<void>): Promise<void> => {
    setBusy(true)
    try {
      await fn()
      await load()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t('操作失败'))
    } finally {
      setBusy(false)
    }
  }

  const updateSetting = (patch: Record<string, boolean>): void => {
    if (settings === null) return
    void runAction(async () => {
      const next = await updateWorkflowSettings({
        projectId,
        ...patch,
        expectedVersion: settings.version,
      })
      setSettings(next)
    })
  }

  return (
    <PanelShell
      title={t('Triage 分诊')}
      subtitle={t('Agent / 表单 / Webhook 创建的任务可先进入分诊队列，由人工接受、拒绝、标记重复或稍后处理。')}
      actions={<Button size="xs" variant="outline" onClick={() => void load()}>{t('刷新')}</Button>}
    >
      {error && <p className="rounded-lg border border-destructive/30 bg-destructive/5 px-3 py-2 text-[12px] text-destructive">{error}</p>}

      {settings && (
        <div className="grid gap-2 rounded-xl border border-border/70 bg-card p-4 sm:grid-cols-3">
          <label className="flex items-center gap-2 text-[12px]">
            <input
              type="checkbox"
              checked={settings.triageEnabled}
              disabled={busy}
              onChange={(event) => updateSetting({ triageEnabled: event.target.checked })}
            />
            {t('启用项目 Triage 分诊')}
          </label>
          <label className="flex items-center gap-2 text-[12px]">
            <input
              type="checkbox"
              checked={settings.autoCompleteChildrenOnParentDone}
              disabled={busy}
              onChange={(event) => updateSetting({ autoCompleteChildrenOnParentDone: event.target.checked })}
            />
            {t('父任务完成时自动完成子任务')}
          </label>
          <label className="flex items-center gap-2 text-[12px]">
            <input
              type="checkbox"
              checked={settings.autoCompleteParentOnAllChildrenDone}
              disabled={busy}
              onChange={(event) => updateSetting({ autoCompleteParentOnAllChildrenDone: event.target.checked })}
            />
            {t('全部子任务完成时自动完成父任务')}
          </label>
        </div>
      )}

      <div className="rounded-xl border border-border/70 bg-card p-4">
        <h3 className="mb-2 text-[13px] font-semibold">{t('待分诊队列')} <span className="text-muted-foreground">({queue.length})</span></h3>
        {queue.length === 0 ? (
          <p className="text-[12px] text-muted-foreground">{t('当前没有待分诊任务。')}</p>
        ) : (
          <ul className="flex flex-col gap-2">
            {queue.map((task) => (
              <li key={task.id} className="flex flex-wrap items-center gap-2 rounded-lg border border-border/60 px-3 py-2">
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="truncate text-[12.5px] font-medium">{task.title}</span>
                    <Badge tone="primary">{task.origin}</Badge>
                    <Badge tone={task.priority === 'high' ? 'danger' : 'muted'}>{task.priority}</Badge>
                    {task.tags.map((tag) => (
                      <Badge key={tag}>{tag}</Badge>
                    ))}
                  </div>
                  {task.notes && <p className="mt-0.5 line-clamp-1 text-[11px] text-muted-foreground">{task.notes}</p>}
                </div>
                <div className="flex flex-wrap gap-1">
                  <Button size="xs" disabled={busy} onClick={() => void runAction(() => triageAction('accept', task.id))}>{t('接受')}</Button>
                  <Button
                    size="xs"
                    variant="outline"
                    disabled={busy}
                    onClick={() => {
                      const reason = window.prompt(t('拒绝原因'))
                      if (reason) void runAction(() => triageAction('decline', task.id, { reason }))
                    }}
                  >
                    {t('拒绝')}
                  </Button>
                  <Button
                    size="xs"
                    variant="outline"
                    disabled={busy}
                    onClick={() => {
                      const primaryTaskId = window.prompt(t('主任务 ID'))
                      if (primaryTaskId) void runAction(() => triageAction('duplicate', task.id, { primaryTaskId }))
                    }}
                  >
                    {t('重复')}
                  </Button>
                  <Button
                    size="xs"
                    variant="outline"
                    disabled={busy}
                    onClick={() => {
                      const until = new Date(Date.now() + 3_600_000).toISOString()
                      void runAction(() => triageAction('snooze', task.id, { until }))
                    }}
                  >
                    {t('稍后 1 小时')}
                  </Button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>

      <div className="rounded-xl border border-border/70 bg-card p-4">
        <h3 className="mb-2 text-[13px] font-semibold">{t('Triage 规则')}</h3>
        <div className="mb-3 flex flex-wrap items-end gap-2">
          <label className="flex flex-col gap-1 text-[11px] text-muted-foreground">
            {t('规则名称')}
            <Input value={ruleName} onChange={(e) => setRuleName(e.target.value)} placeholder={t('例如：Bug 高优')} className="h-8 w-44 text-[12px]" />
          </label>
          <label className="flex flex-col gap-1 text-[11px] text-muted-foreground">
            {t('关键词（可选）')}
            <Input value={ruleKeyword} onChange={(e) => setRuleKeyword(e.target.value)} placeholder="bug" className="h-8 w-40 text-[12px]" />
          </label>
          <label className="flex flex-col gap-1 text-[11px] text-muted-foreground">
            {t('优先级动作')}
            <select value={rulePriority} onChange={(e) => setRulePriority(e.target.value)} className="h-8 rounded-md border border-border bg-background px-2 text-[12px]">
              <option value="high">high</option>
              <option value="medium">medium</option>
              <option value="low">low</option>
            </select>
          </label>
          <Button
            size="xs"
            disabled={busy || ruleName.trim().length === 0}
            onClick={() =>
              void runAction(async () => {
                await createTriageRule({
                  name: ruleName.trim(),
                  conditions: ruleKeyword.trim() ? { keywords: [ruleKeyword.trim()] } : {},
                  actions: { priority: rulePriority },
                })
                setRuleName('')
                setRuleKeyword('')
              })
            }
          >
            {t('添加规则')}
          </Button>
        </div>
        {rules.length === 0 ? (
          <p className="text-[12px] text-muted-foreground">{t('还没有规则。')}</p>
        ) : (
          <ul className="flex flex-col gap-1.5">
            {rules.map((rule) => (
              <li key={rule.id} className="flex flex-wrap items-center gap-2 rounded-lg border border-border/60 px-3 py-1.5 text-[12px]">
                <span className="font-medium">{rule.name}</span>
                <Badge tone={rule.enabled ? 'success' : 'muted'}>{rule.enabled ? 'enabled' : 'disabled'}</Badge>
                {rule.conditions.keywords?.length ? <span className="text-muted-foreground">keywords: {rule.conditions.keywords.join(', ')}</span> : null}
                {rule.actions.priority ? <span className="text-muted-foreground">priority → {rule.actions.priority}</span> : null}
                {rule.actions.addTags?.length ? <span className="text-muted-foreground">tags + {rule.actions.addTags.join(', ')}</span> : null}
                <Button size="xs" variant="ghost" className="ml-auto text-destructive" onClick={() => void runAction(() => deleteTriageRule(rule.id))}>
                  {t('删除')}
                </Button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </PanelShell>
  )
}

/* ------------------------------ Automations ------------------------------ */

export function AutomationsPanel({ projectId }: { projectId: string }) {
  const { t } = useT()
  const [items, setItems] = useState<Automation[]>([])
  const [runs, setRuns] = useState<AutomationRunItem[]>([])
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [name, setName] = useState('')
  const [triggerType, setTriggerType] = useState<'schedule' | 'task_event' | 'webhook'>('schedule')
  const [cron, setCron] = useState('0 9 * * 1-5')
  const [timezone, setTimezone] = useState('Asia/Shanghai')
  const [event, setEvent] = useState('created')
  const [secret, setSecret] = useState('')
  const [role, setRole] = useState('research')
  const [instructions, setInstructions] = useState('')

  const load = useCallback(async () => {
    try {
      setItems(await fetchAutomations())
      setError(null)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t('加载失败'))
    }
  }, [t])

  useEffect(() => {
    void load()
  }, [load])

  useEffect(() => {
    if (selectedId === null) return
    void fetchAutomationRuns(selectedId)
      .then(setRuns)
      .catch(() => undefined)
  }, [selectedId, items])

  const submit = async (): Promise<void> => {
    if (name.trim().length === 0 || instructions.trim().length === 0) return
    setBusy(true)
    try {
      const trigger =
        triggerType === 'schedule'
          ? { type: 'schedule', cron, timezone }
          : triggerType === 'task_event'
            ? { type: 'task_event', event, filters: { projectId } }
            : { type: 'webhook', secret }
      await createAutomation({
        name: name.trim(),
        projectId,
        enabled: true,
        trigger,
        role,
        instructions: instructions.trim(),
      })
      setName('')
      setInstructions('')
      setSecret('')
      await load()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t('创建失败'))
    } finally {
      setBusy(false)
    }
  }

  const toggle = async (item: Automation): Promise<void> => {
    setBusy(true)
    try {
      await updateAutomation({ id: item.id, enabled: !item.enabled, expectedVersion: item.version })
      await load()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t('更新失败'))
    } finally {
      setBusy(false)
    }
  }

  const runNow = async (item: Automation): Promise<void> => {
    setBusy(true)
    try {
      await runAutomationNow(item.id)
      setSelectedId(item.id)
      await load()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t('运行失败'))
    } finally {
      setBusy(false)
    }
  }

  return (
    <PanelShell
      title={t('Automations 自动化')}
      subtitle={t('复用 AgentRun / Expert 执行可复用工作流；Automation 只写回 Memo / Review / Submission，不能绕过 Human 完成门禁。')}
      actions={<Button size="xs" variant="outline" onClick={() => void load()}>{t('刷新')}</Button>}
    >
      {error && <p className="rounded-lg border border-destructive/30 bg-destructive/5 px-3 py-2 text-[12px] text-destructive">{error}</p>}

      <div className="rounded-xl border border-border/70 bg-card p-4">
        <h3 className="mb-2 text-[13px] font-semibold">{t('新建 Automation')}</h3>
        <div className="grid gap-2 sm:grid-cols-2">
          <label className="flex flex-col gap-1 text-[11px] text-muted-foreground">
            {t('名称')}
            <Input value={name} onChange={(e) => setName(e.target.value)} className="h-8 text-[12px]" />
          </label>
          <label className="flex flex-col gap-1 text-[11px] text-muted-foreground">
            {t('角色')}
            <select value={role} onChange={(e) => setRole(e.target.value)} className="h-8 rounded-md border border-border bg-background px-2 text-[12px]">
              {['plan', 'coding', 'test', 'reviewer', 'research'].map((item) => (
                <option key={item} value={item}>{item}</option>
              ))}
            </select>
          </label>
          <label className="flex flex-col gap-1 text-[11px] text-muted-foreground">
            {t('触发器')}
            <select value={triggerType} onChange={(e) => setTriggerType(e.target.value as typeof triggerType)} className="h-8 rounded-md border border-border bg-background px-2 text-[12px]">
              <option value="schedule">schedule（cron）</option>
              <option value="task_event">task_event</option>
              <option value="webhook">webhook</option>
            </select>
          </label>
          {triggerType === 'schedule' ? (
            <>
              <label className="flex flex-col gap-1 text-[11px] text-muted-foreground">
                {t('Cron（分 时 日 月 周）')}
                <Input value={cron} onChange={(e) => setCron(e.target.value)} className="h-8 font-mono text-[12px]" />
              </label>
              <label className="flex flex-col gap-1 text-[11px] text-muted-foreground">
                {t('时区')}
                <Input value={timezone} onChange={(e) => setTimezone(e.target.value)} className="h-8 text-[12px]" />
              </label>
            </>
          ) : triggerType === 'task_event' ? (
            <label className="flex flex-col gap-1 text-[11px] text-muted-foreground">
              {t('任务事件')}
              <select value={event} onChange={(e) => setEvent(e.target.value)} className="h-8 rounded-md border border-border bg-background px-2 text-[12px]">
                <option value="created">created</option>
                <option value="status_changed">status_changed</option>
                <option value="assigned">assigned</option>
              </select>
            </label>
          ) : (
            <label className="flex flex-col gap-1 text-[11px] text-muted-foreground">
              {t('Webhook secret（至少 8 位）')}
              <Input value={secret} onChange={(e) => setSecret(e.target.value)} className="h-8 font-mono text-[12px]" />
            </label>
          )}
        </div>
        <label className="mt-2 flex flex-col gap-1 text-[11px] text-muted-foreground">
          {t('指令（Instructions）')}
          <textarea
            value={instructions}
            onChange={(e) => setInstructions(e.target.value)}
            rows={3}
            className="w-full rounded-md border border-border bg-background px-2 py-1.5 text-[12px]"
          />
        </label>
        <Button size="xs" className="mt-2" disabled={busy || name.trim().length === 0 || instructions.trim().length === 0} onClick={() => void submit()}>
          {t('创建 Automation')}
        </Button>
      </div>

      <div className="flex flex-col gap-2">
        {items.length === 0 ? (
          <p className="text-[12px] text-muted-foreground">{t('还没有 Automation。')}</p>
        ) : (
          items.map((item) => (
            <div key={item.id} className="rounded-xl border border-border/70 bg-card p-3">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-[13px] font-semibold">{item.name}</span>
                <Badge tone={item.enabled ? 'success' : 'muted'}>{item.enabled ? 'enabled' : 'disabled'}</Badge>
                <Badge tone="primary">{item.trigger.type}</Badge>
                <Badge>{item.role}</Badge>
                {item.projectId !== null && item.projectId !== projectId && <Badge>project {item.projectId.slice(0, 8)}</Badge>}
                <span className="ml-auto text-[10.5px] text-muted-foreground">
                  {item.lastRunAt ? `last run ${new Date(item.lastRunAt).toLocaleString()}` : 'never run'}
                </span>
              </div>
              <p className="mt-1 line-clamp-2 text-[11.5px] text-muted-foreground">{item.instructions}</p>
              <div className="mt-2 flex flex-wrap gap-1.5">
                <Button size="xs" variant="outline" disabled={busy} onClick={() => void toggle(item)}>
                  {item.enabled ? t('停用') : t('启用')}
                </Button>
                <Button size="xs" variant="outline" disabled={busy} onClick={() => void runNow(item)}>{t('立即运行')}</Button>
                <Button size="xs" variant="ghost" onClick={() => setSelectedId(item.id === selectedId ? null : item.id)}>
                  {item.id === selectedId ? t('收起历史') : t('运行历史')}
                </Button>
                <Button
                  size="xs"
                  variant="ghost"
                  className="text-destructive"
                  disabled={busy}
                  onClick={() => void deleteAutomation(item.id).then(load).catch((cause) => setError(String(cause)))}
                >
                  {t('删除')}
                </Button>
              </div>
              {item.id === selectedId && (
                <div className="mt-2 rounded-lg border border-border/60 bg-muted/20 p-2 text-[11.5px]">
                  {runs.length === 0 ? (
                    <p className="text-muted-foreground">{t('暂无运行记录（由服务端 AgentRun 派生）。')}</p>
                  ) : (
                    <ul className="flex flex-col gap-1">
                      {runs.map((run) => (
                        <li key={run.runId} className="flex flex-wrap items-center gap-2">
                          <code className="font-mono text-[10.5px]">{run.runId.slice(0, 8)}</code>
                          <span>{run.lifecycleState}</span>
                          <span className="text-muted-foreground">{new Date(run.startedAt).toLocaleString()}</span>
                          <span className="text-muted-foreground">{run.role}</span>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              )}
            </div>
          ))
        )}
      </div>
    </PanelShell>
  )
}

/* -------------------------------- Insights -------------------------------- */

const STATUS_LABELS: Record<string, string> = {
  open: '待办',
  in_progress: '进行中',
  review: '待评审',
  completed: '已完成',
}

function fmtHours(value: number | null): string {
  if (value === null) return '—'
  return `${value.toFixed(1)}h`
}

export function InsightsPanel({ projectId }: { projectId: string }) {
  const { t, tText } = useT()
  const [data, setData] = useState<TaskInsights | null>(null)
  const [error, setError] = useState<string | null>(null)

  const load = useCallback(async () => {
    try {
      setData(await fetchInsights(projectId))
      setError(null)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t('加载失败'))
    }
  }, [projectId, t])

  useEffect(() => {
    void load()
  }, [load])

  const maxStatus = useMemo(() => Math.max(1, ...(data?.byStatus.map((item) => item.count) ?? [1])), [data])

  return (
    <PanelShell
      title={t('Insights 洞察')}
      subtitle={t('只读任务与 Agent 度量：完成率、Lead / Cycle Time、Review 等待、阻塞与按委派者分布。')}
      actions={<Button size="xs" variant="outline" onClick={() => void load()}>{t('刷新')}</Button>}
    >
      {error && <p className="rounded-lg border border-destructive/30 bg-destructive/5 px-3 py-2 text-[12px] text-destructive">{error}</p>}
      {data && (
        <>
          <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
            {[
              { label: t('任务总数'), value: data.total },
              { label: t('完成率'), value: `${data.completionRate}%` },
              { label: t('平均 Lead Time'), value: fmtHours(data.avgLeadTimeHours) },
              { label: t('平均 Cycle Time'), value: fmtHours(data.avgCycleTimeHours) },
              { label: t('平均 Review 等待'), value: fmtHours(data.avgReviewWaitHours) },
              { label: t('阻塞任务'), value: data.blocked },
              { label: t('逾期任务'), value: data.overdue },
              { label: t('Pending 暂缓'), value: data.pending },
            ].map((item) => (
              <div key={item.label} className="rounded-xl border border-border/70 bg-card p-3">
                <p className="text-[11px] text-muted-foreground">{item.label}</p>
                <p className="mt-1 text-[20px] font-semibold tabular-nums">{item.value}</p>
              </div>
            ))}
          </div>

          <div className="grid gap-3 lg:grid-cols-2">
            <div className="rounded-xl border border-border/70 bg-card p-4">
              <h3 className="mb-2 text-[13px] font-semibold">{t('状态分布')}</h3>
              <div className="flex flex-col gap-2">
                {data.byStatus.map((item) => (
                  <div key={item.status} className="flex items-center gap-2 text-[12px]">
                    <span className="w-16 shrink-0 text-muted-foreground">{tText(STATUS_LABELS[item.status] ?? item.status)}</span>
                    <div className="h-2 flex-1 overflow-hidden rounded-full bg-muted">
                      <div className="h-full rounded-full bg-primary" style={{ width: `${(item.count / maxStatus) * 100}%` }} />
                    </div>
                    <span className="w-6 text-right tabular-nums">{item.count}</span>
                  </div>
                ))}
              </div>
              <h3 className="mt-4 mb-2 text-[13px] font-semibold">{t('优先级分布')}</h3>
              <div className="flex flex-wrap gap-2">
                {data.byPriority.map((item) => (
                  <Badge key={item.priority} tone={item.priority === 'high' ? 'danger' : 'muted'}>
                    {item.priority}: {item.count}
                  </Badge>
                ))}
              </div>
            </div>

            <div className="rounded-xl border border-border/70 bg-card p-4">
              <h3 className="mb-2 text-[13px] font-semibold">{t('按委派者（Agent / Expert）')}</h3>
              {data.byDelegate.length === 0 ? (
                <p className="text-[12px] text-muted-foreground">{t('暂无数据')}</p>
              ) : (
                <ul className="flex flex-col gap-1.5 text-[12px]">
                  {data.byDelegate.map((item) => (
                    <li key={item.key} className="flex items-center gap-2">
                      <Badge tone={item.kind === 'unassigned' ? 'muted' : 'primary'}>{item.kind}</Badge>
                      <span className="truncate">{tText(item.label)}</span>
                      <span className="ml-auto text-muted-foreground tabular-nums">
                        {item.completed}/{item.count} · in progress {item.inProgress}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        </>
      )}
    </PanelShell>
  )
}

/* ------------------------------- Documents ------------------------------- */

type DocumentViewMode = 'edit' | 'render' | 'split'

const DOCUMENT_VIEW_MODE_KEY = 'working-plane.documents.view-mode.v1'

/** 读取上次保存的文档视图模式（默认编辑）。 */
function readDocumentViewMode(): DocumentViewMode {
  try {
    const raw = localStorage.getItem(DOCUMENT_VIEW_MODE_KEY)
    return raw === 'render' || raw === 'split' ? raw : 'edit'
  } catch {
    return 'edit'
  }
}

/** 文档视图模式切换按钮样式。 */
function documentViewTabClass(active: boolean): string {
  return `rounded px-2 py-0.5 text-[10.5px] font-medium transition-colors ${
    active
      ? 'bg-background text-foreground shadow-sm'
      : 'text-muted-foreground hover:text-foreground'
  }`
}

export function DocumentsPanel({ projectId }: { projectId: string }) {
  const { t, tText } = useT()
  const [documents, setDocuments] = useState<DocumentItem[]>([])
  const [templates, setTemplates] = useState<DocumentTemplate[]>([])
  const [versions, setVersions] = useState<DocumentVersion[]>([])
  const [selected, setSelected] = useState<DocumentItem | null>(null)
  const [title, setTitle] = useState('')
  const [body, setBody] = useState('')
  const [tagsText, setTagsText] = useState('')
  const [comment, setComment] = useState('')
  const [newTitle, setNewTitle] = useState('')
  const [templateId, setTemplateId] = useState('blank')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [showVersions, setShowVersions] = useState(false)
  const [diff, setDiff] = useState<DocumentDiff | null>(null)
  /** 文档正文视图：编辑原文 / Markdown 渲染 / 编辑+渲染分屏。 */
  const [viewMode, setViewMode] = useState<DocumentViewMode>(readDocumentViewMode)

  useEffect(() => {
    try {
      localStorage.setItem(DOCUMENT_VIEW_MODE_KEY, viewMode)
    } catch {
      // 本地存储不可用时仅在当前会话生效。
    }
  }, [viewMode])

  const load = useCallback(async () => {
    try {
      const [docs, tpls] = await Promise.all([fetchDocuments(projectId), fetchDocumentTemplates()])
      setDocuments(docs)
      setTemplates(tpls)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t('加载失败'))
    }
  }, [projectId, t])

  useEffect(() => {
    void load()
  }, [load])

  const selectDoc = (doc: DocumentItem): void => {
    setSelected(doc)
    setTitle(doc.title)
    setBody(doc.body)
    setTagsText(doc.tags.join(', '))
    setShowVersions(false)
    setVersions([])
    setDiff(null)
  }

  const create = async (): Promise<void> => {
    if (newTitle.trim().length === 0) return
    setBusy(true)
    try {
      const doc = await createDocument({
        scope: 'project',
        projectId,
        title: newTitle.trim(),
        templateId,
      })
      setNewTitle('')
      await load()
      selectDoc(doc)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t('创建失败'))
    } finally {
      setBusy(false)
    }
  }

  const downloadExport = async (format: 'markdown' | 'html'): Promise<void> => {
    if (selected === null) return
    setBusy(true)
    try {
      const exported = await exportDocument(selected.id, format)
      const blob = new Blob([exported.content], { type: exported.contentType })
      const url = URL.createObjectURL(blob)
      const link = document.createElement('a')
      link.href = url
      link.download = exported.filename
      link.click()
      URL.revokeObjectURL(url)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t('导出失败'))
    } finally {
      setBusy(false)
    }
  }

  const save = async (): Promise<void> => {
    if (selected === null) return
    setBusy(true)
    try {
      const updated = await updateDocument({
        id: selected.id,
        title,
        body,
        tags: tagsText.split(/[,，]/).map((tag) => tag.trim()).filter(Boolean),
        expectedVersion: selected.version,
      })
      setSelected(updated)
      await load()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t('保存失败'))
    } finally {
      setBusy(false)
    }
  }

  return (
    <PanelShell
      title={t('Documents 知识文档')}
      subtitle={t('项目知识库：模板、嵌套、版本历史、评论与受权限控制的分享链接；正文中的工作区 URI 自动进入反链索引。')}
      actions={<Button size="xs" variant="outline" onClick={() => void load()}>{t('刷新')}</Button>}
    >
      {error && <p className="rounded-lg border border-destructive/30 bg-destructive/5 px-3 py-2 text-[12px] text-destructive">{error}</p>}
      <div className="grid gap-3 lg:grid-cols-[260px_1fr]">
        <div className="flex flex-col gap-2">
          <div className="rounded-xl border border-border/70 bg-card p-3">
            <h3 className="mb-2 text-[12.5px] font-semibold">{t('新建文档')}</h3>
            <div className="flex flex-col gap-1.5">
              <Input value={newTitle} onChange={(e) => setNewTitle(e.target.value)} placeholder={t('文档标题')} className="h-8 text-[12px]" />
              <select value={templateId} onChange={(e) => setTemplateId(e.target.value)} className="h-8 rounded-md border border-border bg-background px-2 text-[12px]">
                {templates.map((tpl) => (
                  <option key={tpl.id} value={tpl.id}>{tText(tpl.name)}</option>
                ))}
              </select>
              <Button size="xs" disabled={busy || newTitle.trim().length === 0} onClick={() => void create()}>{t('创建')}</Button>
            </div>
          </div>
          <div className="rounded-xl border border-border/70 bg-card p-2">
            {documents.length === 0 ? (
              <p className="p-1 text-[12px] text-muted-foreground">{t('还没有项目文档。')}</p>
            ) : (
              <ul className="flex flex-col gap-1">
                {documents.map((doc) => (
                  <li key={doc.id}>
                    <button
                      type="button"
                      onClick={() => selectDoc(doc)}
                      className={`flex w-full items-center gap-1.5 rounded-lg px-2 py-1.5 text-left text-[12px] transition-colors ${
                        selected?.id === doc.id ? 'bg-primary/10 text-primary' : 'hover:bg-accent/60'
                      }`}
                    >
                      {doc.parentId && <span className="text-muted-foreground">↳</span>}
                      <span className="truncate">{doc.title}</span>
                      <span className="ml-auto text-[10px] text-muted-foreground">v{doc.version}</span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>

        <div className="rounded-xl border border-border/70 bg-card p-4">
          {selected === null ? (
            <p className="text-[12px] text-muted-foreground">{t('选择或新建一篇文档开始编辑。')}</p>
          ) : (
            <div className="flex flex-col gap-2.5">
              <div className="flex flex-wrap items-center gap-2">
                <Input value={title} onChange={(e) => setTitle(e.target.value)} className="h-9 max-w-md text-[14px] font-semibold" />
                <Badge>v{selected.version}</Badge>
                <Button size="xs" disabled={busy} onClick={() => void save()}>{t('保存')}</Button>
                <Button
                  size="xs"
                  variant="outline"
                  onClick={() => {
                    setShowVersions((value) => !value)
                    if (!showVersions) void fetchDocumentVersions(selected.id).then(setVersions).catch(() => undefined)
                  }}
                >
                  {t('版本历史')}
                </Button>
                <Button size="xs" variant="outline" disabled={busy} onClick={() => void downloadExport('markdown')}>
                  {t('导出 Markdown')}
                </Button>
                <Button size="xs" variant="outline" disabled={busy} onClick={() => void downloadExport('html')}>
                  {t('导出 HTML')}
                </Button>
                <Button
                  size="xs"
                  variant="outline"
                  onClick={() => {
                    const url = `${window.location.origin}/projects/${projectId}?tab=documents`
                    void copyToClipboard(`${url}\nshareToken=${selected.shareToken}\n${selected.uri}`)
                  }}
                >
                  {t('复制分享信息')}
                </Button>
                {selected.publicShareToken === null ? (
                  <Button
                    size="xs"
                    variant="outline"
                    disabled={busy || selected.visibility === 'private'}
                    onClick={() =>
                      void createDocumentPublicLink(selected.id)
                        .then((doc) => setSelected(doc))
                        .catch((cause) => setError(String(cause)))
                    }
                  >
                    {t('开启公开只读页')}
                  </Button>
                ) : (
                  <>
                    <Button
                      size="xs"
                      variant="outline"
                      onClick={() =>
                        void copyToClipboard(`${window.location.origin}/doc/${selected.publicShareToken}`)
                      }
                    >
                      {t('复制公开链接')}
                    </Button>
                    <Button
                      size="xs"
                      variant="ghost"
                      onClick={() =>
                        void rotateDocumentPublicLink(selected.id)
                          .then((doc) => setSelected(doc))
                          .catch((cause) => setError(String(cause)))
                      }
                    >
                      {t('轮换公开 token')}
                    </Button>
                    <Button
                      size="xs"
                      variant="ghost"
                      className="text-destructive"
                      onClick={() =>
                        void revokeDocumentPublicLink(selected.id)
                          .then((doc) => setSelected(doc))
                          .catch((cause) => setError(String(cause)))
                      }
                    >
                      {t('撤销公开链接')}
                    </Button>
                  </>
                )}
                <Button
                  size="xs"
                  variant="ghost"
                  onClick={() => void rotateDocumentShareToken(selected.id).then((doc) => setSelected(doc)).catch((cause) => setError(String(cause)))}
                >
                  {t('轮换分享 token')}
                </Button>
                <Button
                  size="xs"
                  variant="ghost"
                  className="text-destructive"
                  onClick={() =>
                    void deleteDocument(selected.id)
                      .then(() => {
                        setSelected(null)
                        return load()
                      })
                      .catch((cause) => setError(String(cause)))
                  }
                >
                  {t('删除')}
                </Button>
              </div>
              <Input value={tagsText} onChange={(e) => setTagsText(e.target.value)} placeholder={t('标签（逗号分隔）')} className="h-8 text-[12px]" />
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-[11px] text-muted-foreground">
                  {viewMode === 'edit'
                    ? t('原文')
                    : viewMode === 'render'
                      ? t('渲染')
                      : t('分屏')}
                </span>
                <div
                  role="group"
                  aria-label={t('文档视图')}
                  className="flex items-center gap-0.5 rounded-md border border-border/70 bg-muted/40 p-0.5"
                >
                  <button
                    type="button"
                    title={t('编辑')}
                    aria-pressed={viewMode === 'edit'}
                    onClick={() => setViewMode('edit')}
                    className={documentViewTabClass(viewMode === 'edit')}
                  >
                    {t('编辑')}
                  </button>
                  <button
                    type="button"
                    title={t('渲染')}
                    aria-pressed={viewMode === 'render'}
                    onClick={() => setViewMode('render')}
                    className={documentViewTabClass(viewMode === 'render')}
                  >
                    {t('渲染')}
                  </button>
                  <button
                    type="button"
                    title={t('分屏')}
                    aria-pressed={viewMode === 'split'}
                    onClick={() => setViewMode('split')}
                    className={documentViewTabClass(viewMode === 'split')}
                  >
                    {t('分屏')}
                  </button>
                </div>
              </div>
              {viewMode === 'edit' ? (
                <textarea
                  value={body}
                  onChange={(e) => setBody(e.target.value)}
                  rows={14}
                  aria-label={t('文档正文')}
                  className="w-full rounded-lg border border-border bg-background p-3 font-mono text-[12px] leading-relaxed"
                />
              ) : viewMode === 'render' ? (
                <div className="min-h-[360px] rounded-lg border border-border bg-background p-4">
                  <MarkdownView markdown={body} />
                </div>
              ) : (
                <div className="grid gap-2 lg:grid-cols-2">
                  <textarea
                    value={body}
                    onChange={(e) => setBody(e.target.value)}
                    rows={14}
                    aria-label={t('文档正文')}
                    className="min-h-[360px] w-full rounded-lg border border-border bg-background p-3 font-mono text-[12px] leading-relaxed"
                  />
                  <div className="min-h-[360px] overflow-auto rounded-lg border border-border bg-background p-4">
                    <MarkdownView markdown={body} />
                  </div>
                </div>
              )}
              {showVersions && (
                <div className="rounded-lg border border-border/60 bg-muted/20 p-2 text-[11.5px]">
                  <p className="mb-1 font-medium">{t('版本历史')}</p>
                  <ul className="flex flex-col gap-1">
                    {versions.map((version) => (
                      <li key={version.version} className="flex items-center gap-2">
                        <span className="font-mono">v{version.version}</span>
                        <span className="text-muted-foreground">{new Date(version.updatedAt).toLocaleString()}</span>
                        <span className="text-muted-foreground">{version.updatedBy}</span>
                        <span className="truncate">{version.title}</span>
                        {version.version !== selected.version && (
                          <>
                            <Button
                              size="xs"
                              variant="ghost"
                              onClick={() =>
                                void fetchDocumentDiff(selected.id, version.version, selected.version)
                                  .then(setDiff)
                                  .catch((cause) => setError(String(cause)))
                              }
                            >
                              {t('对比当前')}
                            </Button>
                            <Button
                              size="xs"
                              variant="ghost"
                              onClick={() =>
                                void restoreDocumentVersion(selected.id, version.version, selected.version)
                                  .then((doc) => {
                                    setSelected(doc)
                                    setTitle(doc.title)
                                    setBody(doc.body)
                                    setDiff(null)
                                    return load()
                                  })
                                  .catch((cause) => setError(String(cause)))
                              }
                            >
                              {t('恢复')}
                            </Button>
                          </>
                        )}
                      </li>
                    ))}
                  </ul>
                  {diff !== null && (
                    <div className="mt-2 rounded-md border border-border/60 bg-background p-2">
                      <p className="mb-1 font-mono text-[11px]">
                        v{diff.fromVersion} → v{diff.toVersion} · +{diff.additions} / -{diff.deletions}
                        <button type="button" className="ml-2 text-muted-foreground underline" onClick={() => setDiff(null)}>
                          {t('关闭')}
                        </button>
                      </p>
                      <pre className="max-h-64 overflow-auto whitespace-pre-wrap font-mono text-[11px] leading-relaxed">
                        {diff.lines.map((line, index) => (
                          <div
                            key={index}
                            className={
                              line.type === 'added'
                                ? 'bg-emerald-500/10 text-emerald-700'
                                : line.type === 'removed'
                                  ? 'bg-destructive/10 text-destructive'
                                  : 'text-muted-foreground'
                            }
                          >
                            {line.type === 'added' ? '+ ' : line.type === 'removed' ? '- ' : '  '}
                            {line.text}
                          </div>
                        ))}
                      </pre>
                    </div>
                  )}
                </div>
              )}
              <div className="rounded-lg border border-border/60 p-3">
                <p className="mb-1.5 text-[12px] font-medium">{t('评论')} ({selected.comments.length})</p>
                <ul className="mb-2 flex flex-col gap-1 text-[11.5px]">
                  {selected.comments.map((item) => (
                    <li key={item.id}>
                      <span className="font-medium">{item.authorName}</span>: {item.body}
                      <span className="ml-1 text-muted-foreground">{new Date(item.createdAt).toLocaleString()}</span>
                    </li>
                  ))}
                </ul>
                <div className="flex gap-1.5">
                  <Input value={comment} onChange={(e) => setComment(e.target.value)} placeholder={t('写下评论…')} className="h-8 text-[12px]" />
                  <Button
                    size="xs"
                    disabled={busy || comment.trim().length === 0}
                    onClick={() =>
                      void addDocumentComment(selected.id, comment.trim())
                        .then((doc) => {
                          setSelected(doc)
                          setComment('')
                          return load()
                        })
                        .catch((cause) => setError(String(cause)))
                    }
                  >
                    {t('评论')}
                  </Button>
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </PanelShell>
  )
}

/* ------------------------------ Review queue ------------------------------ */

const QUEUE_STATE_META: Record<string, { label: string; tone: 'muted' | 'primary' | 'success' | 'warn' | 'danger' }> = {
  pending_human: { label: '待人工评审', tone: 'warn' },
  agent_reviewing: { label: 'Agent 审阅中', tone: 'primary' },
  approved: { label: '已通过', tone: 'success' },
  changes_requested: { label: '需修改', tone: 'danger' },
}

/** 读取某个项目上次选择的 Review 队列状态筛选。 */
function readReviewStateFilter(projectId: string): ReviewQueueState | '' {
  try {
    return normalizeReviewQueueStateFilter(
      localStorage.getItem(reviewQueueFilterStorageKey(projectId)),
    )
  } catch {
    return ''
  }
}

export function ReviewQueuePanel({
  projectId,
  onOpenTask,
  refreshKey,
}: {
  projectId: string
  onOpenTask: (id: string) => void
  /** 任务状态 / 版本变化时变化；用于自动重新派生队列，无需手动刷新。 */
  refreshKey?: string
}) {
  const { t, tText } = useT()
  const [items, setItems] = useState<ReviewQueueItem[]>([])
  const [stateFilter, setStateFilter] = useState<ReviewQueueState | ''>(() =>
    readReviewStateFilter(projectId),
  )
  const [error, setError] = useState<string | null>(null)

  // 切换项目时读取该项目持久化的筛选；选择变化时写入 localStorage，刷新不丢失。
  useEffect(() => {
    setStateFilter(readReviewStateFilter(projectId))
  }, [projectId])

  const changeStateFilter = (value: string): void => {
    const next = normalizeReviewQueueStateFilter(value)
    setStateFilter(next)
    try {
      localStorage.setItem(reviewQueueFilterStorageKey(projectId), next)
    } catch {
      // 本地存储不可用时仅当前会话生效。
    }
  }

  const load = useCallback(async () => {
    try {
      setItems(await fetchReviewQueue({ projectId, state: stateFilter || null }))
      setError(null)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t('加载失败'))
    }
  }, [projectId, stateFilter, t])

  useEffect(() => {
    void load()
  }, [load, refreshKey])

  return (
    <PanelShell
      title={t('Review 队列')}
      subtitle={t('按待人工评审 / Agent 审阅中 / 已通过 / 需修改筛选任务，并展示最新提交的 PR / commit / branch 关联。')}
      actions={
        <div className="flex items-center gap-1.5">
          <select
            value={stateFilter}
            onChange={(e) => changeStateFilter(e.target.value)}
            className="h-7 rounded-md border border-border bg-background px-2 text-[11.5px]"
          >
            <option value="">{t('全部状态')}</option>
            <option value="pending_human">{t('待人工评审')}</option>
            <option value="agent_reviewing">{t('Agent 审阅中')}</option>
            <option value="approved">{t('已通过')}</option>
            <option value="changes_requested">{t('需修改')}</option>
          </select>
          <Button size="xs" variant="outline" onClick={() => void load()}>{t('刷新')}</Button>
        </div>
      }
    >
      {error && <p className="rounded-lg border border-destructive/30 bg-destructive/5 px-3 py-2 text-[12px] text-destructive">{error}</p>}
      {items.length === 0 ? (
        <p className="text-[12px] text-muted-foreground">{t('当前没有需要评审的任务。')}</p>
      ) : (
        <ul className="flex flex-col gap-2">
          {items.map((item) => {
            const meta = QUEUE_STATE_META[item.state]
            return (
              <li key={item.task.id} className="rounded-xl border border-border/70 bg-card p-3">
                <div className="flex flex-wrap items-center gap-2">
                  <Badge tone={meta.tone}>{tText(meta.label)}</Badge>
                  <span className="text-[13px] font-semibold">{item.task.title}</span>
                  <span className="text-[11px] text-muted-foreground">status={item.task.status} · review={item.task.reviewStatus}</span>
                  <Button size="xs" variant="outline" className="ml-auto" onClick={() => onOpenTask(item.task.id)}>
                    {t('打开任务')}
                  </Button>
                </div>
                <div className="mt-1 flex flex-wrap items-center gap-2 text-[11.5px] text-muted-foreground">
                  <span>{t('评论数')}: {item.reviewCount}</span>
                  {item.lastReviewAt && (
                    <span>{t('最近评论')}: {new Date(item.lastReviewAt).toLocaleString()} · {item.lastReviewer?.name ?? '—'}</span>
                  )}
                  {item.activeRunId && <span>run {item.activeRunId.slice(0, 8)}</span>}
                  {item.codeLinks?.prUrl && (
                    <a href={item.codeLinks.prUrl} target="_blank" rel="noreferrer" className="text-primary hover:underline">
                      PR
                    </a>
                  )}
                  {item.codeLinks?.commitUrl && (
                    <a href={item.codeLinks.commitUrl} target="_blank" rel="noreferrer" className="text-primary hover:underline">
                      commit
                    </a>
                  )}
                  {item.codeLinks?.branch && <code className="rounded bg-muted px-1 font-mono">{item.codeLinks.branch}</code>}
                  {!item.codeLinks && item.latestSubmission && (
                    <span>latest {item.latestSubmission.hash || item.latestSubmission.id.slice(0, 8)}</span>
                  )}
                </div>
              </li>
            )
          })}
        </ul>
      )}
    </PanelShell>
  )
}

