/**
 * Retro 复盘沉淀的前后端共享契约：跨阶段经验、教训、最佳实践与协作规则。
 */
export const RETRO_API = {
  list: 'retro:list',
  create: 'retro:create',
  update: 'retro:update',
  delete: 'retro:delete',
} as const

/** 复盘条目类型。 */
export type RetroKind = 'lesson' | 'practice' | 'decision' | 'collaboration'

/** 一条复盘沉淀。 */
export interface RetroEntry {
  id: string
  projectId: string
  /** 简短标题，例如：避免 Agent 长上下文丢失任务约束。 */
  title: string
  /** 时间 / 阶段，例如 Stage 12 / v1.2。 */
  phase: string
  kind: RetroKind
  /** 背景与问题。 */
  background: string
  /** 根因分析。 */
  cause: string
  /** 沉淀结论（可复用的规则 / SOP）。 */
  conclusion: string
  /** 关联的 Proposals / Runs / 任务 ID 等。 */
  links: string
  createdAt: string
  updatedAt: string
  createdBy: string
}

/** 新建复盘条目输入。 */
export interface RetroCreateInput {
  projectId: string
  title: string
  phase?: string
  kind?: RetroKind
  background?: string
  cause?: string
  conclusion: string
  links?: string
}

/** 更新复盘条目输入；省略的字段保持不变。 */
export interface RetroUpdateInput {
  id: string
  title?: string
  phase?: string
  kind?: RetroKind
  background?: string
  cause?: string
  conclusion?: string
  links?: string
}
