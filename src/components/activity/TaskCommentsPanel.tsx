/**
 * 任务讨论区（Plane P0-1b）：任务级评论线程、@提及、编辑/删除与实时刷新。
 *
 * - 与 Memo / Submission / Review / Acceptance 证据类型并存；
 * - 支持一层回复：顶层评论可回复，回复不能继续嵌套；
 * - @提及支持从工作区成员 / Agent 列表选择，也兼容正文手工输入 @username；
 * - 订阅 taskCommentChanged 实时刷新；被 @ 的 Agent 当前仅接收通知，不自动触发运行。
 */
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { useQuery } from '@apollo/client/react'
import {
  AtSign,
  Bot,
  CornerDownRight,
  MessageSquare,
  Pencil,
  Send,
  Trash2,
  UserRound,
} from 'lucide-react'
import { apolloClient } from '@/apollo/client'
import { AGENTS_QUERY } from '@/apollo/agentsGraphql'
import { ME_QUERY, USERS_QUERY } from '@/apollo/authGraphql'
import { TASK_COMMENT_CHANGED_SUBSCRIPTION } from '@/apollo/taskCommentGraphql'
import {
  addTaskComment,
  fetchTaskComments,
  removeTaskComment,
  saveTaskComment,
} from '@/api/taskComments'
import { MarkdownView } from '@/components/MarkdownView'
import { SectionHeader, stamp } from '@/components/activity/TaskActivityParts'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import type { Task } from '@/domain/task'
import type { TaskComment } from '@/domain/taskComment'
import { useT } from '@/i18n'
import { cn } from '@/lib/utils'

interface MentionTarget {
  id: string
  kind: 'human' | 'agent'
  name: string
  username: string | null
  label: string
}

function sortComments(comments: readonly TaskComment[]): TaskComment[] {
  return [...comments].sort((a, b) => a.createdAt.localeCompare(b.createdAt))
}

function mentionLabel(target: MentionTarget): string {
  return `@${target.username ?? target.name}`
}

