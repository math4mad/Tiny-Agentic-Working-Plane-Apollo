/**
 * Plane 吸纳 P1-2b：项目级可选 Estimate 估算系统。
 *
 * - 项目级开关 estimateSystem: none（默认关闭）/ points / categories / time；
 * - Task.estimate 为可选字符串字段；
 * - none 时不接受非空估算；points 接受正数（如 1 / 3 / 1.5）；categories / time 接受非空短文本（≤40）；
 * - 不强制任何任务填写估算。
 */
import type { Task } from './task'
import type { Project } from './workspace'

export const ESTIMATE_SYSTEMS = ['none', 'points', 'categories', 'time'] as const
export type EstimateSystem = (typeof ESTIMATE_SYSTEMS)[number]

export function isValidEstimateSystem(value: unknown): value is EstimateSystem {
  return typeof value === 'string' && (ESTIMATE_SYSTEMS as readonly string[]).includes(value)
}

export function normalizeEstimateSystem(value: unknown): EstimateSystem {
  return isValidEstimateSystem(value) ? value : 'none'
}

export type EstimateValidation =
  | { ok: true; value: string | null }
  | { ok: false; error: string }

/** 按项目估算系统校验并归一化 Task.estimate；空值始终表示“未设置”。 */
export function validateEstimateValue(system: EstimateSystem, raw: unknown): EstimateValidation {
  if (raw === undefined || raw === null) return { ok: true, value: null }
  if (typeof raw !== 'string') return { ok: false, error: '估算值应为字符串' }
  const value = raw.trim()
  if (value.length === 0) return { ok: true, value: null }
  if (system === 'none') {
    return { ok: false, error: '项目未启用 Estimate 估算' }
  }
  if (system === 'points') {
    if (!/^\d+(\.\d+)?$/.test(value)) {
      return { ok: false, error: '估算点数应为正数（如 1 / 3 / 1.5）' }
    }
    const parsed = Number(value)
    if (!Number.isFinite(parsed) || parsed <= 0 || parsed > 10000) {
      return { ok: false, error: '估算点数应为 0–10000 之间的正数' }
    }
    return { ok: true, value: String(parsed) }
  }
  if (value.length > 40) {
    return {
      ok: false,
      error: system === 'categories' ? '估算分类不能超过 40 个字符' : '估算工时不能超过 40 个字符',
    }
  }
  return { ok: true, value }
}

/** 项目是否启用了估算。 */
export function projectEstimateEnabled(project: Pick<Project, 'estimateSystem'> | null): boolean {
  return project !== null && project.estimateSystem !== 'none'
}

/** 返回任务当前估算的展示文本（未设置为 null）。 */
export function taskEstimateText(task: Pick<Task, 'estimate'>): string | null {
  return typeof task.estimate === 'string' && task.estimate.trim().length > 0
    ? task.estimate.trim()
    : null
}
