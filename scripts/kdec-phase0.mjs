#!/usr/bin/env node
/**
 * KDEC Phase 0 离线回放脚本（只读，不发起模型调用、不写运行时数据）。
 *
 * 用法：
 *   node scripts/kdec-phase0.mjs                 # 列出既有 run 的锚点摘要（默认工作区 .agentworkingplane）
 *   node scripts/kdec-phase0.mjs --json          # 同上，输出 JSON
 *   node scripts/kdec-phase0.mjs --ledger <file> # 用领域校验规则评估候选 KDEC 账本（JSON 数组或 {items: []}）
 *   node scripts/kdec-phase0.mjs --ledger <file> --out <report.json>
 *   node scripts/kdec-phase0.mjs --data-dir <dir>
 *
 * 候选账本每项字段与 CreateDecisionEvidenceInput 类似，并必须带 `runId`（可选 `taskId`）。
 * 校验规则与 server/decisionEvidence.ts / src/domain/keyDecision.ts 完全一致。
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import {
  applyAnchorsAndSurfacing,
  computeKeyDecisionRiskScore,
  parseKeyDecisionDraft,
  riskLevelFromScore,
} from '../src/domain/keyDecision.ts'

function parseArgs(argv) {
  const args = { json: false, dataDir: join(process.cwd(), '.agentworkingplane'), ledger: null, out: null }
  for (let i = 0; i < argv.length; i += 1) {
    const item = argv[i]
    if (item === '--json') args.json = true
    else if (item === '--ledger') args.ledger = argv[++i] ?? null
    else if (item === '--out') args.out = argv[++i] ?? null
    else if (item === '--data-dir') args.dataDir = resolve(argv[++i] ?? args.dataDir)
    else if (item === '--help' || item === '-h') {
      console.log(readFileSync(new URL(import.meta.url), 'utf8').split('*/')[0])
      process.exit(0)
    } else {
      console.error(`未知参数：${item}`)
      process.exit(1)
    }
  }
  return args
}

function readJsonOr(file, fallback) {
  if (!existsSync(file)) return fallback
  try {
    return JSON.parse(readFileSync(file, 'utf8'))
  } catch (cause) {
    console.error(`无法解析 JSON：${file}（${cause instanceof Error ? cause.message : String(cause)}）`)
    process.exit(1)
  }
}

function eventToolKind(toolName) {
  switch (toolName) {
    case 'run_command':
    case 'dispatch_cli_agent':
      return 'command'
    case 'write_file':
      return 'file_change'
    case 'read_file':
      return 'file_slice'
    case 'search_knowledge':
      return 'citation'
    default:
      return 'event'
  }
}

function buildRunAnchors(record, events) {
  const anchors = []
  const seen = new Set()
  const push = (anchor) => {
    if (seen.has(anchor.ref)) return
    seen.add(anchor.ref)
    anchors.push(anchor)
  }
  push({
    ref: `run:${record.runId}`,
    kind: 'event',
    label: `运行记录 ${String(record.runId).slice(0, 8)}（${record.role} · ${record.lifecycleState ?? record.status ?? 'unknown'}）`,
    strength: 'existence',
    verifiedBy: 'tool_verified',
    observedAt: record.startedAt,
  })
  for (const file of Array.isArray(record.changedFiles) ? record.changedFiles : []) {
    push({
      ref: `file:${file}`,
      kind: 'file_change',
      label: `变更文件 ${file}`,
      strength: 'existence',
      verifiedBy: 'tool_verified',
      observedAt: record.endedAt ?? record.startedAt,
    })
  }
  if (record.memoId) {
    push({ ref: `memo:${record.memoId}`, kind: 'citation', label: `Memo ${record.memoId}`, strength: 'existence', verifiedBy: 'tool_verified', observedAt: record.endedAt ?? record.startedAt })
  }
  if (record.reviewId) {
    push({ ref: `review:${record.reviewId}`, kind: 'citation', label: `Review ${record.reviewId}`, strength: 'existence', verifiedBy: 'tool_verified', observedAt: record.endedAt ?? record.startedAt })
  }
  if (record.submissionId) {
    push({ ref: `submission:${record.submissionId}`, kind: 'commit', label: `Submission ${record.submissionId}`, strength: 'existence', verifiedBy: 'tool_verified', observedAt: record.endedAt ?? record.startedAt })
  }
  for (const event of events) {
    let kind = 'event'
    let strength = 'existence'
    if (event.type === 'approval_resolved') {
      kind = 'approval'
    } else if (event.type === 'tool_finished' && event.toolName) {
      kind = eventToolKind(event.toolName)
      if (event.toolName === 'run_command') {
        strength = event.error === null && event.exitCode === 0 ? 'support' : 'existence'
      } else if (event.toolName === 'write_file') {
        strength = event.error === null ? 'support' : 'existence'
      }
    }
    const parts = [`事件 #${event.seq}`, event.type]
    if (event.toolName) parts.push(event.toolName)
    if (event.stepIndex !== null && event.stepIndex !== undefined) parts.push(`step ${event.stepIndex}`)
    if (event.reason) parts.push(event.reason)
    if (event.error) parts.push(String(event.error).slice(0, 120))
    push({
      ref: `run:${record.runId}#seq:${event.seq}`,
      kind,
      label: parts.join(' · '),
      strength,
      verifiedBy: 'tool_verified',
      contentHash: typeof event.contentHash === 'string' ? event.contentHash : null,
      observedAt: event.at,
    })
  }
  return anchors
}

