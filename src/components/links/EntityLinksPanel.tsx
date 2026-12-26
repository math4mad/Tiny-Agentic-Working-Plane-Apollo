/**
 * 实体引用 / 反链面板：
 * - 展示当前实体的出链（引用了哪些实体）与反链（哪些实体引用了它）；
 * - 支持复制稳定 URI、点击站内深链跳转、悬空 / 不可用状态展示；
 * - 权限过滤在服务端完成，本组件不加工未授权实体。
 */
import { useMemo, useState } from 'react'
import { useQuery } from '@apollo/client/react'
import {
  ArrowUpRight,
  Check,
  ChevronDown,
  ChevronRight,
  CornerDownRight,
  Link2,
  RefreshCw,
} from 'lucide-react'
import { ENTITY_BACKLINKS_QUERY, ENTITY_LINKS_QUERY } from '@/apollo/linksGraphql'
import type { EntityLinkView } from '@/api/links'
import { Button } from '@/components/ui/button'
import { useT, type MessageKey } from '@/i18n'
import { copyToClipboard } from '@/lib/taskLink'
import { cn } from '@/lib/utils'

export interface EntityLinksPanelProps {
  uri: string
  /** 可选：当前实体标题（用于 aria label）。 */
  title?: string
  defaultOpen?: boolean
  compact?: boolean
  className?: string
}

function linkTypeLabel(type: string, t: (key: MessageKey) => string): string {
  switch (type) {
    case 'source':
      return t('来源')
    case 'derived':
      return t('派生')
    case 'relates':
      return t('相关')
    case 'blocks':
      return t('阻塞/依赖')
    case 'mentions':
      return t('提及')
    case 'attached_to':
      return t('附属')
    default:
      return type
  }
}

function kindLabel(kind: string, t: (key: MessageKey) => string): string {
  switch (kind) {
    case 'workspace':
      return t('工作区')
    case 'area':
      return t('项目分组')
    case 'project':
      return t('项目')
    case 'proposal':
      return t('提案')
    case 'task':
      return t('任务')
    case 'activity':
      return t('协作记录')
    case 'research':
      return t('Research')
    case 'stage':
      return t('Stage')
    case 'attachment':
      return t('附件')
    case 'expert':
      return t('专家')
    case 'run':
      return t('运行')
    case 'memory':
      return t('记忆')
    default:
      return kind
  }
}

