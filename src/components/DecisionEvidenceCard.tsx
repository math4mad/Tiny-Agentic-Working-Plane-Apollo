/**
 * 关键决策证据卡（KDEC）展示组件：
 * - 展示决策 / 声明、备选与否决理由、证据引用（存在性 / 支持性、核验级别、语义关联待确认）、
 * - 结构化不确定性、影响面、验证问题与 Human 裁定按钮；
 * - 供 TaskAgentPanel / RunsPanel / TaskAcceptancePanel 复用。
 */
import { AlertTriangle, CheckCircle2, CircleHelp, ShieldAlert, XCircle } from 'lucide-react'
import { Button } from '@/components/ui/button'
import {
  DECISION_KIND_LABELS,
  UNCERTAINTY_ACTION_LABELS,
  UNCERTAINTY_SOURCE_LABELS,
  type DecisionKind,
  type HumanVerdict,
  type KeyDecisionEvidence,
  type UncertaintyLevel,
} from '@/domain/keyDecision'
import { useT } from '@/i18n'
import { cn } from '@/lib/utils'

const KIND_CLASS: Record<DecisionKind, string> = {
  decision: 'border-sky-500/30 bg-sky-500/10 text-sky-700 dark:text-sky-400',
  assumption: 'border-violet-500/30 bg-violet-500/10 text-violet-700 dark:text-violet-400',
  uncertainty: 'border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-400',
  verification: 'border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-400',
  blocker: 'border-destructive/30 bg-destructive/10 text-destructive',
  constraint: 'border-border/80 bg-muted/60 text-muted-foreground',
}

const LEVEL_CLASS: Record<UncertaintyLevel, string> = {
  low: 'border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-400',
  medium: 'border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-400',
  high: 'border-destructive/30 bg-destructive/10 text-destructive',
}

const VERIFICATION_LABEL: Record<string, string> = {
  tool_verified: '工具已核验',
  model_asserted: '模型声明',
  human_confirmed: 'Human 已确认',
}

const STRENGTH_LABEL: Record<string, string> = {
  existence: '存在性',
  support: '支持性',
}

const VERIFICATION_STATUS_LABEL: Record<string, string> = {
  pending: '待验证',
  passed: '已通过',
  failed: '未通过',
  not_applicable: '不适用',
}

const VERDICT_META: Record<
  HumanVerdict,
  { label: string; className: string; activeClassName: string }
> = {
  pending: {
    label: '待裁定',
    className: 'border-border/70 bg-muted/50 text-muted-foreground',
    activeClassName: 'border-border bg-muted text-foreground',
  },
  accepted: {
    label: '接受',
    className: 'border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-400',
    activeClassName: 'border-emerald-500/60 bg-emerald-500/15 text-emerald-700 dark:text-emerald-400',
  },
  needs_more: {
    label: '需补充',
    className: 'border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-400',
    activeClassName: 'border-amber-500/60 bg-amber-500/15 text-amber-700 dark:text-amber-400',
  },
  rejected: {
    label: '驳回',
    className: 'border-destructive/30 bg-destructive/10 text-destructive',
    activeClassName: 'border-destructive/60 bg-destructive/15 text-destructive',
  },
}

export interface DecisionEvidenceCardProps {
  decision: KeyDecisionEvidence
  /** 显示 Human 裁定按钮（Review Packet / 已裁定卡片）。 */
  showVerdictButtons?: boolean
  busy?: boolean
  onVerdict?: (verdict: HumanVerdict) => void
  /** 紧凑模式（RunsPanel 右侧栏）减少留白。 */
  compact?: boolean
}

