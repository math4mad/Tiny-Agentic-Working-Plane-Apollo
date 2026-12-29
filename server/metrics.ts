/**
 * 轻量进程内指标（Plane P2-7 阶段 0）：无外部依赖的 counter / gauge / histogram。
 *
 * - 仅保留聚合值，不记录请求正文或敏感参数；标签数量有上限，避免基数爆炸；
 * - `renderPrometheusMetrics()` 输出 Prometheus 文本格式，供 `/metrics`（默认仅本机/管理员 token）抓取；
 * - 进程重启后清零；多实例部署时每个实例独立暴露。
 */

export type MetricLabels = Record<string, string | number | null | undefined>

interface HistogramState {
  count: number
  sum: number
  buckets: number[]
}

const DEFAULT_BUCKETS = [1, 5, 10, 25, 50, 100, 250, 500, 1000, 2500, 5000, 10000]
const MAX_SERIES_PER_METRIC = 500

const counters = new Map<string, Map<string, { labels: Record<string, string>; value: number }>>()
const gauges = new Map<string, Map<string, { labels: Record<string, string>; value: number }>>()
const histograms = new Map<
  string,
  Map<string, { labels: Record<string, string>; state: HistogramState }>
>()

function normalizeLabels(labels?: MetricLabels): Record<string, string> {
  const result: Record<string, string> = {}
  if (!labels) return result
  for (const [key, value] of Object.entries(labels)) {
    if (value === undefined || value === null || value === '') continue
    result[key] = String(value)
  }
  return result
}

function labelKey(labels: Record<string, string>): string {
  return Object.keys(labels)
    .sort()
    .map((key) => `${key}=${labels[key]}`)
    .join('|')
}

function sanitizeMetricName(name: string): string {
  return name.replace(/[^a-zA-Z0-9_:]/g, '_')
}

function seriesMap<T>(
  store: Map<string, Map<string, T>>,
  name: string,
): Map<string, T> {
  const key = sanitizeMetricName(name)
  let existing = store.get(key)
  if (!existing) {
    existing = new Map<string, T>()
    store.set(key, existing)
  }
  return existing
}

export function incCounter(name: string, labels?: MetricLabels, delta = 1): void {
  const normalized = normalizeLabels(labels)
  const map = seriesMap(counters, name)
  const key = labelKey(normalized)
  const existing = map.get(key)
  if (existing) {
    existing.value += delta
    return
  }
  if (map.size >= MAX_SERIES_PER_METRIC) return
  map.set(key, { labels: normalized, value: delta })
}

export function incGauge(name: string, delta: number, labels?: MetricLabels): void {
  const normalized = normalizeLabels(labels)
  const map = seriesMap(gauges, name)
  const key = labelKey(normalized)
  const existing = map.get(key)
  if (existing) {
    existing.value += delta
    return
  }
  if (map.size >= MAX_SERIES_PER_METRIC) return
  map.set(key, { labels: normalized, value: delta })
}

export function setGauge(name: string, value: number, labels?: MetricLabels): void {
  const normalized = normalizeLabels(labels)
  const map = seriesMap(gauges, name)
  const key = labelKey(normalized)
  const existing = map.get(key)
  if (existing) {
    existing.value = value
    return
  }
  if (map.size >= MAX_SERIES_PER_METRIC) return
  map.set(key, { labels: normalized, value })
}

export function observeHistogram(
  name: string,
  value: number,
  labels?: MetricLabels,
  buckets: readonly number[] = DEFAULT_BUCKETS,
): void {
  const safeValue = Number.isFinite(value) ? Math.max(0, value) : 0
  const normalized = normalizeLabels(labels)
  const map = seriesMap(histograms, name)
  const key = labelKey(normalized)
  let existing = map.get(key)
  if (!existing) {
    if (map.size >= MAX_SERIES_PER_METRIC) return
    existing = {
      labels: normalized,
      state: { count: 0, sum: 0, buckets: buckets.map(() => 0) },
    }
    map.set(key, existing)
  }
  existing.state.count += 1
  existing.state.sum += safeValue
  for (let i = 0; i < buckets.length; i += 1) {
    if (safeValue <= buckets[i]) existing.state.buckets[i] += 1
  }
}