function loadData(dataDir) {
  const runsFile = join(dataDir, 'agent-runs.json')
  const eventsFile = join(dataDir, 'agent-run-events.json')
  const rawRuns = readJsonOr(runsFile, { runs: [] })
  const rawEvents = readJsonOr(eventsFile, { events: [] })
  const runs = Array.isArray(rawRuns) ? rawRuns : Array.isArray(rawRuns.runs) ? rawRuns.runs : []
  const events = Array.isArray(rawEvents) ? rawEvents : Array.isArray(rawEvents.events) ? rawEvents.events : []
  return { runs, events }
}

function anchorsByRun(runs, events) {
  const map = new Map()
  for (const record of runs) {
    if (!record || typeof record.runId !== 'string') continue
    if (String(record.taskId ?? '').startsWith('project:')) continue
    const runEvents = events.filter((event) => event.runId === record.runId).sort((a, b) => a.seq - b.seq)
    map.set(record.runId, { record, anchors: buildRunAnchors(record, runEvents), events: runEvents })
  }
  return map
}

function evaluateLedger(items, byRun) {
  const results = []
  for (let index = 0; index < items.length; index += 1) {
    const raw = items[index]
    if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
      results.push({ index, ok: false, issues: ['ledger_item_not_object'], surfaced: false })
      continue
    }
    const runId = typeof raw.runId === 'string' ? raw.runId : ''
    const entry = byRun.get(runId)
    if (!runId || !entry) {
      results.push({ index, runId, ok: false, issues: ['run_not_found'], surfaced: false })
      continue
    }
    if (raw.taskId !== undefined && raw.taskId !== entry.record.taskId) {
      results.push({ index, runId, ok: false, issues: ['run_task_mismatch'], surfaced: false })
      continue
    }
    const parsed = parseKeyDecisionDraft(raw)
    if (parsed.draft === null) {
      results.push({ index, runId, taskId: entry.record.taskId, ok: false, issues: parsed.errors, surfaced: false })
      continue
    }
    const evaluated = applyAnchorsAndSurfacing(parsed.draft, entry.anchors)
    const decision = evaluated.decision
    const riskScore = computeKeyDecisionRiskScore(decision)
    results.push({
      index,
      runId,
      taskId: entry.record.taskId,
      ok: true,
      kind: decision.kind,
      title: decision.title,
      downgraded: evaluated.downgraded,
      surfaced: decision.surfaced,
      surfacedReason: decision.surfacedReason ?? null,
      evidence: decision.evidence.map((ref) => ({ ref: ref.ref, strength: ref.strength, verifiedBy: ref.verifiedBy })),
      issues: [...parsed.errors, ...evaluated.issues],
      riskScore,
      riskLevel: riskLevelFromScore(riskScore),
    })
  }
  return results
}

const args = parseArgs(process.argv.slice(2))
const { runs, events } = loadData(args.dataDir)
const byRun = anchorsByRun(runs, events)

