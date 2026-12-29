/**
 * 通知中心页面（/notifications）：
 * - 全部 / 未读 / 高优先级三个 Tab；
 * - 已读 / 未读切换、全部已读、稍后提醒、跳转关联任务；
 * - 订阅 inboxChanged 实时刷新。
 */
import { useCallback, useEffect, useMemo, useState } from 'react'
import { useNavigate } from '@tanstack/react-router'
import {
  Archive,
  ArchiveRestore,
  Bell,
  Bookmark,
  BookmarkCheck,
  CheckCheck,
  Clock3,
  Plus,
  RefreshCw,
  Send,
} from 'lucide-react'
import { apolloClient } from '@/apollo/client'
import { INBOX_CHANGED_SUBSCRIPTION } from '@/apollo/inboxGraphql'
import {
  archiveAllNotifications,
  archiveNotification,
  bookmarkNotification,
  createFollowUpTaskFromNotification,
  fetchInbox,
  fetchNotificationPreferences,
  markAllNotificationsRead,
  markNotificationRead,
  replyToNotification,
  snoozeNotification,
  updateNotificationPreferences,
} from '@/api/inbox'
import { Button } from '@/components/ui/button'
import { ScrollArea } from '@/components/ui/scroll-area'
import { useT } from '@/i18n'
import type { Notification } from '@/domain/inbox'
import { cn } from '@/lib/utils'

