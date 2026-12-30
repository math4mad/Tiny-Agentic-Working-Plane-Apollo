/**
 * 共享的本地 pi Runtime 轮询与派单 hook。
 *
 * 多个任务卡（列表行 / 看板卡片 / 右键菜单）共用同一份 Runtime 轮询，
 * 避免每张卡各自发起 GraphQL 查询。
 */
import { useCallback, useEffect, useMemo, useState } from 'react'
import { fetchLocalRuntimes, startLocalRun } from '@/api/localRuntimes'
import type { LocalRuntimeView } from '@/domain/localRuntime'

let cache: LocalRuntimeView[] = []
let loaded = false
let timer: ReturnType<typeof setInterval> | null = null
let inflight: Promise<void> | null = null
const listeners = new Set<(runtimes: LocalRuntimeView[]) => void>()

async function refresh(): Promise<void> {
  if (inflight !== null) return await inflight
  inflight = fetchLocalRuntimes()
    .then((runtimes) => {
      cache = runtimes
      loaded = true
      for (const listener of listeners) listener(runtimes)
    })
    .catch(() => undefined)
    .finally(() => {
      inflight = null
    })
  await inflight
}

function subscribe(listener: (runtimes: LocalRuntimeView[]) => void): () => void {
  listeners.add(listener)
  if (timer === null) {
    void refresh()
    timer = setInterval(() => {
      void refresh()
    }, 5000)
  }
  return () => {
    listeners.delete(listener)
    if (listeners.size === 0 && timer !== null) {
      clearInterval(timer)
      timer = null
    }
  }
}

/** 当前在线且支持 pi 的本地 Runtime（无则返回 null）。 */
export function useOnlinePiRuntime(): {
  runtime: LocalRuntimeView | null
  ready: boolean
} {
  const [runtimes, setRuntimes] = useState<LocalRuntimeView[]>(cache)
  const [ready, setReady] = useState(loaded)

  useEffect(() => {
    const unsubscribe = subscribe((next) => {
      setRuntimes(next)
      setReady(true)
    })
    if (loaded) {
      setRuntimes(cache)
      setReady(true)
    }
    return unsubscribe
  }, [])

  const runtime = useMemo(
    () =>
      runtimes.find(
        (item) =>
          item.online &&
          item.tools.some((tool) => tool.tool === 'pi' && tool.available),
      ) ?? null,
    [runtimes],
  )
  return { runtime, ready }
}

function errorMessage(cause: unknown): string {
  const errors = (cause as { graphQLErrors?: Array<{ message?: string }> }).graphQLErrors
  if (Array.isArray(errors) && typeof errors[0]?.message === 'string') return errors[0].message
  return cause instanceof Error ? cause.message : '派任务给 pi Agent 失败'
}

export function usePiAgentDispatch(): {
  runtime: LocalRuntimeView | null
  ready: boolean
  busy: boolean
  start: (taskId: string) => Promise<{ ok: boolean; error?: string }>
} {
  const { runtime, ready } = useOnlinePiRuntime()
  const [busy, setBusy] = useState(false)

  const start = useCallback(
    async (taskId: string): Promise<{ ok: boolean; error?: string }> => {
      if (busy) return { ok: false, error: '正在派任务给 pi Agent…' }
      if (runtime === null) return { ok: false, error: '没有在线的 pi Runtime，请先启动 daemon' }
      setBusy(true)
      try {
        await startLocalRun({ taskId, runtimeId: runtime.id, cliTool: 'pi' })
        void refresh()
        return { ok: true }
      } catch (cause) {
        return { ok: false, error: errorMessage(cause) }
      } finally {
        setBusy(false)
      }
    },
    [busy, runtime],
  )

  return { runtime, ready, busy, start }
}