if (args.ledger === null) {
  const summary = [...byRun.values()].map(({ record, anchors, events: runEvents }) => ({
    runId: record.runId,
    taskId: record.taskId,
    role: record.role,
    lifecycleState: record.lifecycleState ?? record.status ?? null,
    changedFiles: record.changedFiles ?? [],
    eventCount: runEvents.length,
    anchorCount: anchors.length,
    supportAnchorCount: anchors.filter((anchor) => anchor.strength === 'support').length,
    anchors: anchors.map((anchor) => ({
      ref: anchor.ref,
      kind: anchor.kind,
      strength: anchor.strength,
      label: anchor.label,
    })),
  }))
  const report = {
    generatedAt: new Date().toISOString(),
    dataDir: args.dataDir,
    runCount: summary.length,
    totals: {
      anchors: summary.reduce((sum, item) => sum + item.anchorCount, 0),
      supportAnchors: summary.reduce((sum, item) => sum + item.supportAnchorCount, 0),
      events: summary.reduce((sum, item) => sum + item.eventCount, 0),
    },
    runs: summary,
  }
  if (args.out) writeFileSync(args.out, `${JSON.stringify(report, null, 2)}\n`)
  if (args.json) {
    console.log(JSON.stringify(report, null, 2))
  } else {
    console.log(`KDEC Phase 0 锚点摘要（${args.dataDir}）`)
    console.log(`runs=${report.runCount} events=${report.totals.events} anchors=${report.totals.anchors} support=${report.totals.supportAnchors}`)
    for (const run of summary) {
      console.log(`- ${String(run.runId).slice(0, 8)} · ${run.role} · ${run.lifecycleState} · anchors=${run.anchorCount} (support=${run.supportAnchorCount}) · files=${run.changedFiles.length}`)
      console.log(`  task=${run.taskId}`)
    }
    console.log('\n提示：使用 --ledger <candidate.json> 校验候选 KDEC 账本（每项需带 runId；不调用模型）。')
  }
} else {
  const ledgerRaw = readJsonOr(resolve(args.ledger), null)
  if (ledgerRaw === null) {
    console.error(`无法读取候选账本：${args.ledger}`)
    process.exit(1)
  }
  const items = Array.isArray(ledgerRaw)
    ? ledgerRaw
    : Array.isArray(ledgerRaw.items)
      ? ledgerRaw.items
      : Array.isArray(ledgerRaw.decisions)
        ? ledgerRaw.decisions
        : null
  if (items === null) {
    console.error('候选账本必须是 JSON 数组或 { items: [] } / { decisions: [] }')
    process.exit(1)
  }
  const results = evaluateLedger(items, byRun)
  const report = {
    generatedAt: new Date().toISOString(),
    dataDir: args.dataDir,
    ledger: resolve(args.ledger),
    itemCount: items.length,
    evaluatedCount: results.filter((item) => item.ok).length,
    surfacedCount: results.filter((item) => item.surfaced).length,
    highRiskCount: results.filter((item) => item.riskLevel === 'high').length,
    results,
  }
  if (args.out) writeFileSync(args.out, `${JSON.stringify(report, null, 2)}\n`)
  if (args.json) {
    console.log(JSON.stringify(report, null, 2))
  } else {
    console.log(`KDEC Phase 0 账本评估：${report.itemCount} 项（有效 ${report.evaluatedCount}，surfaced ${report.surfacedCount}，高风险 ${report.highRiskCount}）`)
    for (const result of results) {
      if (!result.ok) {
        console.log(`- [${result.index}] INVALID · run=${result.runId ?? '?'} · ${result.issues.join('; ')}`)
        continue
      }
      console.log(`- [${result.index}] ${result.kind} · ${result.title} · surfaced=${result.surfaced}${result.surfacedReason ? `(${result.surfacedReason})` : ''} · risk=${result.riskScore}/${result.riskLevel}${result.downgraded ? ' · downgraded' : ''}`)
      if (result.issues.length > 0) console.log(`  issues: ${result.issues.join('; ')}`)
      console.log(`  evidence: ${result.evidence.map((item) => `${item.ref}(${item.strength}/${item.verifiedBy})`).join(', ') || '—'}`)
    }
  }
}
