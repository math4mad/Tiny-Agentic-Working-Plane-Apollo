/**
 * 任务详情中的「审查 / 验收」区块：
 * - 展示任务当前 reviewStatus / reviewedBy / reviewedAt / reviewCommit；
 * - 待评审（review）任务可提交独立验收结论（通过 / 驳回）、意见、检查项证据与 commit；
 * - 列出全部审查/验收记录（与普通评论分离）。
 */
import { useCallback, useEffect, useMemo, useState } from 'react'
import { CheckCircle2, ClipboardCheck, Clock3, RefreshCw, ShieldAlert, XCircle } from 'lucide-react'
import { fetchTaskDecisionEvidence, updateDecisionEvidence } from '@/api/keyDecision'
import { submitTaskAcceptance } from '@/api/tasks'
import { DecisionEvidenceCard } from '@/components/DecisionEvidenceCard'
import {
  rankKeyDecisionsForReview,
  type HumanVerdict,
  type KeyDecisionEvidence,
} from '@/domain/keyDecision'
import { Button } from '@/components/ui/button'
import { useT } from '@/i18n'
import { actorLabel } from '@/domain/activity'
import type { Task } from '@/domain/task'
import { cn } from '@/lib/utils'
import { useAppDispatch, useAppSelector } from '@/store/hooks'
import { activityActions } from '@/store/activitySlice'
import { selectActivity } from '@/store/activitySelectors'
import { todoActions } from '@/store/todoSlice'

const STATUS_META: Record<string, { label: string; className: string }> = {
  pending: {
    label: '待验收',
    className: 'border-border/80 bg-muted/50 text-muted-foreground',
  },
  approved: {
    label: '已通过',
    className: 'border-emerald-500/30 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400',
  },
  changes_requested: {
    label: '需修改',
    className: 'border-destructive/30 bg-destructive/10 text-destructive',
  },
}

