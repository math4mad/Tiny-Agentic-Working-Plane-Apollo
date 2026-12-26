/**
 * 模型调用用量账本（Usage Ledger）测试：
 * - 定价表解析与费用估算（精确/通配/未定价/无用量）；
 * - JSONL 追加、损坏行跳过、保留策略（条数 / 天数）与工作区隔离；
 * - 筛选与时间范围解析；
 * - 聚合、分维度分组、每日趋势补齐与 CSV 导出（含公式注入防护）；
 * - step 事件提取与错误脱敏。
 */
import { mkdtempSync, readFileSync, rmSync, mkdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  appendUsageRecord,
  emptyUsagePricing,
  estimateUsageCost,
  getUsageLedgerMeta,
  listUsageRecords,
  loadUsagePricing,
  parseUsagePricing,
  readUsageLedger,
  recordModelUsage,
  resolveUsageFilter,
  sanitizeUsageError,
  USAGE_LEDGER_FILE,
  USAGE_PRICING_ENV,
  type ModelUsageInput,
  type ModelUsageRecord,
} from '../../server/usage'
import {
  breakdownUsage,
  buildUsageSeries,
  formatUsageCsv,
  summarizeUsage,
  USAGE_CSV_HEADERS,
} from '../../server/usageAnalytics'
import {
  buildFailureUsageInput,
  buildStepUsageInput,
  providerFromModel,
} from '../../server/agent/usageCollector'
import {
  getDataDir,
  initWorkspaceData,
  runWithWorkspace,
  setDefaultWorkspaceRuntime,
  type WorkspaceRuntime,
} from '../../server/storage'

const ENV_KEYS = [
  USAGE_PRICING_ENV,
  'WORKING_PLANE_USAGE_MAX_RECORDS',
  'WORKING_PLANE_USAGE_RETENTION_DAYS',
] as const

let testHome: string
let runtime: WorkspaceRuntime

function makeInput(overrides: Partial<ModelUsageInput> = {}): ModelUsageInput {
  return {
    workspaceId: 'ws-1',
    projectId: 'project-1',
    taskId: 'task-1',
    runId: 'run-1',
    role: 'plan',
    actorName: 'plan-agent',
    provider: 'opencode-go',
    model: 'opencode-go/deepseek-v4.1-flash',
    status: 'success',
    startedAt: '2026-12-26T08:00:00.000Z',
    finishedAt: '2026-12-26T08:00:05.000Z',
    durationMs: 5000,
    inputTokens: 1_000_000,
    outputTokens: 500_000,
    cacheReadTokens: 200_000,
    cacheWriteTokens: 10_000,
    reasoningTokens: 100_000,
    totalTokens: 1_500_000,
    usageSource: 'sdk',
    errorSummary: null,
    ...overrides,
  }
}

function makeRecord(overrides: Partial<ModelUsageRecord> = {}): ModelUsageRecord {
  return {
    v: 1,
    id: 'usage-1',
    workspaceId: 'w',
    projectId: 'p1',
    taskId: 't1',
    runId: 'r1',
    role: 'plan',
    actorName: 'plan-agent',
    provider: 'opencode-go',
    model: 'm1',
    status: 'success',
    startedAt: '2026-12-26T08:00:00.000Z',
    finishedAt: '2026-12-26T08:00:05.000Z',
    durationMs: 5000,
    inputTokens: 100,
    outputTokens: 50,
    cacheReadTokens: 0,
    cacheWriteTokens: 0,
    reasoningTokens: 0,
    totalTokens: 150,
    usageSource: 'sdk',
    pricingStatus: 'priced',
    estimatedCostUsd: 0.001,
    currency: 'USD',
    pricingVersion: 'p',
    errorSummary: null,
    createdAt: '2026-12-26T08:00:05.000Z',
    ...overrides,
  }
}

function writePricing(content: unknown): string {
  const path = join(testHome, 'usage-pricing.json')
  writeFileSync(path, JSON.stringify(content), 'utf8')
  process.env[USAGE_PRICING_ENV] = path
  return path
}

