/**
 * OpenCode Go 用量展示领域模型：
 * 只保留与项目标题头部 chips 相关的月度剩余用量信息，并集中做响应/存储归一化。
 */
export interface ProjectOpenCodeUsage {
  /** 月度剩余百分比（0–100 整数，= 100 - monthly.percent）。 */
  monthlyRemainingPercent: number
  /** 月度已用百分比（0–100 整数，来自 monthly.percent）。 */
  monthlyUsedPercent: number
  /** OpenCode Go 月度限制状态：ok / rate-limited 等。 */
  monthlyStatus: string
  /** 月度限制重置时间（ISO 8601；接口未返回时为空字符串）。 */
  monthlyResetsAt: string
  /** 最近一次成功同步时间（ISO 8601）。 */
  updatedAt: string
}

function normalizePercent(raw: unknown, label: string): number {
  if (typeof raw !== 'number' || !Number.isFinite(raw)) {
    throw new Error(`OpenCode Go 用量响应缺少有效的 ${label}`)
  }
  return Math.min(100, Math.max(0, Math.round(raw)))
}

/** 解析 OpenCode Go `/inference/go/v1/usage` 响应；只要求 monthly 字段，其余窗口忽略。 */
export function parseOpenCodeGoUsage(
  payload: unknown,
  nowIso: string = new Date().toISOString(),
): ProjectOpenCodeUsage {
  const usage =
    typeof payload === 'object' && payload !== null
      ? (payload as { usage?: unknown }).usage
      : undefined
  const monthly =
    typeof usage === 'object' && usage !== null
      ? (usage as { monthly?: unknown }).monthly
      : undefined
  if (typeof monthly !== 'object' || monthly === null) {
    throw new Error('OpenCode Go 用量响应缺少 monthly 数据')
  }
  const item = monthly as Record<string, unknown>
  const used = normalizePercent(item.percent, 'monthly.percent')
  const status = typeof item.status === 'string' && item.status.trim().length > 0 ? item.status.trim() : 'unknown'
  const resetsAt = typeof item.resetsAt === 'string' ? item.resetsAt : ''
  return {
    monthlyRemainingPercent: Math.max(0, 100 - used),
    monthlyUsedPercent: used,
    monthlyStatus: status,
    monthlyResetsAt: resetsAt,
    updatedAt: nowIso,
  }
}

/** 读取 projects.json 中已保存的用量字段；无效或旧数据返回 null。 */
export function normalizeProjectOpenCodeUsage(raw: unknown): ProjectOpenCodeUsage | null {
  if (typeof raw !== 'object' || raw === null) return null
  const item = raw as Record<string, unknown>
  const used = item.monthlyUsedPercent
  const remaining = item.monthlyRemainingPercent
  if (typeof used !== 'number' || !Number.isFinite(used)) return null
  if (typeof remaining !== 'number' || !Number.isFinite(remaining)) return null
  if (typeof item.monthlyStatus !== 'string' || typeof item.updatedAt !== 'string') return null
  return {
    monthlyRemainingPercent: Math.min(100, Math.max(0, Math.round(remaining))),
    monthlyUsedPercent: Math.min(100, Math.max(0, Math.round(used))),
    monthlyStatus: item.monthlyStatus,
    monthlyResetsAt: typeof item.monthlyResetsAt === 'string' ? item.monthlyResetsAt : '',
    updatedAt: item.updatedAt,
  }
}