export function TaskAcceptancePanel({ task }: { task: Task }) {
  const { tText } = useT()
  const dispatch = useAppDispatch()
  const activity = useAppSelector(selectActivity(task.id))
  const acceptances = activity.acceptances ?? []
  const [conclusion, setConclusion] = useState<'approved' | 'changes_requested'>('approved')
  const [comment, setComment] = useState('')
  const [evidence, setEvidence] = useState('')
  const [commit, setCommit] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [message, setMessage] = useState<string | null>(null)
  const [decisions, setDecisions] = useState<KeyDecisionEvidence[]>([])
  const [decisionsLoading, setDecisionsLoading] = useState(false)
  const [decisionBusyId, setDecisionBusyId] = useState<string | null>(null)
  const [decisionError, setDecisionError] = useState<string | null>(null)
  const [showAllDecisions, setShowAllDecisions] = useState(false)

  // 确保直接打开任务详情时（即使 ActivityPanel 尚未挂载）也能加载审查记录。
  useEffect(() => {
    if (activity.acceptances === undefined) {
      dispatch(activityActions.loadRequested(task.id))
    }
  }, [activity.acceptances, dispatch, task.id])

  const loadDecisions = useCallback(async (): Promise<void> => {
    setDecisionsLoading(true)
    try {
      setDecisions(await fetchTaskDecisionEvidence(task.id))
      setDecisionError(null)
    } catch {
      // 没有 ACTIVITY_READ / 网络失败时不阻塞验收面板；保留已有状态。
    } finally {
      setDecisionsLoading(false)
    }
  }, [task.id])

  useEffect(() => {
    void loadDecisions()
  }, [loadDecisions])

  const rankedDecisions = useMemo(() => rankKeyDecisionsForReview(decisions), [decisions])
  const defaultVisibleDecisions = useMemo(() => {
    const filtered = rankedDecisions.filter(
      (item) => item.decision.surfaced || item.decision.humanVerdict !== 'pending',
    )
    return filtered.length > 0 ? filtered : rankedDecisions.slice(0, 5)
  }, [rankedDecisions])
  const visibleDecisions = showAllDecisions ? rankedDecisions : defaultVisibleDecisions
  const hiddenDecisionCount = rankedDecisions.length - defaultVisibleDecisions.length
  const pendingVerification = useMemo(
    () =>
      decisions.filter(
        (item) =>
          item.verification.question.length > 0 &&
          (item.verification.status === 'pending' || item.verification.status === 'failed'),
      ),
    [decisions],
  )
  const highRiskCount = rankedDecisions.filter((item) => item.riskLevel === 'high').length
  const unconfirmedCount = decisions.filter((item) =>
    item.evidence.some((ref) => ref.semanticLinkConfirmedBy === 'unconfirmed'),
  ).length

  const decide = useCallback(
    async (decision: KeyDecisionEvidence, verdict: HumanVerdict): Promise<void> => {
      if (decisionBusyId !== null) return
      setDecisionBusyId(decision.id)
      setDecisionError(null)
      try {
        const updated = await updateDecisionEvidence({
          id: decision.id,
          expectedVersion: decision.version,
          humanVerdict: verdict,
        })
        setDecisions((current) =>
          current.map((item) => (item.id === updated.id ? updated : item)),
        )
      } catch (cause) {
        setDecisionError(
          cause instanceof Error ? cause.message : tText('更新关键决策裁定失败'),
        )
      } finally {
        setDecisionBusyId(null)
      }
    },
    [decisionBusyId, tText],
  )

  const currentStatus =
    typeof task.reviewStatus === 'string' && STATUS_META[task.reviewStatus] !== undefined
      ? task.reviewStatus
      : 'pending'
  const statusMeta = STATUS_META[currentStatus]
  const canSubmit = task.status === 'review' && !busy

  const submit = useCallback(async (): Promise<void> => {
    if (busy) return
    setBusy(true)
    setError(null)
    setMessage(null)
    try {
      const decisionIds = decisions
        .filter((item) => item.surfaced || item.humanVerdict !== 'pending')
        .map((item) => item.id)
      const updated = await submitTaskAcceptance({
        taskId: task.id,
        conclusion,
        comment: comment.trim() || undefined,
        evidence: evidence.trim() || undefined,
        commit: commit.trim() || null,
        decisionIds: decisionIds.length > 0 ? decisionIds : undefined,
      })
      dispatch(todoActions.taskSynced(updated))
      setComment('')
      setEvidence('')
      setCommit('')
      setMessage(
        conclusion === 'approved' ? tText('已记录：审查通过') : tText('已记录：审查驳回 / 需修改'),
      )
      dispatch(activityActions.loadRequested(task.id))
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : tText('提交验收失败'))
    } finally {
      setBusy(false)
    }
  }, [busy, comment, commit, conclusion, decisions, dispatch, evidence, tText, task.id])

  return (
    <div className="mx-1.5 mt-3 rounded-lg border border-border/70 bg-background/35 p-2.5">
      <div className="flex items-center justify-between gap-2">
        <span className="flex items-center gap-1.5 text-[11px] font-medium text-muted-foreground">
          <ClipboardCheck className="size-3.5" />
          {tText('审查 / 验收')}
        </span>
        <span
          className={cn(
            'rounded-md border px-1.5 py-px text-[10px]',
            statusMeta.className,
          )}
        >
          {tText(statusMeta.label)}
        </span>
      </div>

      {task.status === 'review' && (
        <div className="mt-2.5 rounded-md border border-border/70 bg-card/70 p-2">
          <div className="flex items-center justify-between gap-2">
            <span className="flex items-center gap-1 text-[10.5px] font-medium text-foreground/85">
              <ShieldAlert className="size-3 text-amber-600 dark:text-amber-400" />
              {tText('Review Packet · 关键决策证据')}
            </span>
            <button
              type="button"
              className="inline-flex items-center gap-0.5 text-[10px] text-muted-foreground hover:text-foreground disabled:opacity-50"
              disabled={decisionsLoading}
              onClick={() => void loadDecisions()}
              aria-label={tText('刷新关键决策证据')}
            >
              <RefreshCw className={cn('size-3', decisionsLoading && 'animate-spin')} />
              {tText('刷新')}
            </button>
          </div>
          {decisions.length > 0 && (
            <div className="mt-1.5 flex flex-wrap items-center gap-1 text-[9.5px] text-muted-foreground">
              <span className="rounded border border-border/70 bg-muted/40 px-1.5 py-px">
                {tText('共 {{total}} 条', { total: decisions.length })}
              </span>
              <span className="rounded border border-border/70 bg-muted/40 px-1.5 py-px">
                {tText('已呈现 {{count}}', {
                  count: decisions.filter((item) => item.surfaced).length,
                })}
              </span>
              {highRiskCount > 0 && (
                <span className="rounded border border-destructive/30 bg-destructive/10 px-1.5 py-px text-destructive">
                  {tText('高风险 {{count}}', { count: highRiskCount })}
                </span>
              )}
              {unconfirmedCount > 0 && (
                <span className="rounded border border-amber-500/30 bg-amber-500/10 px-1.5 py-px text-amber-700 dark:text-amber-400">
                  {tText('语义关联待确认 {{count}}', { count: unconfirmedCount })}
                </span>
              )}
            </div>
          )}
          {decisions.length === 0 ? (
            <p className="mt-2 rounded-md border border-dashed border-border px-2 py-2 text-[10.5px] text-muted-foreground">
              {decisionsLoading
                ? tText('正在读取关键决策证据…')
                : tText('本次运行尚未生成关键决策证据（旧运行或尚未完成提取）。')}
            </p>
          ) : (
            <>
              {pendingVerification.length > 0 && (
                <div className="mt-2 rounded-md border border-border/60 bg-background/50 p-1.5">
                  <p className="text-[10px] font-medium text-muted-foreground">
                    {tText('待验证清单')}（{pendingVerification.length}）
                  </p>
                  <ul className="mt-1 flex flex-col gap-0.5">
                    {pendingVerification.map((item) => (
                      <li
                        key={`verify:${item.id}`}
                        className="flex items-start gap-1 text-[10px] leading-4 text-foreground/80"
                      >
                        <span
                          className={cn(
                            'mt-0.5 shrink-0 rounded px-1 py-px text-[9px]',
                            item.verification.status === 'failed'
                              ? 'bg-destructive/10 text-destructive'
                              : 'bg-amber-500/10 text-amber-700 dark:text-amber-400',
                          )}
                        >
                          {item.verification.status === 'failed'
                            ? tText('未通过')
                            : tText('待验证')}
                        </span>
                        <span className="min-w-0 flex-1">{item.verification.question}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
              <div className="mt-2 flex flex-col gap-1.5">
                {visibleDecisions.map(({ decision }) => (
                  <DecisionEvidenceCard
                    key={decision.id}
                    decision={decision}
                    compact
                    showVerdictButtons
                    busy={decisionBusyId === decision.id}
                    onVerdict={(verdict) => void decide(decision, verdict)}
                  />
                ))}
              </div>
              {hiddenDecisionCount > 0 && !showAllDecisions && (
                <button
                  type="button"
                  className="mt-1.5 text-[10px] text-primary hover:underline"
                  onClick={() => setShowAllDecisions(true)}
                >
                  {tText('查看全部 {{count}} 条（含已折叠）', {
                    count: rankedDecisions.length,
                  })}
                </button>
              )}
              {hiddenDecisionCount > 0 && showAllDecisions && (
                <button
                  type="button"
                  className="mt-1.5 text-[10px] text-primary hover:underline"
                  onClick={() => setShowAllDecisions(false)}
                >
                  {tText('只看已呈现 / 已裁定')}
                </button>
              )}
              {decisionError !== null && (
                <p className="mt-1.5 text-[10px] text-destructive">{decisionError}</p>
              )}
              <p className="mt-2 border-t border-border/60 pt-1.5 text-[9.5px] leading-4 text-muted-foreground/85">
                {tText('以上为 Agent 的不确定性披露与待核验问题，记录证明作者身份与完整性，不证明正确性；请基于证据裁定。')}
              </p>
            </>
          )}
        </div>
      )}

      {task.reviewedBy !== null && (
        <div className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-0.5 rounded-md bg-muted/30 px-2 py-1.5 text-[10.5px] text-muted-foreground">
          <span className="font-medium text-foreground/80">
            {tText('最近验收')}：{actorLabel(task.reviewedBy)}
          </span>
          {task.reviewedAt !== null && (
            <span>{new Date(task.reviewedAt).toLocaleString()}</span>
          )}
          {task.reviewCommit !== null && (
            <span className="rounded bg-card px-1 py-px font-mono text-[10px]">
              commit {task.reviewCommit}
            </span>
          )}
        </div>
      )}

      {task.status === 'review' ? (
        <div className="mt-2.5 flex flex-col gap-2">
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => setConclusion('approved')}
              className={cn(
                'inline-flex h-7 items-center gap-1 rounded-lg border px-2 text-[11px] transition-colors',
                conclusion === 'approved'
                  ? 'border-emerald-500/40 bg-emerald-500/10 font-medium text-emerald-600 dark:text-emerald-400'
                  : 'border-border/70 bg-card text-muted-foreground hover:bg-accent/50',
              )}
              aria-pressed={conclusion === 'approved'}
            >
              <CheckCircle2 className="size-3.5" />
              {tText('通过')}
            </button>
            <button
              type="button"
              onClick={() => setConclusion('changes_requested')}
              className={cn(
                'inline-flex h-7 items-center gap-1 rounded-lg border px-2 text-[11px] transition-colors',
                conclusion === 'changes_requested'
                  ? 'border-destructive/40 bg-destructive/10 font-medium text-destructive'
                  : 'border-border/70 bg-card text-muted-foreground hover:bg-accent/50',
              )}
              aria-pressed={conclusion === 'changes_requested'}
            >
              <XCircle className="size-3.5" />
              {tText('驳回 / 需修改')}
            </button>
          </div>
          <input
            className="h-7 w-full rounded-lg border border-border/70 bg-card px-2 text-[11.5px] outline-none focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/30"
            value={comment}
            onChange={(event) => setComment(event.target.value)}
            placeholder={tText('审查意见（可选短文本）…')}
            aria-label={tText('审查意见')}
            maxLength={2000}
          />
          <textarea
            className="min-h-14 w-full resize-y rounded-lg border border-border/70 bg-card px-2 py-1.5 text-[11.5px] outline-none focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/30"
            value={evidence}
            onChange={(event) => setEvidence(event.target.value)}
            placeholder={tText('检查项 / 证据：测试结果、diff 链接等…')}
            aria-label={tText('检查项与证据')}
            rows={2}
            maxLength={5000}
          />
          <div className="flex flex-wrap items-center gap-1.5">
            <input
              className="h-7 w-36 rounded-lg border border-border/70 bg-card px-2 font-mono text-[11px] outline-none focus-visible:border-ring"
              value={commit}
              onChange={(event) => setCommit(event.target.value)}
              placeholder={tText('commit（如 58fe8b5）')}
              aria-label={tText('关联 commit')}
              maxLength={120}
            />
            <Button size="xs" className="h-7" disabled={!canSubmit} onClick={() => void submit()}>
              {busy ? tText('提交中…') : tText('提交验收')}
            </Button>
            <span className="text-[10px] text-muted-foreground/75">
              {tText('提交后写入任务验收字段与底部时间轴（仅待评审任务可提交）')}
            </span>
          </div>
        </div>
      ) : (
        <p className="mt-2 text-[10.5px] text-muted-foreground/75">
          {tText('只有待评审（review）状态的任务可以提交审查/验收记录。')}
        </p>
      )}

      {message !== null && (
        <p className="mt-2 flex items-center gap-1 text-[10.5px] text-emerald-600 dark:text-emerald-400">
          <CheckCircle2 className="size-3" />
          {message}
        </p>
      )}
      {error !== null && <p className="mt-2 text-[10.5px] text-destructive">{error}</p>}

      {acceptances.length > 0 && (
        <div className="mt-3 border-t border-border/60 pt-2">
          <p className="mb-1 flex items-center gap-1 text-[10.5px] font-medium text-muted-foreground">
            <Clock3 className="size-3" />
            {tText('审查记录')}（{acceptances.length}）
          </p>
          <ul className="flex flex-col gap-1.5">
            {[...acceptances].reverse().map((acceptance) => (
              <li key={acceptance.id} className="rounded-md border border-border/60 bg-card/70 p-2">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span
                    className={cn(
                      'rounded border px-1.5 py-px text-[10px]',
                      acceptance.conclusion === 'approved'
                        ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400'
                        : 'border-destructive/30 bg-destructive/10 text-destructive',
                    )}
                  >
                    {acceptance.conclusion === 'approved' ? tText('通过') : tText('驳回')}
                  </span>
                  <span className="text-[10.5px] font-medium text-foreground/85">
                    {actorLabel(acceptance.reviewer)}
                  </span>
                  <span className="text-[10px] text-muted-foreground">
                    {new Date(acceptance.createdAt).toLocaleString()}
                  </span>
                  {acceptance.commit !== null && (
                    <span className="ml-auto rounded bg-muted/60 px-1 py-px font-mono text-[10px] text-muted-foreground">
                      {acceptance.commit}
                    </span>
                  )}
                </div>
                {acceptance.comment.length > 0 && (
                  <p className="mt-1 text-[11.5px] leading-5 text-foreground/90">{acceptance.comment}</p>
                )}
                {acceptance.evidence.length > 0 && (
                  <p className="mt-1 text-[10.5px] leading-4 whitespace-pre-wrap text-muted-foreground">
                    {acceptance.evidence}
                  </p>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  )
}