const PRICING = {
  version: 'test-2026-12',
  currency: 'USD',
  models: {
    'opencode-go/deepseek-v4.1-flash': { inputPerMillion: 1, outputPerMillion: 2 },
    '*': { inputPerMillion: 0.5, outputPerMillion: 1.5 },
  },
}

beforeEach(async () => {
  for (const key of ENV_KEYS) delete process.env[key]
  testHome = mkdtempSync(join(tmpdir(), 'wp-usage-test-'))
  runtime = await initWorkspaceData(join(testHome, 'default-ws'), {
    workspaceId: 'ws-test',
    name: 'Usage Test',
  })
  setDefaultWorkspaceRuntime(runtime)
})

afterEach(() => {
  for (const key of ENV_KEYS) delete process.env[key]
  rmSync(testHome, { recursive: true, force: true })
})

afterAll(() => {
  for (const key of ENV_KEYS) delete process.env[key]
})

describe('pricing and cost estimation', () => {
  it('parses valid pricing and rejects invalid entries', () => {
    const parsed = parseUsagePricing(PRICING, '/tmp/p.json')
    expect(parsed.configured).toBe(true)
    expect(parsed.version).toBe('test-2026-12')
    expect(parsed.currency).toBe('USD')
    expect(parsed.models['opencode-go/deepseek-v4.1-flash']).toEqual({
      inputPerMillion: 1,
      outputPerMillion: 2,
    })
    expect(parseUsagePricing(null).configured).toBe(false)
    expect(parseUsagePricing({ models: {} }).configured).toBe(false)
    expect(
      parseUsagePricing({ models: { bad: { inputPerMillion: -1, outputPerMillion: 2 } } }).configured,
    ).toBe(false)
  })

  it('estimates exact and wildcard prices, and marks unpriced / no_usage', () => {
    const pricing = parseUsagePricing(PRICING)
    const exact = estimateUsageCost(pricing, 'opencode-go/deepseek-v4.1-flash', {
      inputTokens: 1_000_000,
      outputTokens: 500_000,
      totalTokens: 1_500_000,
    })
    expect(exact.pricingStatus).toBe('priced')
    expect(exact.estimatedCostUsd).toBeCloseTo(2)
    expect(exact.currency).toBe('USD')
    expect(exact.pricingVersion).toBe('test-2026-12')

    const wildcard = estimateUsageCost(pricing, 'other/model', {
      inputTokens: 2_000_000,
      outputTokens: 1_000_000,
      totalTokens: 3_000_000,
    })
    expect(wildcard.pricingStatus).toBe('priced')
    expect(wildcard.estimatedCostUsd).toBeCloseTo(2.5)

    const unconfigured = estimateUsageCost(emptyUsagePricing(), 'other/model', {
      inputTokens: 100,
      outputTokens: 50,
      totalTokens: 150,
    })
    expect(unconfigured.pricingStatus).toBe('unpriced')
    expect(unconfigured.estimatedCostUsd).toBeNull()

    const noUsage = estimateUsageCost(pricing, 'opencode-go/deepseek-v4.1-flash', {
      inputTokens: null,
      outputTokens: null,
      totalTokens: null,
    })
    expect(noUsage.pricingStatus).toBe('no_usage')
    expect(noUsage.estimatedCostUsd).toBeNull()
  })

  it('loads pricing from WORKING_PLANE_USAGE_PRICING_FILE and falls back on broken JSON', async () => {
    writePricing(PRICING)
    const pricing = await loadUsagePricing()
    expect(pricing.configured).toBe(true)
    expect(pricing.source).toBe(process.env[USAGE_PRICING_ENV])

    const brokenPath = join(testHome, 'broken.json')
    writeFileSync(brokenPath, '{ not json', 'utf8')
    process.env[USAGE_PRICING_ENV] = brokenPath
    expect((await loadUsagePricing()).configured).toBe(false)
  })
})

