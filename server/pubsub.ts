/**
 * 实时事件 PubSub 抽象：
 * - 默认进程内实现（单实例）；
 * - 设置环境变量 `REDIS_URL`（如 `redis://127.0.0.1:6379`）后自动切换为 Redis 驱动，
 *   多个服务实例可通过同一 Redis 广播任务 / 协作记录变更事件。
 *
 * 事件 payload 自带 `workspaceId`，订阅端在 resolver 中按工作区与任务可见性过滤。
 */
import Redis from 'ioredis'
import { incCounter, incGauge, observeHistogram } from './metrics'

type Listener = (payload: unknown) => void

export type PubSubKind = 'memory' | 'redis'

interface PubSubDriver {
  kind: PubSubKind
  publish(topic: string, payload: unknown): Promise<void> | void
  addListener(topic: string, listener: Listener): void
  removeListener(topic: string, listener: Listener): void
  close(): Promise<void>
}

/** 进程内驱动：单实例默认实现。 */
function createMemoryDriver(): PubSubDriver {
  const listeners = new Map<string, Set<Listener>>()
  return {
    kind: 'memory',
    publish(topic, payload) {
      const set = listeners.get(topic)
      if (!set) return
      for (const listener of [...set]) listener(payload)
    },
    addListener(topic, listener) {
      let set = listeners.get(topic)
      if (!set) {
        set = new Set<Listener>()
        listeners.set(topic, set)
      }
      set.add(listener)
    },
    removeListener(topic, listener) {
      const set = listeners.get(topic)
      if (!set) return
      set.delete(listener)
      if (set.size === 0) listeners.delete(topic)
    },
    async close() {
      listeners.clear()
    },
  }
}

/** Redis 驱动：发布与订阅使用两条连接，订阅按 topic 引用计数管理。 */
function createRedisDriver(url: string): PubSubDriver & { ready(): Promise<void> } {
  const publisher = new Redis(url, {
    lazyConnect: true,
    maxRetriesPerRequest: 3,
    enableOfflineQueue: true,
  })
  const subscriber = new Redis(url, {
    lazyConnect: true,
    maxRetriesPerRequest: null,
  })
  const listeners = new Map<string, Set<Listener>>()
  const subscribedTopics = new Set<string>()

  subscriber.on('message', (channel: string, message: string) => {
    const set = listeners.get(channel)
    if (!set || set.size === 0) return
    let payload: unknown
    try {
      payload = JSON.parse(message) as unknown
    } catch {
      return
    }
    for (const listener of [...set]) listener(payload)
  })
  subscriber.on('error', (cause) => {
    console.error(`pubsub redis subscriber error: ${cause.message}`)
  })
  publisher.on('error', (cause) => {
    console.error(`pubsub redis publisher error: ${cause.message}`)
  })

  return {
    kind: 'redis',
    async ready() {
      await publisher.connect()
      await subscriber.connect()
      await publisher.ping()
    },
    async publish(topic, payload) {
      try {
        await publisher.publish(topic, JSON.stringify(payload))
      } catch (cause) {
        console.error(
          `pubsub redis publish failed: ${cause instanceof Error ? cause.message : String(cause)}`,
        )
      }
    },
    addListener(topic, listener) {
      let set = listeners.get(topic)
      if (!set) {
        set = new Set<Listener>()
        listeners.set(topic, set)
      }
      set.add(listener)
      if (!subscribedTopics.has(topic)) {
        subscribedTopics.add(topic)
        void subscriber.subscribe(topic).catch((cause: unknown) => {
          subscribedTopics.delete(topic)
          console.error(
            `pubsub redis subscribe failed: ${cause instanceof Error ? cause.message : String(cause)}`,
          )
        })
      }
    },
    removeListener(topic, listener) {
      const set = listeners.get(topic)
      if (!set) return
      set.delete(listener)
      if (set.size === 0) {
        listeners.delete(topic)
        if (subscribedTopics.delete(topic)) {
          void subscriber.unsubscribe(topic).catch(() => undefined)
        }
      }
    },
    async close() {
      listeners.clear()
      subscribedTopics.clear()
      try {
        await subscriber.quit()
      } catch {
        subscriber.disconnect()
      }
      try {
        await publisher.quit()
      } catch {
        publisher.disconnect()
      }
    },
  }
}

