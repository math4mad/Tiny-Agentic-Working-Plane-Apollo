/**
 * 任务工作流约束：按操作主体（Human / Agent）区分的状态转换规则（纯函数）。
 *
 * - 标准路径：open → in_progress → review → completed；
 * - 返工 / 放弃：review → in_progress、in_progress → open；
 * - 重开：completed → open；
 * - Agent 只能沿合法路径推进，且不能把任务标记为 completed；
 * - Human 拥有最终裁量权：允许标准路径之外的转换，但标记为 override（由服务端写入审计）。
 */
import type { TaskStatus } from './task'

/** 工作流操作主体类型。 */
export type TaskTransitionActorKind = 'human' | 'agent'

/** 工作流校验错误码（与 GraphQL extensions.code 对齐）。 */
export type TaskWorkflowErrorCode =
  | 'INVALID_STATUS_TRANSITION'
  | 'FORBIDDEN_STATUS_TRANSITION'
  | 'EVIDENCE_REQUIRED'

/** 触发状态变更的主体（用于校验与审计）。 */
export interface TaskTransitionActor {
  id: string
  kind: TaskTransitionActorKind
  name: string
}

/** 工作流硬拒绝错误：携带允许目标 / 缺失证据，便于调用方给出明确提示。 */
export class TaskWorkflowError extends Error {
  readonly code: TaskWorkflowErrorCode
  readonly allowedTargets: TaskStatus[]
  readonly missingEvidence: string[]

  constructor(
    code: TaskWorkflowErrorCode,
    message: string,
    details: { allowedTargets?: TaskStatus[]; missingEvidence?: string[] } = {},
  ) {
    super(message)
    this.name = 'TaskWorkflowError'
    this.code = code
    this.allowedTargets = details.allowedTargets ?? []
    this.missingEvidence = details.missingEvidence ?? []
  }
}

const ALL_STATUSES: readonly TaskStatus[] = ['open', 'in_progress', 'review', 'completed']

/** 标准前进路径。 */
export const TASK_FORWARD_TRANSITIONS: Readonly<Record<TaskStatus, readonly TaskStatus[]>> = {
  open: ['in_progress'],
  in_progress: ['review'],
  review: ['completed'],
  completed: [],
}

/** 返工 / 放弃路径（回退到前面阶段）。 */
export const TASK_REWORK_TRANSITIONS: Readonly<Record<TaskStatus, readonly TaskStatus[]>> = {
  open: [],
  in_progress: ['open'],
  review: ['in_progress'],
  completed: [],
}

/** 重开路径（仅 Human 常用）。 */
export const TASK_REOPEN_TRANSITIONS: Readonly<Record<TaskStatus, readonly TaskStatus[]>> = {
  open: [],
  in_progress: [],
  review: [],
  completed: ['open'],
}

/** Agent 允许的转换（不含任何 → completed；完成必须由 Human 验收）。 */
export const AGENT_ALLOWED_TRANSITIONS: Readonly<Record<TaskStatus, readonly TaskStatus[]>> = {
  open: ['in_progress'],
  in_progress: ['review', 'open'],
  review: ['in_progress'],
  completed: [],
}

/** 标准路径（前进 + 返工 + 重开）下，某状态的合法目标。 */
export function standardTargetsFrom(from: TaskStatus): TaskStatus[] {
  const targets = [
    ...TASK_FORWARD_TRANSITIONS[from],
    ...TASK_REWORK_TRANSITIONS[from],
    ...TASK_REOPEN_TRANSITIONS[from],
  ]
  return [...new Set(targets)]
}

/** 给定主体与当前状态允许的目标状态列表（用于错误提示与文档）。 */
export function allowedTargetsForActor(
  from: TaskStatus,
  actorKind: TaskTransitionActorKind,
): TaskStatus[] {
  if (actorKind === 'agent') return [...AGENT_ALLOWED_TRANSITIONS[from]]
  return ALL_STATUSES.filter((status) => status !== from)
}

/** 一次状态转换的判定结果。 */
export interface TaskTransitionDecision {
  allowed: boolean
  code?: TaskWorkflowErrorCode
  message?: string
  allowedTargets: TaskStatus[]
  /** 是否属于 Human 越过标准路径的 override（需要审计标记）。 */
  override: boolean
}

/**
 * 判定 `from → to` 是否允许。
 * 同状态视为 no-op（allowed=true, override=false）；证据校验由服务端在写入前追加。
 */
export function decideTaskStatusTransition(
  from: TaskStatus,
  to: TaskStatus,
  actorKind: TaskTransitionActorKind,
): TaskTransitionDecision {
  const allowedTargets = allowedTargetsForActor(from, actorKind)
  if (from === to) {
    return { allowed: true, allowedTargets, override: false }
  }

  if (actorKind === 'agent') {
    if (to === 'completed') {
      return {
        allowed: false,
        code: 'FORBIDDEN_STATUS_TRANSITION',
        message: `Agent 不能将任务标记为 completed（${from} → completed），需由 Human 验收。允许的目标状态：${allowedTargets.join(', ') || '无'}`,
        allowedTargets,
        override: false,
      }
    }
    if (!AGENT_ALLOWED_TRANSITIONS[from].includes(to)) {
      return {
        allowed: false,
        code: 'INVALID_STATUS_TRANSITION',
        message: `非法状态转换：${from} → ${to}（Agent）。允许的目标状态：${allowedTargets.join(', ') || '无'}`,
        allowedTargets,
        override: false,
      }
    }
    return { allowed: true, allowedTargets, override: false }
  }

  // Human：标准路径内正常放行；其余转换允许但标记 override（写审计）。
  const standard = standardTargetsFrom(from).includes(to)
  return { allowed: true, allowedTargets, override: !standard }
}
