import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  incCounter,
  incGauge,
  observeHistogram,
  recordHttpRequest,
  recordResolverDuration,
  renderPrometheusMetrics,
  resetMetrics,
  setGauge,
  snapshotMetrics,
} from '../../server/metrics'
import { enqueue } from '../../server/storage'
import { publish, subscribe } from '../../server/pubsub'

afterEach(() => {
  resetMetrics()
  delete process.env.WORKING_PLANE_SLOW_RESOLVER_MS
  vi.restoreAllMocks()
})

describe('Metrics observability (Plane P2-7a)', () => {
  it('records counters / gauges / histograms and renders Prometheus text', () => {
    incCounter('wp_test_requests_total', { method: 'GET', route: '/graphql' }, 2)
    incCounter('wp_test_requests_total', { method: 'GET', route: '/graphql' })
    incGauge('wp_test_depth', 1, { workspace: 'ws-1' })
    incGauge('wp_test_depth', 2, { workspace: 'ws-1' })
    setGauge('wp_test_uptime', 12.5)
    observeHistogram('wp_test_duration_ms', 42, { route: '/graphql' })
    observeHistogram('wp_test_duration_ms', 4200, { route: '/graphql' })

    const snapshot = snapshotMetrics()
    expect(snapshot.counters.wp_test_requests_total?.[0]).toMatchObject({
      labels: { method: 'GET', route: '/graphql' },
      value: 3,
    })
    expect(snapshot.gauges.wp_test_depth?.[0]?.value).toBe(3)
    expect(snapshot.gauges.wp_test_uptime?.[0]?.value).toBe(12.5)
    expect(snapshot.histograms.wp_test_duration_ms?.[0]).toMatchObject({
      count: 2,
      sum: 4242,
    })
    const prom = renderPrometheusMetrics()
    expect(prom).toContain('# TYPE wp_test_requests_total counter')
    expect(prom).toContain('wp_test_requests_total{method="GET",route="/graphql"} 3')
    expect(prom).toContain('# TYPE wp_test_duration_ms histogram')
    expect(prom).toContain('wp_test_duration_ms_bucket{le="50",route="/graphql"} 1')
    expect(prom).toContain('wp_test_duration_ms_bucket{le="+Inf",route="/graphql"} 2')
    expect(prom).toContain('wp_test_duration_ms_count{route="/graphql"} 2')
    recordHttpRequest('POST', '/graphql', 500, 120)
    const afterHttp = snapshotMetrics()
    expect(afterHttp.counters.wp_http_requests_total?.[0]?.value).toBe(1)
    expect(afterHttp.counters.wp_http_errors_total?.[0]?.value).toBe(1)
  })

  it('logs slow resolvers without recording request arguments', () => {
    process.env.WORKING_PLANE_SLOW_RESOLVER_MS = '10'
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    recordResolverDuration('Query', 'tasks', 25)
    expect(warn).toHaveBeenCalledTimes(1)
    expect(String(warn.mock.calls[0]?.[0])).toContain('slow resolver Query.tasks')
    expect(snapshotMetrics().counters.wp_graphql_slow_resolvers_total?.[0]?.value).toBe(1)
    recordResolverDuration('Query', 'health', 1)
    expect(warn).toHaveBeenCalledTimes(1)
  })

  it('instruments storage write queue and pubsub subscriptions', async () => {
    resetMetrics()
    await enqueue(async () => {
      await new Promise((resolve) => setTimeout(resolve, 2))
      return 'ok'
    })
    await expect(
      enqueue(async () => {
        throw new Error('boom')
      }),
    ).rejects.toThrow('boom')
    const snapshot = snapshotMetrics()
    expect(snapshot.histograms.wp_write_queue_wait_ms?.[0]?.count).toBe(2)
    expect(snapshot.histograms.wp_write_queue_exec_ms?.[0]?.count).toBe(2)
    expect(snapshot.counters.wp_write_queue_errors_total?.[0]?.value).toBe(1)
    expect(snapshot.gauges.wp_write_queue_depth?.[0]?.value).toBe(0)

    const iterator = subscribe<{ hello: string }>('test-topic')
    expect(snapshotMetrics().gauges.wp_pubsub_subscribers?.[0]?.value).toBe(1)
    publish('test-topic', { hello: 'world' })
    const next = await iterator.next()
    expect(next.value).toEqual({ hello: 'world' })
    await iterator.return?.()
    expect(snapshotMetrics().gauges.wp_pubsub_subscribers?.[0]?.value).toBe(0)
    expect(snapshotMetrics().counters.wp_pubsub_published_total?.[0]?.value).toBe(1)
  })
})