let driver: PubSubDriver = createMemoryDriver()

/** 当前使用的 PubSub 驱动类型。 */
export function getPubSubKind(): PubSubKind {
  return driver.kind
}

/**
 * 初始化 PubSub：`REDIS_URL` 存在时连接 Redis 并启用跨实例广播；
 * Redis 连接失败会抛出异常，由启动入口决定是否终止（默认终止，避免静默退化为单实例）。
 */
export async function initPubSub(): Promise<PubSubKind> {
  const url = process.env.REDIS_URL?.trim()
  if (!url) {
    driver = createMemoryDriver()
    return 'memory'
  }
  const redisDriver = createRedisDriver(url)
  try {
    await redisDriver.ready()
  } catch (cause) {
    await redisDriver.close()
    throw new Error(
      `Redis PubSub 初始化失败（${url}）：${cause instanceof Error ? cause.message : String(cause)}`,
    )
  }
  driver = redisDriver
  return 'redis'
}

/** 关闭 PubSub 连接（优雅退出）。 */
export async function closePubSub(): Promise<void> {
  await driver.close()
  driver = createMemoryDriver()
}

/** 发布事件到指定主题。 */
export function publish(topic: string, payload: unknown): void {
  const startedAt = performance.now()
  incCounter('wp_pubsub_published_total', { topic })
  void Promise.resolve(driver.publish(topic, payload))
    .catch(() => undefined)
    .finally(() => {
      observeHistogram('wp_pubsub_publish_ms', performance.now() - startedAt, { topic })
    })
}

/** 订阅主题，返回符合 AsyncIterableIterator 的异步迭代器。 */
export function subscribe<T>(topic: string): AsyncIterableIterator<T> {
  const pushQueue: T[] = []
  const pullQueue: Array<(result: IteratorResult<T>) => void> = []
  let finished = false

  const listener: Listener = (payload) => {
    const value = payload as T
    const pending = pullQueue.shift()
    if (pending) pending({ value, done: false })
    else pushQueue.push(value)
  }

  incGauge('wp_pubsub_subscribers', 1, { topic })
  let gaugeReleased = false
  const cleanup = (): void => {
    if (finished) return
    finished = true
    if (!gaugeReleased) {
      gaugeReleased = true
      incGauge('wp_pubsub_subscribers', -1, { topic })
    }
    driver.removeListener(topic, listener)
    while (pullQueue.length > 0) {
      const pending = pullQueue.shift()
      pending?.({ value: undefined, done: true })
    }
  }

  driver.addListener(topic, listener)

  const iterator: AsyncIterableIterator<T> = {
    next() {
      if (pushQueue.length > 0) {
        return Promise.resolve({ value: pushQueue.shift() as T, done: false })
      }
      if (finished) return Promise.resolve({ value: undefined, done: true })
      return new Promise<IteratorResult<T>>((resolve) => {
        pullQueue.push(resolve)
      })
    },
    return() {
      cleanup()
      return Promise.resolve({ value: undefined, done: true })
    },
    throw(error?: unknown) {
      cleanup()
      return Promise.reject(error)
    },
    [Symbol.asyncIterator]() {
      return iterator
    },
  }
  return iterator
}

/** 按条件过滤异步迭代器（用于按 taskId / 工作区 / 可见性过滤事件）。 */
export async function* filterAsyncIterable<T>(
  source: AsyncIterableIterator<T>,
  predicate: (value: T) => boolean,
): AsyncIterableIterator<T> {
  try {
    for await (const value of source) {
      if (predicate(value)) yield value
    }
  } finally {
    await source.return?.()
  }
}