export function EntityLinksPanel({
  uri,
  title,
  defaultOpen = false,
  compact = false,
  className,
}: EntityLinksPanelProps) {
  const { t } = useT()
  const [open, setOpen] = useState(defaultOpen)
  const [copied, setCopied] = useState(false)
  const linksQuery = useQuery<{ entityLinks: EntityLinkView[] }>(ENTITY_LINKS_QUERY, {
    variables: { uri },
    fetchPolicy: 'network-only',
    skip: !open,
  })
  const backlinksQuery = useQuery<{ entityBacklinks: EntityLinkView[] }>(ENTITY_BACKLINKS_QUERY, {
    variables: { uri },
    fetchPolicy: 'network-only',
    skip: !open,
  })
  const outgoing = useMemo(() => linksQuery.data?.entityLinks ?? [], [linksQuery.data])
  const incoming = useMemo(() => backlinksQuery.data?.entityBacklinks ?? [], [backlinksQuery.data])
  const loading = linksQuery.loading || backlinksQuery.loading
  const error = linksQuery.error ?? backlinksQuery.error ?? null
  const total = outgoing.length + incoming.length

  const copyUri = (): void => {
    void copyToClipboard(uri).then((ok) => {
      if (!ok) return
      setCopied(true)
      window.setTimeout(() => setCopied(false), 1200)
    })
  }

  const itemClass = cn(
    'flex flex-col gap-0.5 rounded-lg border border-border/70 bg-background/40 px-2 py-1.5 text-[11px]',
    compact && 'px-1.5 py-1 text-[10.5px]',
  )

  const renderLink = (link: EntityLinkView, direction: 'outgoing' | 'incoming') => {
    const other = direction === 'outgoing' ? link.target : link.source
    const label = other.title ?? `${other.kind} · ${other.id.slice(0, 8)}`
    const href = other.webPath
    return (
      <li key={`${direction}:${link.id}`} className={itemClass}>
        <div className="flex min-w-0 items-center gap-1.5">
          <span className="shrink-0 rounded border border-border/70 px-1 py-px text-[9px] text-muted-foreground">
            {kindLabel(other.kind, t)}
          </span>
          <span className="shrink-0 rounded bg-muted/60 px-1 py-px text-[9px] text-muted-foreground">
            {linkTypeLabel(link.linkType, t)}
          </span>
          <span className="shrink-0 text-[9px] text-muted-foreground/70">
            {link.origin === 'field' ? t('字段') : t('正文')}
          </span>
          {other.dangling || !other.exists ? (
            <span className="ml-auto shrink-0 rounded border border-amber-500/40 px-1 py-px text-[9px] text-amber-700 dark:text-amber-400">
              {t('悬空 / 已删除')}
            </span>
          ) : href !== null ? (
            <a
              href={href}
              className={cn(
                'ml-auto flex min-w-0 items-center gap-0.5 truncate font-medium text-primary hover:underline',
                compact ? 'max-w-44' : 'max-w-60',
              )}
              title={label}
            >
              <span className="truncate">{label}</span>
              <ArrowUpRight className="size-2.5 shrink-0" />
            </a>
          ) : (
            <span
              className={cn(
                'ml-auto min-w-0 truncate font-medium text-foreground/85',
                compact ? 'max-w-44' : 'max-w-60',
              )}
              title={label}
            >
              {label}
            </span>
          )}
        </div>
        <div className="flex min-w-0 items-center gap-1 text-[9.5px] text-muted-foreground">
          <code className="min-w-0 flex-1 truncate font-mono" title={other.uri}>
            {other.uri}
          </code>
          <button
            type="button"
            aria-label={t('复制 URI')}
            title={t('复制 URI')}
            onClick={() => void copyToClipboard(other.uri)}
            className="shrink-0 rounded p-0.5 hover:bg-accent hover:text-foreground"
          >
            <Link2 className="size-2.5" />
          </button>
        </div>
        {link.excerpt !== null && link.excerpt.trim().length > 0 && (
          <p className="line-clamp-1 text-[9.5px] text-muted-foreground/80">“{link.excerpt}”</p>
        )}
      </li>
    )
  }

  return (
    <section
      className={cn(
        'rounded-xl border border-border/70 bg-card/70',
        compact ? 'p-2' : 'p-2.5',
        className,
      )}
    >
      <div className="flex flex-wrap items-center gap-1.5">
        <button
          type="button"
          aria-expanded={open}
          onClick={() => setOpen((value) => !value)}
          className="flex min-w-0 flex-1 items-center gap-1.5 text-left text-[11.5px] font-medium"
        >
          {open ? (
            <ChevronDown className="size-3.5 shrink-0 text-muted-foreground" />
          ) : (
            <ChevronRight className="size-3.5 shrink-0 text-muted-foreground" />
          )}
          <CornerDownRight className="size-3.5 shrink-0 text-primary/70" />
          <span className="truncate">
            {t('引用与反链')}
            {title !== undefined ? ` · ${title}` : ''}
          </span>
          <span className="rounded-md border border-border/70 bg-background/60 px-1.5 text-[9.5px] text-muted-foreground tabular-nums">
            {t('出链 {{out}} · 反链 {{in}}', { out: outgoing.length, in: incoming.length })}
          </span>
        </button>
        <button
          type="button"
          aria-label={t('复制 URI')}
          title={uri}
          onClick={copyUri}
          className="flex size-6 shrink-0 items-center justify-center rounded text-muted-foreground/60 transition-colors hover:bg-accent hover:text-foreground"
        >
          {copied ? <Check className="size-3 text-emerald-600" /> : <Link2 className="size-3" />}
        </button>
        {open && (
          <Button
            variant="ghost"
            size="xs"
            disabled={loading}
            onClick={() => {
              void linksQuery.refetch()
              void backlinksQuery.refetch()
            }}
          >
            <RefreshCw className={cn('size-2.5', loading && 'animate-spin')} />
          </Button>
        )}
      </div>

      {open && (
        <div className="mt-2 flex flex-col gap-2">
          {error !== null && (
            <p className="text-[10.5px] text-destructive">
              {t('读取引用失败：{{error}}', { error: error.message })}
            </p>
          )}
          {loading && total === 0 ? (
            <p className="text-[10.5px] text-muted-foreground">{t('读取中')}…</p>
          ) : total === 0 ? (
            <p className="text-[10.5px] text-muted-foreground">
              {t('暂无引用或反链。可在备注 / Memo / Review / Research 中写入 workingplane:// 链接。')}
            </p>
          ) : (
            <>
              <div>
                <p className="mb-1 text-[10px] font-medium text-muted-foreground">
                  {t('出链（本实体引用）')} · {outgoing.length}
                </p>
                {outgoing.length === 0 ? (
                  <p className="text-[10px] text-muted-foreground/70">{t('暂无出链')}</p>
                ) : (
                  <ul className="flex flex-col gap-1">
                    {outgoing.map((link) => renderLink(link, 'outgoing'))}
                  </ul>
                )}
              </div>
              <div>
                <p className="mb-1 text-[10px] font-medium text-muted-foreground">
                  {t('反链（引用本实体）')} · {incoming.length}
                </p>
                {incoming.length === 0 ? (
                  <p className="text-[10px] text-muted-foreground/70">{t('暂无反向引用')}</p>
                ) : (
                  <ul className="flex flex-col gap-1">
                    {incoming.map((link) => renderLink(link, 'incoming'))}
                  </ul>
                )}
              </div>
            </>
          )}
        </div>
      )}
    </section>
  )
}