function detectMentionQuery(
  value: string,
  caret: number,
): { query: string; start: number } | null {
  const before = value.slice(0, caret)
  const match = /(?:^|[\s(])@([^\s@]{0,32})$/.exec(before)
  if (match === null) return null
  const query = match[1]
  const start = caret - query.length - 1
  return { query, start }
}

/** 评论输入框：Markdown 文本 + @成员/Agent 选择器 + Ctrl/Cmd+Enter 提交。 */
function CommentComposer({
  initialBody = '',
  initialMentions = [],
  targets,
  submitLabel,
  placeholder,
  busy,
  onSubmit,
  onCancel,
}: {
  initialBody?: string
  initialMentions?: MentionTarget[]
  targets: MentionTarget[]
  submitLabel: string
  placeholder: string
  busy: boolean
  onSubmit: (input: { body: string; mentions: string[] }) => Promise<void>
  onCancel?: () => void
}) {
  const { t } = useT()
  const [value, setValue] = useState(initialBody)
  const [selected, setSelected] = useState<MentionTarget[]>(initialMentions)
  const [mentionState, setMentionState] = useState<{ query: string; start: number } | null>(null)
  const [error, setError] = useState<string | null>(null)
  const textareaRef = useRef<HTMLTextAreaElement | null>(null)

  const suggestions = useMemo(() => {
    if (mentionState === null) return []
    const query = mentionState.query.trim().toLowerCase()
    const pool = targets.filter((target) => {
      const haystack = `${target.name} ${target.username ?? ''}`.toLowerCase()
      return query.length === 0 || haystack.includes(query)
    })
    return pool.slice(0, 8)
  }, [mentionState, targets])

  const syncMentionState = (nextValue: string, caret: number): void => {
    setMentionState(detectMentionQuery(nextValue, caret))
  }

  const pickMention = (target: MentionTarget): void => {
    if (mentionState === null) return
    const area = textareaRef.current
    const caret = area?.selectionStart ?? value.length
    const label = mentionLabel(target)
    const insertion = `${label} `
    const nextValue = `${value.slice(0, mentionState.start)}${insertion}${value.slice(caret)}`
    setValue(nextValue)
    setSelected((current) =>
      current.some((item) => item.id === target.id && item.kind === target.kind)
        ? current
        : [...current, target],
    )
    setMentionState(null)
    window.requestAnimationFrame(() => {
      const el = textareaRef.current
      if (el === null) return
      const nextCaret = mentionState.start + insertion.length
      el.focus()
      el.setSelectionRange(nextCaret, nextCaret)
    })
  }

  const submit = async (): Promise<void> => {
    const body = value.trim()
    if (body.length === 0) {
      setError(t('请输入评论内容'))
      return
    }
    setError(null)
    const mentions = selected
      .filter((target) => {
        const label = mentionLabel(target)
        return body.includes(label) || body.includes(`@${target.name}`)
      })
      .map((target) => target.id)
    try {
      await onSubmit({ body, mentions })
      if (initialBody.length === 0) {
        setValue('')
        setSelected([])
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t('发表评论失败'))
    }
  }

  return (
    <div className="relative flex flex-col gap-1.5">
      <Textarea
        ref={textareaRef}
        value={value}
        placeholder={placeholder}
        rows={3}
        className="min-h-16 resize-y py-2 text-[12px] leading-5"
        onChange={(event) => {
          const nextValue = event.target.value
          setValue(nextValue)
          syncMentionState(nextValue, event.target.selectionStart ?? nextValue.length)
        }}
        onClick={(event) => {
          const target = event.currentTarget
          syncMentionState(target.value, target.selectionStart ?? target.value.length)
        }}
        onKeyUp={(event) => {
          if (event.key === 'Escape') {
            setMentionState(null)
            return
          }
          if ((event.metaKey || event.ctrlKey) && event.key === 'Enter') {
            event.preventDefault()
            void submit()
          }
        }}
        onBlur={() => window.setTimeout(() => setMentionState(null), 120)}
        aria-label={placeholder}
      />
      {mentionState !== null && suggestions.length > 0 && (
        <div className="absolute top-full left-0 z-30 mt-1 max-h-56 w-64 overflow-y-auto rounded-lg border border-border bg-popover p-1 shadow-md">
          {suggestions.map((target) => (
            <button
              key={`${target.kind}:${target.id}`}
              type="button"
              className="flex w-full items-center gap-1.5 rounded-md px-2 py-1 text-left text-[11.5px] hover:bg-accent"
              onMouseDown={(event) => {
                event.preventDefault()
                pickMention(target)
              }}
            >
              {target.kind === 'agent' ? (
                <Bot className="size-3 text-muted-foreground" />
              ) : (
                <UserRound className="size-3 text-muted-foreground" />
              )}
              <span className="truncate">{target.name}</span>
              {target.username !== null && (
                <span className="truncate text-[10px] text-muted-foreground">
                  @{target.username}
                </span>
              )}
            </button>
          ))}
        </div>
      )}
      {error !== null && <p className="text-[11px] text-destructive">{error}</p>}
      <div className="flex items-center justify-between gap-2">
        <span className="flex items-center gap-1 text-[10px] text-muted-foreground/70">
          <AtSign className="size-2.5" />
          {t('支持 Markdown 与 @提及成员 / Agent')}
        </span>
        <div className="flex items-center gap-1.5">
          {onCancel !== undefined && (
            <Button variant="ghost" size="xs" onClick={onCancel} disabled={busy}>
              {t('取消')}
            </Button>
          )}
          <Button size="xs" className="gap-1" onClick={() => void submit()} disabled={busy}>
            <Send className="size-2.5" />
            {submitLabel}
          </Button>
        </div>
      </div>
    </div>
  )
}

/** 任务讨论区属性。 */
export interface TaskCommentsPanelProps {
  task: Task
}

/** 任务详情里的「讨论」区。 */
export function TaskCommentsPanel({ task }: TaskCommentsPanelProps) {
  const { t } = useT()
  const [comments, setComments] = useState<TaskComment[]>([])
  const [totalCount, setTotalCount] = useState(0)
  const [nextCursor, setNextCursor] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [loadingMore, setLoadingMore] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [replyTo, setReplyTo] = useState<string | null>(null)
  const [editingId, setEditingId] = useState<string | null>(null)
  const commentsRef = useRef<TaskComment[]>([])

  const { data: usersData } = useQuery<{
    users: Array<{ id: string; username: string; name: string }>
  }>(USERS_QUERY, { fetchPolicy: 'cache-first' })
  const { data: agentsData } = useQuery<{
    agents: Array<{ id: string; name: string; modelId: string | null }>
  }>(AGENTS_QUERY, { fetchPolicy: 'cache-first' })
  const { data: meData } = useQuery<{ me: { id: string } | null }>(ME_QUERY, {
    fetchPolicy: 'cache-first',
  })
  const me = meData?.me ?? null

  const targets = useMemo<MentionTarget[]>(() => {
    const humanTargets = (usersData?.users ?? []).map((user) => ({
      id: user.id,
      kind: 'human' as const,
      name: user.name || user.username,
      username: user.username,
      label: user.name || user.username,
    }))
    const agentTargets = (agentsData?.agents ?? []).map((agent) => ({
      id: agent.id,
      kind: 'agent' as const,
      name: agent.name,
      username: null,
      label: agent.name,
    }))
    return [...humanTargets, ...agentTargets]
  }, [usersData, agentsData])

  const targetById = useMemo(() => {
    const map = new Map<string, MentionTarget>()
    for (const target of targets) map.set(`${target.kind}:${target.id}`, target)
    return map
  }, [targets])

  const highlightTerms = useCallback(
    (comment: TaskComment): string[] => {
      const terms = new Set<string>()
      for (const id of comment.mentions) {
        const human = targetById.get(`human:${id}`)
        if (human !== undefined) {
          terms.add(human.username ?? human.name)
          terms.add(human.name)
          continue
        }
        const agent = targetById.get(`agent:${id}`)
        if (agent !== undefined) terms.add(agent.name)
      }
      return [...terms].filter((term) => term.length > 0)
    },
    [targetById],
  )

  const toTargets = useCallback(
    (ids: readonly string[]): MentionTarget[] => {
      const result: MentionTarget[] = []
      for (const id of ids) {
        const human = targetById.get(`human:${id}`)
        if (human !== undefined) {
          result.push(human)
          continue
        }
        const agent = targetById.get(`agent:${id}`)
        if (agent !== undefined) result.push(agent)
      }
      return result
    },
    [targetById],
  )

  const loadFirstPage = useCallback(
    async (showSpinner: boolean): Promise<void> => {
      if (showSpinner) setLoading(true)
      try {
        const page = await fetchTaskComments(task.id, { limit: 200 })
        commentsRef.current = page.comments
        setComments(page.comments)
        setTotalCount(page.totalCount)
        setNextCursor(page.nextCursor)
        setError(null)
      } catch (cause) {
        setError(cause instanceof Error ? cause.message : t('加载讨论失败'))
      } finally {
        if (showSpinner) setLoading(false)
      }
    },
    [task.id, t],
  )

  useEffect(() => {
    setReplyTo(null)
    setEditingId(null)
    void loadFirstPage(true)
  }, [loadFirstPage])

  useEffect(() => {
    const subscription = apolloClient
      .subscribe<{ taskCommentChanged: { type: string; taskId: string } }>({
        query: TASK_COMMENT_CHANGED_SUBSCRIPTION,
        variables: { taskId: task.id },
      })
      .subscribe({
        next: () => void loadFirstPage(false),
        error: () => undefined,
      })
    return () => subscription.unsubscribe()
  }, [loadFirstPage, task.id])

  const loadMore = async (): Promise<void> => {
    if (nextCursor === null) return
    setLoadingMore(true)
    try {
      const page = await fetchTaskComments(task.id, { limit: 200, cursor: nextCursor })
      const seen = new Set(commentsRef.current.map((comment) => comment.id))
      const merged = sortComments([
        ...commentsRef.current,
        ...page.comments.filter((comment) => !seen.has(comment.id)),
      ])
      commentsRef.current = merged
      setComments(merged)
      setTotalCount(page.totalCount)
      setNextCursor(page.nextCursor)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t('加载更多讨论失败'))
    } finally {
      setLoadingMore(false)
    }
  }

  const upsertComment = (comment: TaskComment): void => {
    const existed = commentsRef.current.some((item) => item.id === comment.id)
    const next = sortComments([
      ...commentsRef.current.filter((item) => item.id !== comment.id),
      comment,
    ])
    commentsRef.current = next
    setComments(next)
    if (!existed) setTotalCount((count) => count + 1)
  }

  const removeComment = (id: string): void => {
    if (!commentsRef.current.some((item) => item.id === id)) return
    const next = commentsRef.current.filter((item) => item.id !== id)
    commentsRef.current = next
    setComments(next)
    setTotalCount((count) => Math.max(0, count - 1))
  }

  const createRoot = async (input: { body: string; mentions: string[] }): Promise<void> => {
    setBusy(true)
    try {
      const comment = await addTaskComment({
        taskId: task.id,
        body: input.body,
        mentions: input.mentions,
      })
      upsertComment(comment)
      setError(null)
    } finally {
      setBusy(false)
    }
  }

  const createReply = async (
    parentCommentId: string,
    input: { body: string; mentions: string[] },
  ): Promise<void> => {
    setBusy(true)
    try {
      const comment = await addTaskComment({
        taskId: task.id,
        parentCommentId,
        body: input.body,
        mentions: input.mentions,
      })
      upsertComment(comment)
      setReplyTo(null)
      setError(null)
    } finally {
      setBusy(false)
    }
  }

  const editComment = async (
    comment: TaskComment,
    input: { body: string; mentions: string[] },
  ): Promise<void> => {
    setBusy(true)
    try {
      const updated = await saveTaskComment({
        id: comment.id,
        body: input.body,
        mentions: input.mentions,
        expectedVersion: comment.version,
      })
      upsertComment(updated)
      setEditingId(null)
      setError(null)
    } finally {
      setBusy(false)
    }
  }

  const deleteComment = async (comment: TaskComment): Promise<void> => {
    if (!window.confirm(t('确定删除这条评论？删除后正文会清空且不可恢复。'))) return
    setBusy(true)
    try {
      await removeTaskComment(comment.id, comment.version)
      removeComment(comment.id)
      setError(null)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t('删除评论失败'))
    } finally {
      setBusy(false)
    }
  }

  const roots = comments.filter((comment) => comment.parentCommentId === null)
  const repliesOf = (rootId: string): TaskComment[] =>
    comments.filter((comment) => comment.parentCommentId === rootId)

  const canModify = (comment: TaskComment): boolean =>
    me !== null && comment.authorKind === 'human' && comment.authorId === me.id

  const renderComment = (comment: TaskComment, isReply: boolean): ReactNode => {
    const editing = editingId === comment.id
    return (
      <div
        key={comment.id}
        className={cn(
          'group rounded-lg border border-border/70 bg-background/35 px-2.5 py-2',
          isReply && 'ml-5 border-l-2 border-l-primary/20',
        )}
      >
        <div className="flex min-w-0 items-center gap-1.5">
          <span className="grid size-5 shrink-0 place-items-center rounded-full bg-muted text-[10px]">
            {comment.authorKind === 'agent' ? '🤖' : '🙂'}
          </span>
          <span className="truncate text-[11.5px] font-medium">{comment.authorName}</span>
          {comment.authorKind === 'agent' && (
            <span className="rounded border border-border/70 px-1 text-[9px] text-muted-foreground">
              Agent
            </span>
          )}
          <span className="ml-auto shrink-0 text-[10px] text-muted-foreground/70">
            {stamp(comment.createdAt)}
          </span>
          {!editing && (
            <>
              {canModify(comment) && (
                <>
                  <button
                    type="button"
                    aria-label={t('编辑评论')}
                    onClick={() => setEditingId(comment.id)}
                    className="flex size-4.5 shrink-0 items-center justify-center rounded text-muted-foreground/50 hover:bg-accent hover:text-foreground"
                  >
                    <Pencil className="size-2.5" />
                  </button>
                  <button
                    type="button"
                    aria-label={t('删除评论')}
                    disabled={busy}
                    onClick={() => void deleteComment(comment)}
                    className="flex size-4.5 shrink-0 items-center justify-center rounded text-muted-foreground/40 hover:bg-destructive/10 hover:text-destructive"
                  >
                    <Trash2 className="size-2.5" />
                  </button>
                </>
              )}
              {!isReply && (
                <button
                  type="button"
                  aria-label={t('回复评论')}
                  onClick={() => setReplyTo(replyTo === comment.id ? null : comment.id)}
                  className="flex size-4.5 shrink-0 items-center justify-center rounded text-muted-foreground/50 hover:bg-accent hover:text-foreground"
                >
                  <CornerDownRight className="size-2.5" />
                </button>
              )}
            </>
          )}
        </div>
        {editing ? (
          <div className="mt-1.5">
            <CommentComposer
              initialBody={comment.body}
              initialMentions={toTargets(comment.mentions)}
              targets={targets}
              submitLabel={t('保存')}
              placeholder={t('编辑评论…')}
              busy={busy}
              onSubmit={(input) => editComment(comment, input)}
              onCancel={() => setEditingId(null)}
            />
          </div>
        ) : (
          <MarkdownView
            markdown={comment.body}
            highlightMentions={highlightTerms(comment)}
            className="mt-1 text-[12px]"
          />
        )}
        {replyTo === comment.id && (
          <div className="mt-2">
            <CommentComposer
              targets={targets}
              submitLabel={t('回复')}
              placeholder={t('回复 {{name}}…', { name: comment.authorName })}
              busy={busy}
              onSubmit={(input) => createReply(comment.id, input)}
              onCancel={() => setReplyTo(null)}
            />
          </div>
        )}
      </div>
    )
  }

  return (
    <section>
      <SectionHeader
        icon={MessageSquare}
        title={t('讨论') + (totalCount > 0 ? ` (${totalCount})` : '')}
      />
      <div className="flex flex-col gap-2">
        <CommentComposer
          targets={targets}
          submitLabel={t('发表评论')}
          placeholder={t('写下讨论，使用 @ 提及成员或 Agent…')}
          busy={busy}
          onSubmit={createRoot}
        />
        {error !== null && <p className="px-1 text-[11px] text-destructive">{error}</p>}
        {loading ? (
          <p className="px-1 text-[11px] text-muted-foreground">{t('正在加载讨论…')}</p>
        ) : roots.length === 0 ? (
          <p className="px-1 text-[11px] text-muted-foreground/60">
            {t('还没有讨论；发表第一条评论，@ 同事或 Agent 会通知对方。')}
          </p>
        ) : (
          <div className="flex flex-col gap-2">
            {roots.map((root) => (
              <div key={root.id} className="flex flex-col gap-1.5">
                {renderComment(root, false)}
                {repliesOf(root.id).map((reply) => renderComment(reply, true))}
              </div>
            ))}
            {nextCursor !== null && (
              <button
                type="button"
                onClick={() => void loadMore()}
                disabled={loadingMore}
                className="self-start rounded-full border border-dashed border-border px-2 py-0.5 text-[10.5px] text-muted-foreground hover:border-primary/50 hover:text-foreground"
              >
                {loadingMore ? t('正在加载…') : t('加载更多评论')}
              </button>
            )}
          </div>
        )}
      </div>
    </section>
  )
}