describe('usage ledger persistence', () => {
  it('records priced usage to JSONL without message content or secrets', async () => {
    writePricing({
      version: 'p1',
      currency: 'USD',
      models: { 'opencode-go/deepseek-v4.1-flash': { inputPerMillion: 1, outputPerMillion: 2 } },
    })
    const record = await recordModelUsage(makeInput())
    expect(record.v).toBe(1)
    expect(record.id.length).toBeGreaterThan(0)
    expect(record.pricingStatus).toBe('priced')
    expect(record.estimatedCostUsd).toBeCloseTo(2)
    expect(record.pricingVersion).toBe('p1')
    expect(record.currency).toBe('USD')

    const raw = readFileSync(join(getDataDir(), USAGE_LEDGER_FILE), 'utf8')
    expect(raw.trim().split('\n')).toHaveLength(1)
    const stored = JSON.parse(raw.trim()) as ModelUsageRecord
    expect(stored.id).toBe(record.id)
    expect(Object.keys(stored)).not.toContain('prompt')
    expect(Object.keys(stored)).not.toContain('content')
    expect(raw).not.toContain('apiKey')
  })

  it('marks unpriced and no-usage calls', async () => {
    writePricing({
      version: 'p1',
      models: { exact: { inputPerMillion: 1, outputPerMillion: 1 } },
    })
    const unpriced = await recordModelUsage(makeInput({ model: 'unknown/model' }))
    expect(unpriced.pricingStatus).toBe('unpriced')
    expect(unpriced.estimatedCostUsd).toBeNull()

    const noUsage = await recordModelUsage(
      makeInput({
        model: 'exact',
        status: 'failed',
        inputTokens: null,
        outputTokens: null,
        totalTokens: null,
        usageSource: 'unknown',
      }),
    )
    expect(noUsage.pricingStatus).toBe('no_usage')
    expect(noUsage.totalTokens).toBeNull()
  })

  it('skips corrupt lines when reading the ledger', async () => {
    const path = join(getDataDir(), USAGE_LEDGER_FILE)
    const good = await recordModelUsage(makeInput())
    writeFileSync(path, `not-json\n${JSON.stringify(good)}\n{"broken":true}\n`, 'utf8')
    const records = await readUsageLedger()
    expect(records).toHaveLength(1)
    expect(records[0]?.id).toBe(good.id)
  })

  it('enforces max record retention and rewrites atomically', async () => {
    process.env.WORKING_PLANE_USAGE_MAX_RECORDS = '3'
    const ids: string[] = []
    for (let i = 0; i < 5; i += 1) {
      const record = await recordModelUsage(
        makeInput({
          startedAt: `2026-12-26T08:00:0${i}.000Z`,
          finishedAt: `2026-12-26T08:00:0${i}.500Z`,
          runId: `run-${i}`,
        }),
      )
      ids.push(record.id)
    }
    const records = await readUsageLedger()
    expect(records.map((item) => item.id)).toEqual(ids.slice(-3))
    const raw = readFileSync(join(getDataDir(), USAGE_LEDGER_FILE), 'utf8')
    expect(raw.trim().split('\n')).toHaveLength(3)
  })

  it('drops records older than retention days', async () => {
    process.env.WORKING_PLANE_USAGE_RETENTION_DAYS = '1'
    const now = Date.now()
    const oldIso = new Date(now - 3 * 24 * 60 * 60 * 1000).toISOString()
    const freshIso = new Date(now - 60 * 60 * 1000).toISOString()
    await recordModelUsage(makeInput({ startedAt: oldIso, finishedAt: oldIso, runId: 'old' }))
    await recordModelUsage(makeInput({ startedAt: freshIso, finishedAt: freshIso, runId: 'fresh' }))
    const records = await readUsageLedger()
    expect(records.map((item) => item.runId)).toEqual(['fresh'])
  })

  it('keeps ledgers isolated per workspace runtime', async () => {
    await recordModelUsage(makeInput({ workspaceId: 'ws-test', runId: 'a' }))
    const other = await initWorkspaceData(join(testHome, 'other-ws'), {
      workspaceId: 'ws-other',
      name: 'Other',
    })
    const otherRecords = await runWithWorkspace(other, () => readUsageLedger())
    expect(otherRecords).toEqual([])
    expect(await readUsageLedger()).toHaveLength(1)
  })

  it('reports ledger metadata', async () => {
    writePricing(PRICING)
    await recordModelUsage(makeInput())
    const meta = await getUsageLedgerMeta()
    expect(meta.pricingConfigured).toBe(true)
    expect(meta.pricingVersion).toBe('test-2026-12')
    expect(meta.recordCount).toBe(1)
    expect(meta.retentionDays).toBe(90)
  })

  it('sanitizes error summaries and rejects invalid records', async () => {
    expect(
      sanitizeUsageError('Authorization: Bearer sk-abcdef123456 api_key=secret-value\nboom'),
    ).not.toContain('sk-abcdef123456')
    expect(sanitizeUsageError('Bearer abc.def')).toContain('[redacted]')
    expect(sanitizeUsageError('   ')).toBeNull()
    const long = sanitizeUsageError('x'.repeat(500), 50)
    expect(long?.length).toBeLessThanOrEqual(50)

    await recordModelUsage(
      makeInput({
        status: 'failed',
        inputTokens: null,
        outputTokens: null,
        totalTokens: null,
        errorSummary: 'Bearer sk-abcdef123456 failed',
      }),
    )
    const records = await readUsageLedger()
    expect(records[0]?.errorSummary).not.toContain('sk-abcdef123456')
    await expect(
      appendUsageRecord({ ...(records[0] as ModelUsageRecord), id: '' }),
    ).rejects.toThrow()
  })
})