/** 单张关键决策证据卡。 */
export function DecisionEvidenceCard({
  decision,
  showVerdictButtons = false,
  busy = false,
  onVerdict,
  compact = false,
}: DecisionEvidenceCardProps) {
  const { tText } = useT()
  const verdict = VERDICT_META[decision.humanVerdict] ?? VERDICT_META.pending
  const unconfirmed = decision.evidence.some(
    (ref) => ref.semanticLinkConfirmedBy === 'unconfirmed',
  )
  const verificationPending = decision.verification.status === 'pending'

  return (
    <article
      className={cn(
        'rounded-lg border bg-card/80 p-2.5',
        decision.surfaced ? 'border-border/80' : 'border-border/50 opacity-80',
        compact ? 'p-2' : 'p-2.5',
      )}
      data-kdec-id={decision.id}
    >
      <div className="flex flex-wrap items-center gap-1.5">
        <span
          className={cn(
            'rounded border px-1.5 py-px text-[10px] font-medium',
            KIND_CLASS[decision.kind] ?? KIND_CLASS.assumption,
          )}
        >
          {tText(DECISION_KIND_LABELS[decision.kind] ?? decision.kind)}
        </span>
        {!decision.surfaced && (
          <span className="rounded border border-border/70 bg-muted/40 px-1.5 py-px text-[9.5px] text-muted-foreground">
            {tText('已折叠')}
          </span>
        )}
        {decision.surfaced && unconfirmed && (
          <span className="inline-flex items-center gap-0.5 rounded border border-amber-500/40 bg-amber-500/10 px-1.5 py-px text-[9.5px] text-amber-700 dark:text-amber-400">
            <ShieldAlert className="size-2.5" />
            {tText('语义关联待确认')}
          </span>
        )}
        <span
          className={cn(
            'ml-auto inline-flex items-center gap-0.5 rounded border px-1.5 py-px text-[9.5px]',
            verdict.className,
          )}
        >
          {verdict.label}
        </span>
      </div>

      <h4 className="mt-1.5 text-[12px] font-semibold leading-4 text-foreground">
        {decision.title}
      </h4>
      <p className="mt-1 whitespace-pre-wrap break-words text-[11px] leading-4 text-foreground/85">
        {decision.claim}
      </p>

      {decision.alternatives.length > 0 && (
        <ul className="mt-1.5 flex flex-col gap-0.5 text-[10.5px] leading-4 text-muted-foreground">
          {decision.alternatives.map((item, index) => (
            <li key={`${item.option}:${index}`}>
              <span className="font-medium text-foreground/70">{tText('备选')}：</span>
              {item.option}
              {item.rejectedReason.length > 0 && (
                <span> — {tText('否决')}：{item.rejectedReason}</span>
              )}
            </li>
          ))}
        </ul>
      )}

      {decision.evidence.length > 0 && (
        <div className="mt-1.5 flex flex-wrap gap-1">
          {decision.evidence.map((ref) => (
            <span
              key={`${ref.kind}:${ref.ref}`}
              title={`${ref.ref}${ref.excerpt ? `\n${ref.excerpt}` : ''}${
                ref.contentHash ? `\n#${ref.contentHash}` : ''
              }`}
              className="inline-flex max-w-full items-center gap-1 rounded border border-border/70 bg-muted/30 px-1.5 py-px text-[9.5px] text-muted-foreground"
            >
              <span className="rounded bg-card px-1 text-[9px] text-foreground/75">
                {tText(STRENGTH_LABEL[ref.strength] ?? ref.strength)}
              </span>
              <span className="truncate font-mono text-[9.5px] text-foreground/75">
                {ref.label || ref.ref}
              </span>
              <span className="shrink-0 text-[9px] opacity-70">
                {tText(VERIFICATION_LABEL[ref.verifiedBy] ?? ref.verifiedBy)}
              </span>
            </span>
          ))}
        </div>
      )}

      <div className="mt-1.5 flex flex-wrap items-center gap-1 text-[10px]">
        <span
          className={cn(
            'inline-flex items-center gap-0.5 rounded border px-1.5 py-px',
            LEVEL_CLASS[decision.uncertainty.level],
          )}
        >
          <AlertTriangle className="size-2.5" />
          {tText(UNCERTAINTY_SOURCE_LABELS[decision.uncertainty.source] ?? decision.uncertainty.source)}
          {' · '}
          {decision.uncertainty.level}
          {' · '}
          {tText(UNCERTAINTY_ACTION_LABELS[decision.uncertainty.action] ?? decision.uncertainty.action)}
        </span>
        <span className="rounded border border-border/60 bg-muted/30 px-1.5 py-px text-muted-foreground">
          {tText('可逆性')}：{decision.impact.reversibility} · {tText('影响面')}：
          {decision.impact.blastRadius}
        </span>
        {decision.humanVerdict === 'pending' && decision.humanNote && (
          <span className="text-muted-foreground">{decision.humanNote}</span>
        )}
      </div>

      {decision.uncertainty.note && (
        <p className="mt-1 text-[10px] leading-4 text-muted-foreground">
          {decision.uncertainty.note}
        </p>
      )}

      {decision.verification.question.length > 0 && (
        <div className="mt-1.5 flex items-start gap-1.5 rounded-md border border-border/60 bg-background/50 px-2 py-1 text-[10.5px] leading-4">
          <CircleHelp className="mt-0.5 size-3 shrink-0 text-muted-foreground" />
          <div className="min-w-0 flex-1">
            <span className="text-foreground/80">{decision.verification.question}</span>
            {decision.verification.method && (
              <span className="block text-[9.5px] text-muted-foreground">
                {decision.verification.method}
              </span>
            )}
          </div>
          <span
            className={cn(
              'shrink-0 rounded border px-1.5 py-px text-[9.5px]',
              decision.verification.status === 'passed'
                ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-400'
                : decision.verification.status === 'failed'
                  ? 'border-destructive/30 bg-destructive/10 text-destructive'
                  : 'border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-400',
            )}
          >
            {tText(
              VERIFICATION_STATUS_LABEL[decision.verification.status] ??
                decision.verification.status,
            )}
          </span>
        </div>
      )}

      {showVerdictButtons && onVerdict && (
        <div className="mt-2 flex flex-wrap items-center gap-1.5">
          {(['accepted', 'needs_more', 'rejected'] as const).map((item) => {
            const meta = VERDICT_META[item]
            const active = decision.humanVerdict === item
            return (
              <Button
                key={item}
                type="button"
                variant="outline"
                size="xs"
                disabled={busy}
                aria-pressed={active}
                onClick={() => onVerdict(item)}
                className={cn(
                  'h-6 gap-1 px-2 text-[10.5px]',
                  active ? meta.activeClassName : meta.className,
                )}
              >
                {item === 'accepted' ? (
                  <CheckCircle2 className="size-3" />
                ) : item === 'rejected' ? (
                  <XCircle className="size-3" />
                ) : (
                  <AlertTriangle className="size-3" />
                )}
                {tText(meta.label)}
              </Button>
            )
          })}
          {verificationPending && decision.surfaced && (
            <span className="text-[9.5px] text-muted-foreground">
              {tText('验证问题尚未确认')}
            </span>
          )}
        </div>
      )}

      <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[9px] text-muted-foreground/75">
        <span>
          {decision.role}
          {decision.actorName.length > 0 ? ` · ${decision.actorName}` : ''}
        </span>
        <span className="font-mono">{decision.provenance.generator}</span>
        {decision.humanNote && (
          <span className="text-foreground/70">
            {tText('Human 备注')}：{decision.humanNote}
          </span>
        )}
      </div>
    </article>
  )
}