/** 记录一次 resolver 耗时；超过阈值时输出结构化慢日志（不含参数正文）。 */
export function recordResolverDuration(typeName: string, fieldName: string, durationMs: number): void {
  observeHistogram('wp_graphql_resolver_duration_ms', durationMs, { type: typeName, field: fieldName })
  const thresholdRaw = process.env.WORKING_PLANE_SLOW_RESOLVER_MS?.trim()
  const parsed = thresholdRaw ? Number.parseInt(thresholdRaw, 10) : Number.NaN
  const threshold = Number.isFinite(parsed) && parsed > 0 ? parsed : 200
  if (durationMs >= threshold) {
    incCounter('wp_graphql_slow_resolvers_total', { type: typeName, field: fieldName })
    console.warn(
      `[metrics] slow resolver ${typeName}.${fieldName} durationMs=${durationMs.toFixed(1)} thresholdMs=${threshold}`,
    )
  }
}

export function recordHttpRequest(
  method: string,
  route: string,
  status: number,
  durationMs: number,
): void {
  incCounter('wp_http_requests_total', { method, route, status })
  observeHistogram('wp_http_request_duration_ms', durationMs, { method, route })
  if (status >= 500) incCounter('wp_http_errors_total', { method, route, status })
}

export interface MetricsSnapshot {
  counters: Record<string, Array<{ labels: Record<string, string>; value: number }>>
  gauges: Record<string, Array<{ labels: Record<string, string>; value: number }>>
  histograms: Record<
    string,
    Array<{ labels: Record<string, string>; count: number; sum: number; buckets: number[] }>
  >
}

export function snapshotMetrics(): MetricsSnapshot {
  const snapshot: MetricsSnapshot = { counters: {}, gauges: {}, histograms: {} }
  for (const [name, map] of counters) {
    snapshot.counters[name] = [...map.values()].map((item) => ({
      labels: item.labels,
      value: item.value,
    }))
  }
  for (const [name, map] of gauges) {
    snapshot.gauges[name] = [...map.values()].map((item) => ({
      labels: item.labels,
      value: item.value,
    }))
  }
  for (const [name, map] of histograms) {
    snapshot.histograms[name] = [...map.values()].map((item) => ({
      labels: item.labels,
      count: item.state.count,
      sum: item.state.sum,
      buckets: [...item.state.buckets],
    }))
  }
  return snapshot
}

export function resetMetrics(): void {
  counters.clear()
  gauges.clear()
  histograms.clear()
}

function escapeLabelValue(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\n/g, '\\n')
}

function formatLabels(labels: Record<string, string>, extra?: Record<string, string>): string {
  const entries = { ...labels, ...(extra ?? {}) }
  const keys = Object.keys(entries).sort()
  if (keys.length === 0) return ''
  return `{${keys.map((key) => `${key}="${escapeLabelValue(entries[key])}"`).join(',')}}`
}

/** 输出 Prometheus 文本格式指标。 */
export function renderPrometheusMetrics(): string {
  const lines: string[] = []
  for (const [name, map] of counters) {
    lines.push(`# TYPE ${name} counter`)
    for (const item of map.values()) {
      lines.push(`${name}${formatLabels(item.labels)} ${item.value}`)
    }
  }
  for (const [name, map] of gauges) {
    lines.push(`# TYPE ${name} gauge`)
    for (const item of map.values()) {
      lines.push(`${name}${formatLabels(item.labels)} ${item.value}`)
    }
  }
  for (const [name, map] of histograms) {
    lines.push(`# TYPE ${name} histogram`)
    for (const item of map.values()) {
      for (let i = 0; i < DEFAULT_BUCKETS.length; i += 1) {
        lines.push(
          `${name}_bucket${formatLabels(item.labels, { le: String(DEFAULT_BUCKETS[i]) })} ${item.state.buckets[i]}`,
        )
      }
      lines.push(`${name}_bucket${formatLabels(item.labels, { le: '+Inf' })} ${item.state.count}`)
      lines.push(`${name}_sum${formatLabels(item.labels)} ${item.state.sum}`)
      lines.push(`${name}_count${formatLabels(item.labels)} ${item.state.count}`)
    }
  }
  return `${lines.join('\n')}\n`
}
