/**
 * 命令面板（Linear P1-4）：⌘K / Ctrl+K 打开。
 * - 空查询展示跳转命令（视图 / 项目 / 设置）；
 * - 输入查询时调用全局搜索 API（任务 / 提案 / 文档 / Research / 专家 / Stage / 运行），遵守 private 可见性。
 */
import { useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate } from '@tanstack/react-router'
import { Search } from 'lucide-react'
import { searchWorkspace, type SearchResultItem } from '@/api/linearP1'
import { useT } from '@/i18n'
import { useAppDispatch, useAppSelector } from '@/store/hooks'
import { uiActions } from '@/store/uiSlice'
import { selectProjects } from '@/store/workspaceSelectors'

interface Command {
  id: string
  label: string
  hint: string
  run: () => void
}

const KIND_LABEL: Record<string, string> = {
  task: '任务',
  proposal: '提案',
  document: '文档',
  research: 'Research',
  expert: '专家',
  stage: 'Stage',
  run: '运行',
}

export function CommandPalette() {
  const { t, tText } = useT()
  const navigate = useNavigate()
  const dispatch = useAppDispatch()
  const projects = useAppSelector(selectProjects)
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [results, setResults] = useState<SearchResultItem[]>([])
  const [loading, setLoading] = useState(false)
  const inputRef = useRef<HTMLInputElement | null>(null)

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault()
        setOpen((value) => !value)
      } else if (event.key === 'Escape') {
        setOpen(false)
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [])

  useEffect(() => {
    if (open) {
      const timer = window.setTimeout(() => inputRef.current?.focus(), 0)
      return () => window.clearTimeout(timer)
    }
    setQuery('')
    setResults([])
    return undefined
  }, [open])

  useEffect(() => {
    if (!open || query.trim().length === 0) {
      setResults([])
      return undefined
    }
    let alive = true
    setLoading(true)
    const timer = window.setTimeout(() => {
      void searchWorkspace(query, 25)
        .then((items) => {
          if (alive) setResults(items)
        })
        .catch(() => {
          if (alive) setResults([])
        })
        .finally(() => {
          if (alive) setLoading(false)
        })
    }, 180)
    return () => {
      alive = false
      window.clearTimeout(timer)
    }
  }, [open, query])

  const close = (): void => setOpen(false)

  const commands = useMemo<Command[]>(() => {
    const list: Command[] = [
      {
        id: 'nav:today',
        label: t('前往「今天」'),
        hint: t('视图'),
        run: () => navigate({ to: '/$view', params: { view: 'today' }, search: {} }),
      },
      {
        id: 'nav:inbox',
        label: t('前往「收件箱」'),
        hint: t('视图'),
        run: () => navigate({ to: '/$view', params: { view: 'inbox' }, search: {} }),
      },
      {
        id: 'nav:notifications',
        label: t('通知中心 / Inbox'),
        hint: t('导航'),
        run: () => navigate({ to: '/notifications' }),
      },
      {
        id: 'settings:agent',
        label: t('打开 Agent 连接设置'),
        hint: t('设置'),
        run: () => dispatch(uiActions.settingsOpened('agent')),
      },
      {
        id: 'settings:guidance',
        label: t('打开 Agent guidance 设置'),
        hint: t('设置'),
        run: () => dispatch(uiActions.settingsOpened('guidance')),
      },
      {
        id: 'settings:connectors',
        label: t('打开 MCP connectors 设置'),
        hint: t('设置'),
        run: () => dispatch(uiActions.settingsOpened('connectors')),
      },
    ]
    for (const project of projects) {
      list.push({
        id: `project:${project.id}`,
        label: project.name,
        hint: t('项目'),
        run: () =>
          navigate({
            to: '/projects/$projectId',
            params: { projectId: project.id },
            search: { tab: 'overview' },
          }),
      })
    }
    return list
  }, [dispatch, navigate, projects, t])

  const filteredCommands = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (q.length === 0) return commands
    return commands.filter((command) => `${command.label} ${command.hint}`.toLowerCase().includes(q))
  }, [commands, query])

  const openResult = (item: SearchResultItem): void => {
    close()
    const projectId = item.projectId
    if (item.kind === 'task' && projectId !== null) {
      void navigate({ to: '/projects/$projectId', params: { projectId }, search: { tab: 'board', task: item.id } })
    } else if (item.kind === 'proposal' && projectId !== null) {
      void navigate({ to: '/projects/$projectId', params: { projectId }, search: { tab: 'proposals', proposal: item.id } })
    } else if (item.kind === 'document' && projectId !== null) {
      void navigate({ to: '/projects/$projectId', params: { projectId }, search: { tab: 'documents' } })
    } else if (item.kind === 'research' && projectId !== null) {
      void navigate({ to: '/projects/$projectId', params: { projectId }, search: { tab: 'research', research: item.id } })
    } else if (item.kind === 'run' && projectId !== null) {
      void navigate({ to: '/projects/$projectId', params: { projectId }, search: { tab: 'runs', run: item.id } })
    } else if (item.kind === 'expert') {
      dispatch(uiActions.settingsOpened('experts'))
    } else if (item.kind === 'stage' && projectId !== null) {
      void navigate({ to: '/projects/$projectId', params: { projectId }, search: { tab: 'stage' } })
    } else if (item.kind === 'stage') {
      void navigate({ to: '/$view', params: { view: 'today' }, search: {} })
    }
  }

  if (!open) return null

  return (
    <div className="fixed inset-0 z-[60] flex items-start justify-center bg-black/35 px-4 pt-[12vh]" role="presentation" onClick={close}>
      <div
        role="dialog"
        aria-modal="true"
        aria-label={t('命令面板')}
        className="flex w-full max-w-xl flex-col overflow-hidden rounded-2xl border border-border bg-card shadow-2xl"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="flex items-center gap-2 border-b border-border/70 px-3 py-2.5">
          <Search className="size-4 shrink-0 text-muted-foreground" />
          <input
            ref={inputRef}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter') {
                if (filteredCommands.length > 0 && results.length === 0) {
                  filteredCommands[0].run()
                  close()
                } else if (results.length > 0) {
                  openResult(results[0])
                }
              }
            }}
            placeholder={t('输入以搜索任务 / 提案 / 文档 / 专家，或跳转到项目…')}
            className="min-w-0 flex-1 bg-transparent text-[13px] outline-none placeholder:text-muted-foreground/70"
          />
          <kbd className="rounded border border-border px-1.5 py-0.5 text-[10px] text-muted-foreground">Esc</kbd>
        </div>

        <div className="max-h-[55vh] overflow-y-auto p-1.5">
          {results.length > 0 && (
            <div className="mb-1">
              <p className="px-2 py-1 text-[10.5px] font-medium uppercase tracking-wide text-muted-foreground">
                {t('搜索结果')} {loading ? '…' : ''}
              </p>
              {results.map((item) => (
                <button
                  key={`${item.kind}:${item.id}`}
                  type="button"
                  onClick={() => openResult(item)}
                  className="flex w-full items-start gap-2 rounded-lg px-2 py-1.5 text-left transition-colors hover:bg-accent/60"
                >
                  <span className="mt-0.5 w-14 shrink-0 rounded bg-muted px-1 py-0.5 text-center text-[10px] text-muted-foreground">
                    {tText(KIND_LABEL[item.kind] ?? item.kind)}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[12.5px] font-medium">{item.title}</span>
                    <span className="block truncate text-[11px] text-muted-foreground">{item.subtitle}</span>
                  </span>
                </button>
              ))}
            </div>
          )}

          {filteredCommands.length > 0 && (
            <div>
              {results.length > 0 && <div className="my-1 border-t border-border/60" />}
              <p className="px-2 py-1 text-[10.5px] font-medium uppercase tracking-wide text-muted-foreground">
                {query.trim().length > 0 ? t('命令') : t('跳转与命令')}
              </p>
              {filteredCommands.slice(0, 12).map((command) => (
                <button
                  key={command.id}
                  type="button"
                  onClick={() => {
                    command.run()
                    close()
                  }}
                  className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left transition-colors hover:bg-accent/60"
                >
                  <span className="min-w-0 flex-1 truncate text-[12.5px]">{command.label}</span>
                  <span className="shrink-0 text-[10.5px] text-muted-foreground">{command.hint}</span>
                </button>
              ))}
            </div>
          )}

          {query.trim().length > 0 && results.length === 0 && filteredCommands.length === 0 && (
            <p className="px-3 py-6 text-center text-[12px] text-muted-foreground">{t('没有匹配项')}</p>
          )}
        </div>
      </div>
    </div>
  )
}
