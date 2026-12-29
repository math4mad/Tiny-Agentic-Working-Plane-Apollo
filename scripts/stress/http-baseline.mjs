#!/usr/bin/env node
/**
 * 压测基线 HTTP/GraphQL 负载脚本（Plane P2-7 阶段 0）：只读/指定 GraphQL 查询。
 * 默认读取任务列表；不调用任何外部服务；Token 只从环境变量读取，不打印。
 *
 * 用法：
 *   WORKING_PLANE_AGENT_TOKEN=wp_agent_... node scripts/stress/http-baseline.mjs \
 *     --url http://127.0.0.1:4000/graphql --requests 50 --concurrency 5
 */
import { parseArgs } from 'node:util'

const { values } = parseArgs({
  options: {
    url: { type: 'string', default: 'http://127.0.0.1:4000/graphql' },
    requests: { type: 'string', default: '50' },
    concurrency: { type: 'string', default: '5' },
    query: { type: 'string', default: '{ tasks { id title status priority } }' },
  },
})
const url = values.url
const requestCount = Math.max(1, Math.min(10000, Number.parseInt(values.requests ?? '50', 10) || 50))
const concurrency = Math.max(1, Math.min(100, Number.parseInt(values.concurrency ?? '5', 10) || 5))
const token = process.env.WORKING_PLANE_AGENT_TOKEN?.trim()
if (!token) {
  console.error('缺少 WORKING_PLANE_AGENT_TOKEN（或使用只读本地测试 Token）')
  process.exit(2)
}

const latencies = []
let errors = 0
let nextIndex = 0
async function worker() {
  while (true) {
    const index = nextIndex
    nextIndex += 1
    if (index >= requestCount) return
    const startedAt = performance.now()
    try {
      const response = await fetch(url, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ query: values.query }),
      })
      const body = await response.json().catch(() => null)
      if (!response.ok || (body && Array.isArray(body.errors) && body.errors.length > 0)) {
        errors += 1
      }
      latencies.push(performance.now() - startedAt)
    } catch {
      errors += 1
      latencies.push(performance.now() - startedAt)
    }
  }
}
const startedAt = performance.now()
await Promise.all(Array.from({ length: Math.min(concurrency, requestCount) }, () => worker()))
const totalMs = performance.now() - startedAt
latencies.sort((a, b) => a - b)
const percentile = (p) => {
  if (latencies.length === 0) return 0
  const index = Math.min(latencies.length - 1, Math.ceil((p / 100) * latencies.length) - 1)
  return latencies[Math.max(0, index)]
}
console.log(
  JSON.stringify(
    {
      url,
      requests: requestCount,
      concurrency,
      errors,
      errorRate: requestCount === 0 ? 0 : errors / requestCount,
      totalMs,
      rps: totalMs > 0 ? requestCount / (totalMs / 1000) : 0,
      latencyMs: {
        p50: percentile(50),
        p95: percentile(95),
        p99: percentile(99),
        max: latencies[latencies.length - 1] ?? 0,
      },
      note: '本脚本只产生合成只读负载；压测前请确认隔离工作区/mock 外部依赖（见 docs/stress-test-plan.md）',
    },
    null,
    2,
  ),
)
