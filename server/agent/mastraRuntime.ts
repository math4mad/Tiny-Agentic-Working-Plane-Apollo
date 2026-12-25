/**
 * 每个工作区一份的 Mastra 运行时依赖（Step D）：
 * - libSQL 本地存储：`<workspace dataDir>/mastra.db`（消息 / 线程 / working memory / observability spans）；
 * - Memory：消息历史（lastMessages: 8）+ thread 级 working memory（避免跨任务 / 跨角色串扰）；
 * - Observability + MastraStorageExporter：把 Agent / 模型 / 工具 / Memory 的 span 持久化到 libsql。
 *
 * 缓存按 dataDir 隔离：不同工作区使用不同 SQLite 文件，互不可见。
 */
import { join } from 'node:path'
import { Mastra } from '@mastra/core'
import { LibSQLStore } from '@mastra/libsql'
import { Memory } from '@mastra/memory'
import { MastraStorageExporter, Observability } from '@mastra/observability'

/** 记忆键：资源 = 工作区（long-term 隔离边界），线程 = 工作区 / 任务 / 角色。 */
export function agentMemoryKeys(
  workspaceId: string,
  taskId: string,
  role: string,
): { resourceId: string; threadId: string } {
  return {
    resourceId: `workspace:${workspaceId}`,
    threadId: `workspace:${workspaceId}/task:${taskId}/role:${role}`,
  }
}

/** thread 级 working memory 模板（每个任务+角色独立，避免跨任务串扰）。 */
export const WORKING_MEMORY_TEMPLATE = [
  '# Working Plane 工作记忆（当前任务 / 角色）',
  '',
  '## 已确认事实',
  '- ',
  '',
  '## 约束与偏好',
  '- ',
  '',
  '## 待决事项',
  '- ',
  '',
].join('\n')

/** 消息历史保留条数（仅取最近 N 条，控制上下文膨胀）。 */
export const MEMORY_LAST_MESSAGES = 8

/**
 * 消息历史 token 预算（system + history + 当前轮）：
 * 任务上下文 Prompt 本身已包含完整任务 / 协作记录 / Research，重复回放上一轮上下文与
 * 工具调用记录会让每次运行输入 token 成倍增长（实测 163k → 579k）；超出预算的旧消息
 * 会被自动裁剪（仍保存在存储中，只是不再注入上下文）。线程级 working memory 不受影响。
 */
export const MEMORY_HISTORY_MAX_TOKENS = 12_000
export const MEMORY_HISTORY_REMOVE_TOKENS = 4_000

export interface WorkspaceMastraRuntime {
  mastra: Mastra
  storage: LibSQLStore
  memory: Memory
}

const runtimes = new Map<string, WorkspaceMastraRuntime>()

/** 获取（并缓存）某个工作区数据目录对应的 Mastra 存储 / Memory / Observability。 */
export function getWorkspaceMastra(dataDir: string): WorkspaceMastraRuntime {
  const cached = runtimes.get(dataDir)
  if (cached !== undefined) return cached

  const storage = new LibSQLStore({
    id: 'working-plane-mastra',
    url: `file:${join(dataDir, 'mastra.db')}`,
  })
  const memory = new Memory({
    storage,
    options: {
      lastMessages: MEMORY_LAST_MESSAGES,
      messageHistory: {
        maxTokens: MEMORY_HISTORY_MAX_TOKENS,
        atMaxRemoveTokens: MEMORY_HISTORY_REMOVE_TOKENS,
      },
      workingMemory: {
        enabled: true,
        scope: 'thread',
        template: WORKING_MEMORY_TEMPLATE,
      },
    },
  })
  const observability = new Observability({
    configs: {
      default: {
        serviceName: 'working-plane-agents',
        exporters: [new MastraStorageExporter({ maxBatchWaitMs: 500 })],
      },
    },
  })
  const mastra = new Mastra({
    agents: {},
    storage,
    observability,
  })
  const runtime: WorkspaceMastraRuntime = { mastra, storage, memory }
  runtimes.set(dataDir, runtime)
  return runtime
}