type InboxTab = 'all' | 'unread' | 'priority' | 'mentions' | 'bookmarked' | 'archived'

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
  project_update_reminder: '项目更新提醒',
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
  const [notice, setNotice] = useState<string | null>(null)
  const [quietStart, setQuietStart] = useState('')
  const [quietEnd, setQuietEnd] = useState('')
  const [followUpFor, setFollowUpFor] = useState<string | null>(null)
  const [followUpTitle, setFollowUpTitle] = useState('')
  const [replyFor, setReplyFor] = useState<string | null>(null)
  const [replyBody, setReplyBody] = useState('')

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
              : tab === 'bookmarked'
                ? { bookmarkedOnly: true }
                : tab === 'archived'
                  ? { archivedOnly: true }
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
    void fetchNotificationPreferences()
      .then((preference) => {
        setQuietStart(preference.quietHoursStart ?? '')
        setQuietEnd(preference.quietHoursEnd ?? '')
      })
      .catch(() => undefined)
  }, [])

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

  const saveQuietHours = async (start: string, end: string): Promise<void> => {
    setBusyId('quiet-hours')
    setError(null)
    try {
      await updateNotificationPreferences({
        quietHoursStart: start.trim().length > 0 ? start : null,
        quietHoursEnd: end.trim().length > 0 ? end : null,
      })
      setNotice(start.trim().length > 0 && end.trim().length > 0 ? tText('已保存静默时段') : tText('已关闭静默时段'))
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : tText('操作失败，请稍后重试'))
    } finally {
      setBusyId(null)
    }
  }

  const toggleArchive = async (notification: Notification): Promise<void> => {
    setBusyId(notification.id)
    setError(null)
    try {
      const archived = notification.archivedAt === null
      const updated = await archiveNotification(notification.id, archived)
      setNotifications((current) =>
        tab === 'archived' || archived
          ? current.filter((item) => item.id !== updated.id)
          : current.map((item) => (item.id === updated.id ? updated : item)),
      )
      setNotice(archived ? tText('已归档') : tText('已取消归档'))
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : tText('操作失败，请稍后重试'))
    } finally {
      setBusyId(null)
    }
  }

  const toggleBookmark = async (notification: Notification): Promise<void> => {
    setBusyId(notification.id)
    setError(null)
    try {
      const bookmarked = notification.bookmarkedAt === null
      const updated = await bookmarkNotification(notification.id, bookmarked)
      setNotifications((current) =>
        tab === 'bookmarked' && !bookmarked
          ? current.filter((item) => item.id !== updated.id)
          : current.map((item) => (item.id === updated.id ? updated : item)),
      )
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : tText('操作失败，请稍后重试'))
    } finally {
      setBusyId(null)
    }
  }

  const archiveAll = async (): Promise<void> => {
    setBusyId('archive-all')
    setError(null)
    try {
      const count = await archiveAllNotifications(false)
      setNotice(`${tText('已归档')} ${count} ${tText('条通知')}`)
      await load()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : tText('操作失败，请稍后重试'))
    } finally {
      setBusyId(null)
    }
  }

  const submitFollowUp = async (notification: Notification): Promise<void> => {
    setBusyId(notification.id)
    setError(null)
    try {
      const task = await createFollowUpTaskFromNotification(notification.id, {
        ...(followUpTitle.trim().length > 0 ? { title: followUpTitle.trim() } : {}),
      })
      setNotice(`${tText('已创建跟进任务：')}${task.title}`)
      setFollowUpFor(null)
      setFollowUpTitle('')
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : tText('操作失败，请稍后重试'))
    } finally {
      setBusyId(null)
    }
  }

  const submitReply = async (notification: Notification): Promise<void> => {
    const body = replyBody.trim()
    if (body.length === 0) return
    setBusyId(notification.id)
    setError(null)
    try {
      await replyToNotification(notification.id, body)
      setNotice(tText('回复已发布'))
      setReplyFor(null)
      setReplyBody('')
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
            <Button
              variant="outline"
              size="xs"
              className="gap-1"
              disabled={busyId === 'archive-all' || notifications.length === 0}
              onClick={() => void archiveAll()}
              title={tText('归档全部通知（清空收件箱）')}
            >
              <Archive className="size-3" />
              {tText('全部归档')}
            </Button>
          </div>
        </header>
        <p className="pt-0.5 pb-3 text-[12.5px] text-muted-foreground">
          {tText('任务分配、待评审、新协作记录与 Agent 运行提醒会出现在这里。')}
        </p>

        <details className="mb-3 rounded-xl border border-border/70 bg-card/60 px-3 py-2 text-[11.5px]">
          <summary className="cursor-pointer text-muted-foreground select-none">
            {tText('静默时段设置')}
            {(quietStart || quietEnd) && (
              <span className="ml-2 text-foreground/80">
                {quietStart} – {quietEnd}
              </span>
            )}
          </summary>
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <input
              type="time"
              aria-label={tText('静默开始时间')}
              value={quietStart}
              onChange={(event) => setQuietStart(event.target.value)}
              className="h-7 rounded-lg border border-border/70 bg-card px-2 text-[11.5px]"
            />
            <span className="text-muted-foreground">{tText('至')}</span>
            <input
              type="time"
              aria-label={tText('静默结束时间')}
              value={quietEnd}
              onChange={(event) => setQuietEnd(event.target.value)}
              className="h-7 rounded-lg border border-border/70 bg-card px-2 text-[11.5px]"
            />
            <Button
              variant="outline"
              size="xs"
              disabled={busyId === 'quiet-hours'}
              onClick={() => void saveQuietHours(quietStart, quietEnd)}
            >
              {tText('保存')}
            </Button>
            <Button
              variant="ghost"
              size="xs"
              disabled={busyId === 'quiet-hours'}
              onClick={() => {
                setQuietStart('')
                setQuietEnd('')
                void saveQuietHours('', '')
              }}
            >
              {tText('关闭静默')}
            </Button>
            <span className="text-[10.5px] text-muted-foreground/75">
              {tText('静默时段内新通知暂缓展示且不发邮件')}
            </span>
          </div>
        </details>

        <div className="mb-3 flex items-center gap-1.5">
          {(
            [
              ['all', '全部'],
              ['mentions', '提及我的'],
              ['unread', '未读'],
              ['priority', '高优先级'],
              ['bookmarked', '收藏'],
              ['archived', '已归档'],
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
        {notice !== null && (
          <div className="mb-3 rounded-lg border border-emerald-500/25 bg-emerald-500/5 px-3 py-1.5 text-xs text-emerald-700 dark:text-emerald-400">
            {notice}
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
                        <p className="mt-1 flex flex-wrap items-center gap-1.5 text-[10.5px] text-muted-foreground/70">
                          <span>
                            {notification.actorName} · {relativeTime(notification.createdAt, locale, new Date())}
                          </span>
                          {notification.bookmarkedAt !== null && (
                            <span className="inline-flex items-center gap-0.5 text-amber-600 dark:text-amber-400">
                              <BookmarkCheck className="size-3" />
                              {tText('已收藏')}
                            </span>
                          )}
                          {notification.archivedAt !== null && (
                            <span className="inline-flex items-center gap-0.5">
                              <Archive className="size-3" />
                              {tText('已归档')}
                            </span>
                          )}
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
                        <div className="flex items-center gap-0.5">
                          <Button
                            variant="ghost"
                            size="xs"
                            className="h-6 gap-0.5 px-1.5 text-[10.5px]"
                            disabled={busyId === notification.id}
                            onClick={() => void toggleBookmark(notification)}
                            title={notification.bookmarkedAt === null ? tText('收藏') : tText('取消收藏')}
                          >
                            {notification.bookmarkedAt === null ? (
                              <Bookmark className="size-3" />
                            ) : (
                              <BookmarkCheck className="size-3 text-amber-600 dark:text-amber-400" />
                            )}
                            {notification.bookmarkedAt === null ? tText('收藏') : tText('已收藏')}
                          </Button>
                          <Button
                            variant="ghost"
                            size="xs"
                            className="h-6 gap-0.5 px-1.5 text-[10.5px]"
                            disabled={busyId === notification.id}
                            onClick={() => void toggleArchive(notification)}
                            title={notification.archivedAt === null ? tText('归档') : tText('取消归档')}
                          >
                            {notification.archivedAt === null ? (
                              <Archive className="size-3" />
                            ) : (
                              <ArchiveRestore className="size-3" />
                            )}
                            {notification.archivedAt === null ? tText('归档') : tText('恢复')}
                          </Button>
                        </div>
                        <div className="flex items-center gap-0.5">
                          <Button
                            variant="ghost"
                            size="xs"
                            className="h-6 gap-0.5 px-1.5 text-[10.5px]"
                            disabled={busyId === notification.id || notification.projectId === null}
                            onClick={() => {
                              setFollowUpFor(followUpFor === notification.id ? null : notification.id)
                              setFollowUpTitle(`跟进：${notification.title}`)
                              setReplyFor(null)
                            }}
                          >
                            <Plus className="size-3" />
                            {tText('跟进任务')}
                          </Button>
                          <Button
                            variant="ghost"
                            size="xs"
                            className="h-6 gap-0.5 px-1.5 text-[10.5px]"
                            disabled={busyId === notification.id || notification.taskId === null}
                            onClick={() => {
                              setReplyFor(replyFor === notification.id ? null : notification.id)
                              setReplyBody('')
                              setFollowUpFor(null)
                            }}
                          >
                            <Send className="size-3" />
                            {tText('回复')}
                          </Button>
                        </div>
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
                    {followUpFor === notification.id && (
                      <form
                        className="mt-2 flex items-center gap-1.5 border-t border-border/60 pt-2"
                        onSubmit={(event) => {
                          event.preventDefault()
                          void submitFollowUp(notification)
                        }}
                      >
                        <input
                          value={followUpTitle}
                          onChange={(event) => setFollowUpTitle(event.target.value)}
                          aria-label={tText('跟进任务标题')}
                          placeholder={tText('跟进任务标题')}
                          maxLength={140}
                          className="h-7 min-w-0 flex-1 rounded-lg border border-border/70 bg-card px-2 text-[11.5px]"
                        />
                        <Button type="submit" size="xs" disabled={busyId === notification.id}>
                          {tText('创建跟进任务')}
                        </Button>
                      </form>
                    )}
                    {replyFor === notification.id && (
                      <form
                        className="mt-2 flex items-center gap-1.5 border-t border-border/60 pt-2"
                        onSubmit={(event) => {
                          event.preventDefault()
                          void submitReply(notification)
                        }}
                      >
                        <input
                          value={replyBody}
                          onChange={(event) => setReplyBody(event.target.value)}
                          aria-label={tText('回复评论')}
                          placeholder={tText('回复到任务讨论…')}
                          className="h-7 min-w-0 flex-1 rounded-lg border border-border/70 bg-card px-2 text-[11.5px]"
                        />
                        <Button
                          type="submit"
                          size="xs"
                          disabled={busyId === notification.id || replyBody.trim().length === 0}
                        >
                          {tText('发送回复')}
                        </Button>
                      </form>
                    )}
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