describe('filters, aggregation and CSV', () => {
  const records: ModelUsageRecord[] = [
    makeRecord({
      workspaceId: 'w',
      projectId: 'p1',
      taskId: 't1',
      runId: 'r1',
      role: 'plan',
      model: 'm1',
      status: 'success',
      startedAt: '2026-12-25T10:00:00.000Z',
      inputTokens: 100,
      outputTokens: 50,
      totalTokens: 150,
      estimatedCostUsd: 0.001,
      pricingStatus: 'priced',
      pricingVersion: 'p',
      currency: 'USD',
    }),
    makeRecord({
      workspaceId: 'w',
      projectId: 'p1',
      taskId: 't2',
      runId: 'r2',
      role: 'coding',
      model: 'm2',
      status: 'failed',
      startedAt: '2026-12-26T10:00:00.000Z',
      inputTokens: null,
      outputTokens: null,
      totalTokens: null,
      estimatedCostUsd: null,
      pricingStatus: 'no_usage',
      pricingVersion: null,
      currency: null,
    }),
    makeRecord({
      workspaceId: 'w',
      projectId: 'p2',
      taskId: null,
      runId: 'r3',
      role: 'plan',
      model: 'm1',
      status: 'success',
      startedAt: '2026-12-26T12:00:00.000Z',
      inputTokens: 200,
      outputTokens: 100,
      totalTokens: 300,
      estimatedCostUsd: 0.004,
      pricingStatus: 'priced',
      pricingVersion: 'p',
      currency: 'USD',
    }),
  ]

  it('resolves time ranges and validates bad filters', () => {
    const now = Date.parse('2026-12-26T12:00:00.000Z')
    const thirty = resolveUsageFilter(null, now)
    expect(thirty.toMs).toBe(now)
    expect(thirty.toMs - thirty.fromMs).toBe(30 * 24 * 60 * 60 * 1000)
    const week = resolveUsageFilter({ days: 7 }, now)
    expect(week.toMs - week.fromMs).toBe(7 * 24 * 60 * 60 * 1000)
    expect(() => resolveUsageFilter({ from: 'bad' })).toThrow()
    expect(() => resolveUsageFilter({ days: 0 })).toThrow()
    expect(() =>
      resolveUsageFilter({ from: '2026-12-26T00:00:00Z', to: '2026-12-25T00:00:00Z' }),
    ).toThrow()
    expect(() =>
      resolveUsageFilter({ from: '2025-01-01T00:00:00Z', to: '2026-12-26T00:00:00Z' }),
    ).toThrow(/不能超过/)
    expect(() => resolveUsageFilter({ status: 'bogus' as never })).toThrow()
  })

  it('summarizes and breaks down records', () => {
    const totals = summarizeUsage(records)
    expect(totals.calls).toBe(3)
    expect(totals.successCalls).toBe(2)
    expect(totals.failedCalls).toBe(1)
    expect(totals.totalTokens).toBe(450)
    expect(totals.pricedCalls).toBe(2)
    expect(totals.noUsageCalls).toBe(1)
    expect(totals.estimatedCostUsd).toBeCloseTo(0.005)

    const byRole = breakdownUsage(records, 'role')
    expect(byRole.map((row) => row.key)).toEqual(['plan', 'coding'])
    expect(byRole[0]?.bucket.calls).toBe(2)
    expect(byRole[0]?.bucket.totalTokens).toBe(450)
    const byProject = breakdownUsage(records, 'project')
    expect(byProject.map((row) => row.key)).toEqual(['p2', 'p1'])
  })

  it('builds a gap-filled daily series', () => {
    const from = Date.parse('2026-12-24T00:00:00.000Z')
    const to = Date.parse('2026-12-26T23:59:59.000Z')
    const series = buildUsageSeries(records, from, to)
    expect(series.map((point) => point.date)).toEqual([
      '2026-12-24',
      '2026-12-25',
      '2026-12-26',
    ])
    expect(series[0]?.bucket.calls).toBe(0)
    expect(series[1]?.bucket.calls).toBe(1)
    expect(series[2]?.bucket.calls).toBe(2)
    expect(series[2]?.bucket.totalTokens).toBe(300)
  })

  it('lists records newest first with filters', async () => {
    for (const record of records) {
      await recordModelUsage({
        workspaceId: record.workspaceId,
        projectId: record.projectId,
        taskId: record.taskId,
        runId: record.runId,
        role: record.role,
        actorName: record.actorName,
        provider: record.provider,
        model: record.model,
        status: record.status,
        startedAt: record.startedAt,
        finishedAt: record.finishedAt,
        durationMs: record.durationMs,
        inputTokens: record.inputTokens,
        outputTokens: record.outputTokens,
        cacheReadTokens: record.cacheReadTokens,
        cacheWriteTokens: record.cacheWriteTokens,
        reasoningTokens: record.reasoningTokens,
        totalTokens: record.totalTokens,
        usageSource: record.usageSource,
        errorSummary: record.errorSummary,
      })
    }
    const all = await listUsageRecords({
      from: '2026-12-24T00:00:00Z',
      to: '2026-12-27T00:00:00Z',
    })
    expect(all.map((record) => record.runId)).toEqual(['r3', 'r2', 'r1'])
    const plan = await listUsageRecords({
      from: '2026-12-24T00:00:00Z',
      to: '2026-12-27T00:00:00Z',
      role: 'plan',
      status: 'success',
    })
    expect(plan.map((record) => record.runId)).toEqual(['r3', 'r1'])
    const task = await listUsageRecords({
      from: '2026-12-24T00:00:00Z',
      to: '2026-12-27T00:00:00Z',
      taskId: 't2',
    })
    expect(task.map((record) => record.runId)).toEqual(['r2'])
  })

  it('exports CSV with headers, escaping and formula-injection guard', () => {
    const csv = formatUsageCsv(records, {
      projectName: (id) => `Project ${id}`,
      taskTitle: (id) => `Task ${id}`,
    })
    const lines = csv.trimEnd().split('\n')
    expect(lines[0]).toBe(USAGE_CSV_HEADERS.join(','))
    expect(lines).toHaveLength(4)
    expect(lines[1]).toContain('Project p1')
    expect(lines[1]).toContain('Task t1')
    expect(lines[2]).toContain(',no_usage,')
    expect(lines[3]).toContain('项目对话')
    expect(lines[3]).toContain(',priced,0.004,USD,')

    const dangerous = {
      ...records[0]!,
      actorName: '=HYPERLINK("http://x")',
      errorSummary: 'comma, "quote"\nnewline',
    }
    const dangerCsv = formatUsageCsv([dangerous], {
      projectName: (id) => id,
      taskTitle: (id) => id,
    })
    expect(dangerCsv).toContain("'=HYPERLINK")
    expect(dangerCsv).toContain('"comma, ""quote""\nnewline"')
  })
})

