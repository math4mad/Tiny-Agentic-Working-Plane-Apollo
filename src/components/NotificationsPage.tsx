/**
 * 通知中心页面（/notifications）：
 * - 全部 / 未读 / 高优先级三个 Tab；
 * - 已读 / 未读切换、全部已读、稍后提醒、跳转关联任务；
 * - 订阅 inboxChanged 实时刷新。
 */
import { useCallback, useEffect, useMemo, useState } from 'react'
import { useNavigate } from '@tanstack/react-router'
import {
  Bell,
  CheckCheck,
  Clock3,
  RefreshCw,
} from 'lucide-react'
import { apolloClient } from '@/apollo/client'
import { INBOX_CHANGED_SUBSCRIPTION } from '@/apollo/inboxGraphql'
import {
  fetchInbox,
  markAllNotificationsRead,
  markNotificationRead,
  snoozeNotification,
} from '@/api/inbox'
import { Button } from '@/components/ui/button'
import { ScrollArea } from '@/components/ui/scroll-area'
import { useT } from '@/i18n'
import type { Notification } from '@/domain/inbox'
import { cn } from '@/lib/utils'

type InboxTab = 'all' | 'unread' | 'priority' | 'mentions'

const KIND_LABELS: Record<Notification['kind'], string> = {
  task_assigned: '任务分配',
  task_claimed: '任务认领',
  task_status_changed: '状态变更',
  task_review_requested: '待评审',
  task_completed: '已完成',
  activity_created: '新协作记录',
  comment_created: '新评论',
  comment_mention: '@提及',
  agent_run_waiting: 'Agent 等待处理',
  agent_run_completed: 'Agent 完成',
  agent_run_failed: 'Agent 失败',
  agent_budget_alert: 'Agent 预算告警',
  intake_form_submitted: '表单提交',
}

function relativeTime(iso: string, locale: string, now: Date): string {
  const target = new Date(iso)
  if (Number.isNaN(target.getTime())) return iso
  const diffMs = target.getTime() - now.getTime()
  const abs = Math.abs(diffMs)
  const rtf = new Intl.RelativeTimeFormat(locale, { numeric: 'auto' })
  if (abs < 60_000) return rtf.format(Math.round(diffMs / 1000), 'second')
  if (abs < 3_600_000) return rtf.format(Math.round(diffMs / 60_000), 'minute')
  if (abs < 86_400_000) return rtf.format(Math.round(diffMs / 3_600_000), 'hour')
  return rtf.format(Math.round(diffMs / 86_400_000), 'day')
}

export function NotificationsPage() {
  const { locale, tText } = useT()
  const navigate = useNavigate()
  const [tab, setTab] = useState<InboxTab>('all')
  const [notifications, setNotifications] = useState<Notification[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [busyId, setBusyId] = useState<string | null>(null)

  const load = useCallback(async (): Promise<void> => {
    setLoading(true)
    setError(null)
    try {
      const filter =
        tab === 'unread'
          ? { unreadOnly: true }
          : tab === 'priority'
            ? { priority: 'high' as const }
            : tab === 'mentions'
              ? { mentionsOnly: true }
              : {}
      setNotifications(await fetchInbox(filter))
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : tText('加载通知失败'))
    } finally {
      setLoading(false)
    }
  }, [tab, tText])

  useEffect(() => {
    void load()
  }, [load])

  useEffect(() => {
    const subscription = apolloClient
      .subscribe<{ inboxChanged: { type: string } }>({ query: INBOX_CHANGED_SUBSCRIPTION })
      .subscribe({
        next: () => void load(),
        error: () => undefined,
      })
    return () => subscription.unsubscribe()
  }, [load])

  const unreadCount = useMemo(
    () => notifications.filter((notification) => notification.readAt === null).length,
    [notifications],
  )

  const openNotification = async (notification: Notification): Promise<void> => {
    if (notification.readAt === null) {
      setNotifications((current) =>
        current.map((item) =>
          item.id === notification.id ? { ...item, readAt: new Date().toISOString() } : item,
        ),
      )
      void markNotificationRead(notification.id, true).catch(() => undefined)
    }
    if (notification.taskId !== null) {
      if (notification.projectId !== null) {
        void navigate({
          to: '/projects/$projectId',
          params: { projectId: notification.projectId },
          search: { task: notification.taskId, tab: 'board' },
        })
      } else {
        void navigate({
          to: '/$view',
          params: { view: 'today' },
          search: { task: notification.taskId },
        })
      }
    }
  }

  const toggleRead = async (notification: Notification): Promise<void> => {
    setBusyId(notification.id)
    try {
      const updated = await markNotificationRead(notification.id, notification.readAt === null)
      setNotifications((current) =>
        current.map((item) => (item.id === updated.id ? updated : item)),
      )
      if (tab === 'unread' && updated.readAt !== null) {
        setNotifications((current) => current.filter((item) => item.id !== updated.id))
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : tText('操作失败，请稍后重试'))
    } finally {
      setBusyId(null)
    }
  }

  const markAll = async (): Promise<void> => {
    try {
      await markAllNotificationsRead()
      await load()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : tText('操作失败，请稍后重试'))
    }
  }

  const snooze = async (notification: Notification, value: string): Promise<void> => {
    if (value === '') return
    setBusyId(notification.id)
    try {
      let until: string
      if (value === '1h') until = new Date(Date.now() + 3_600_000).toISOString()
      else if (value === '4h') until = new Date(Date.now() + 4 * 3_600_000).toISOString()
      else if (value === 'tomorrow') {
        const tomorrow = new Date()
        tomorrow.setDate(tomorrow.getDate() + 1)
        tomorrow.setHours(9, 0, 0, 0)
        until = tomorrow.toISOString()
      } else if (value === 'clear') until = new Date(0).toISOString()
      else until = value
      await snoozeNotification(notification.id, until)
      await load()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : tText('操作失败，请稍后重试'))
    } finally {
      setBusyId(null)
    }
  }

  return (
    <main className="flex min-w-0 flex-1 flex-col overflow-hidden">
      <div className="mx-auto flex min-h-0 w-full max-w-3xl flex-1 flex-col px-7 pt-10">
        <header className="flex flex-wrap items-end justify-between gap-3 pb-1">
          <div className="flex items-center gap-2">
            <Bell className="size-5 shrink-0 text-amber-600 dark:text-amber-400" strokeWidth={2.3} />
            <h1 className="text-[22px] leading-7 font-semibold tracking-[-0.01em]">
              {tText('通知中心')}
            </h1>
            {unreadCount > 0 && (
              <span className="rounded-full bg-flag px-1.5 py-0.5 text-[10px] font-semibold text-white tabular-nums">
                {unreadCount}
              </span>
            )}
          </div>
          <div className="flex items-center gap-1.5">
            <Button variant="outline" size="xs" className="gap-1" onClick={() => void load()}>
              <RefreshCw className="size-3" />
              {tText('刷新')}
            </Button>
            <Button
              variant="outline"
              size="xs"
              className="gap-1"
              disabled={notifications.every((notification) => notification.readAt !== null)}
              onClick={() => void markAll()}
            >
              <CheckCheck className="size-3" />
              {tText('全部已读')}
            </Button>
          </div>
        </header>
        <p className="pt-0.5 pb-4 text-[12.5px] text-muted-foreground">
          {tText('任务分配、待评审、新协作记录与 Agent 运行提醒会出现在这里。')}
        </p>

        <div className="mb-3 flex items-center gap-1.5">
          {(
            [
              ['all', '全部'],
              ['mentions', '提及我的'],
              ['unread', '未读'],
              ['priority', '高优先级'],
            ] as Array<[InboxTab, string]>
          ).map(([value, label]) => (
            <button
              key={value}
              type="button"
              onClick={() => setTab(value)}
              className={cn(
                'inline-flex h-7 items-center rounded-full border px-2.5 text-[11.5px] transition-colors',
                tab === value
                  ? 'border-primary/30 bg-primary/10 font-medium text-primary'
                  : 'border-border/70 bg-card/60 text-muted-foreground hover:bg-accent hover:text-foreground',
              )}
            >
              {tText(label)}
            </button>
          ))}
        </div>

        {error !== null && (
          <div className="mb-3 rounded-lg border border-destructive/25 bg-destructive/5 px-3 py-1.5 text-xs text-destructive">
            {error}
          </div>
        )}

        {loading ? (
          <p className="px-1 py-6 text-[13px] text-muted-foreground">{tText('正在加载通知…')}</p>
        ) : notifications.length === 0 ? (
          <div className="flex flex-1 flex-col items-center justify-center gap-2 pb-16 text-center">
            <Bell className="size-6 text-muted-foreground/40" />
            <p className="text-[13px] font-medium">{tText('暂无通知')}</p>
            <p className="text-[11.5px] text-muted-foreground">
              {tText('有新的任务分配、评审或 Agent 提醒时会在这里出现。')}
            </p>
          </div>
        ) : (
          <ScrollArea className="min-h-0 flex-1">
            <ul className="flex flex-col gap-2 pb-6">
              {notifications.map((notification) => {
                const unread = notification.readAt === null
                const snoozed =
                  notification.snoozedUntil !== null &&
                  notification.snoozedUntil > new Date().toISOString()
                return (
                  <li
                    key={notification.id}
                    className={cn(
                      'rounded-xl border p-3 transition-colors',
                      unread
                        ? 'border-primary/25 bg-primary/5'
                        : 'border-border/70 bg-card/80',
                    )}
                  >
                    <div className="flex items-start gap-2.5">
                      <span
                        aria-hidden="true"
                        className={cn(
                          'mt-1.5 size-1.5 shrink-0 rounded-full',
                          unread ? 'bg-primary' : 'bg-transparent',
                        )}
                      />
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => void openNotification(notification)}
                            className="min-w-0 text-left text-[13px] font-medium hover:text-primary hover:underline"
                          >
                            {notification.title}
                          </button>
                          <span
                            className={cn(
                              'rounded-md border px-1.5 py-px text-[10px]',
                              notification.priority === 'high'
                                ? 'border-destructive/30 text-destructive'
                                : 'border-border/80 text-muted-foreground',
                            )}
                          >
                            {tText(KIND_LABELS[notification.kind])}
                          </span>
                          {snoozed && (
                            <span className="inline-flex items-center gap-0.5 text-[10px] text-muted-foreground">
                              <Clock3 className="size-3" />
                              {tText('已稍后提醒')}
                            </span>
                          )}
                        </div>
                        {notification.summary.length > 0 && (
                          <p className="mt-1 line-clamp-2 text-[12px] leading-5 text-muted-foreground">
                            {notification.summary}
                          </p>
                        )}
                        <p className="mt-1 text-[10.5px] text-muted-foreground/70">
                          {notification.actorName} · {relativeTime(notification.createdAt, locale, new Date())}
                        </p>
                      </div>
                      <div className="flex shrink-0 flex-col items-end gap-1">
                        <Button
                          variant="ghost"
                          size="xs"
                          className="h-6 px-1.5 text-[10.5px]"
                          disabled={busyId === notification.id}
                          onClick={() => void toggleRead(notification)}
                        >
                          {unread ? tText('标为已读') : tText('标为未读')}
                        </Button>
                        <select
                          className="h-6 rounded-md border border-border/70 bg-card px-1 text-[10.5px] text-muted-foreground"
                          value=""
                          disabled={busyId === notification.id}
                          onChange={(event) => void snooze(notification, event.target.value)}
                          aria-label={tText('稍后提醒')}
                        >
                          <option value="">{tText('稍后提醒…')}</option>
                          <option value="1h">{tText('1 小时后')}</option>
                          <option value="4h">{tText('4 小时后')}</option>
                          <option value="tomorrow">{tText('明天 9:00')}</option>
                          {snoozed && <option value="clear">{tText('取消稍后提醒')}</option>}
                        </select>
                      </div>
                    </div>
                  </li>
                )
              })}
            </ul>
          </ScrollArea>
        )}
      </div>
    </main>
  )
}