describe('step collector', () => {
  const ctx = {
    workspaceId: 'ws-1',
    projectId: 'p-1',
    taskId: 't-1',
    runId: 'r-1',
    role: 'plan',
    actorName: 'plan-agent',
    provider: 'opencode-go',
    model: 'opencode-go/deepseek-v4.1-flash',
  }

  it('extracts per-step usage and timing from onStepFinish events', () => {
    const now = Date.parse('2026-12-26T08:00:10.000Z')
    const input = buildStepUsageInput(
      {
        response: { timestamp: new Date('2026-12-26T08:00:05.000Z'), modelId: 'deepseek-v4.1-flash' },
        usage: {
          inputTokens: 28059,
          outputTokens: 3167,
          cachedInputTokens: 27904,
          reasoningTokens: 12,
          totalTokens: 31226,
        },
      },
      ctx,
      now,
    )
    expect(input.status).toBe('success')
    expect(input.inputTokens).toBe(28059)
    expect(input.outputTokens).toBe(3167)
    expect(input.cacheReadTokens).toBe(27904)
    expect(input.reasoningTokens).toBe(12)
    expect(input.totalTokens).toBe(31226)
    expect(input.durationMs).toBe(5000)
    expect(input.startedAt).toBe('2026-12-26T08:00:05.000Z')
    expect(input.finishedAt).toBe('2026-12-26T08:00:10.000Z')
    expect(input.usageSource).toBe('sdk')

    const missingUsage = buildStepUsageInput({}, ctx, now)
    expect(missingUsage.status).toBe('success')
    expect(missingUsage.usageSource).toBe('unknown')
    expect(missingUsage.totalTokens).toBeNull()
    expect(missingUsage.durationMs).toBe(0)

    const erroredStep = buildStepUsageInput(
      { finishReason: 'error', response: { timestamp: new Date(now - 1200) }, usage: {} },
      ctx,
      now,
    )
    expect(erroredStep.status).toBe('failed')
    expect(erroredStep.usageSource).toBe('unknown')
    expect(erroredStep.errorSummary).toContain('finishReason')
    expect(erroredStep.durationMs).toBe(1200)
  })

  it('builds sanitized failure usage records', () => {
    const input = buildFailureUsageInput(ctx, {
      status: 'failed',
      startedAtMs: 1000,
      finishedAtMs: 3456,
      error: 'request failed: Bearer sk-secret123456',
    })
    expect(input.status).toBe('failed')
    expect(input.durationMs).toBe(2456)
    expect(input.inputTokens).toBeNull()
    expect(input.usageSource).toBe('unknown')
    expect(input.errorSummary).not.toContain('sk-secret123456')
    const cancelled = buildFailureUsageInput(ctx, {
      status: 'cancelled',
      startedAtMs: 2000,
      finishedAtMs: 1000,
      error: 'Agent 运行已取消',
    })
    expect(cancelled.status).toBe('cancelled')
    expect(cancelled.durationMs).toBe(0)
  })

  it('derives provider from model refs', () => {
    expect(providerFromModel('opencode-go/deepseek-v4.1-flash')).toBe('opencode-go')
    expect(providerFromModel('deepseek-chat')).toBe('unknown')
    expect(providerFromModel('/bad')).toBe('unknown')
  })
})

describe('workspace directory helper', () => {
  it('type-level sanity: workspace data dir exists', () => {
    mkdirSync(join(testHome, 'x'), { recursive: true })
    expect(getDataDir()).toBe(join(testHome, 'default-ws', '.agentworkingplane'))
  })
})
