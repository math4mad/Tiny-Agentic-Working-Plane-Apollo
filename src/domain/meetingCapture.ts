/**
 * Asana 吸纳 P1-15：AI Meetings / 外部捕获入口领域模型与确定性 action item 提取。
 */
export const MEETING_MAX_TRANSCRIPT_LENGTH = 50000
export const MEETING_MAX_SUGGESTIONS = 20

export interface MeetingSuggestion {
  id: string
  title: string
  notes: string
  priority: 'high' | 'medium' | 'low'
  assigneeHint: string | null
  sourceLine: string
}

export interface MeetingCapture {
  id: string
  projectId: string
  title: string
  transcript: string
  suggestions: MeetingSuggestion[]
  acceptedSuggestionIds: string[]
  createdTaskIds: string[]
  createdBy: string
  createdAt: string
  updatedAt: string
  version: number
}

export function normalizeMeetingTranscript(raw: unknown): string {
  if (typeof raw !== 'string') throw new Error('会议记录不能为空')
  const text = raw.trim()
  if (text.length === 0) throw new Error('会议记录不能为空')
  if (text.length > MEETING_MAX_TRANSCRIPT_LENGTH) throw new Error(`会议记录不能超过 ${MEETING_MAX_TRANSCRIPT_LENGTH} 个字符`)
  return text
}

export function normalizeMeetingTitle(raw: unknown, fallbackDate: string): string {
  if (raw === undefined || raw === null || (typeof raw === 'string' && raw.trim().length === 0)) {
    return `会议捕获 ${fallbackDate}`
  }
  if (typeof raw !== 'string') throw new Error('会议标题不合法')
  const title = raw.replace(/\s+/g, ' ').trim()
  if (title.length > 120) throw new Error('会议标题不能超过 120 个字符')
  return title
}

const ACTION_HINT = /(?:\b(?:todo|action|next\s*step|follow[- ]?up|deadline)\b|待办\s*[:：]|行动项\s*[:：]|请|需要|负责|安排|准备|整理|输出|跟进|后续|下一步)/i
const HIGH_PRIORITY_HINT = /(urgent|asap|blocker|紧急|高优|阻塞|立刻|马上|今天)/i
const LOW_PRIORITY_HINT = /(optional|nice[- ]to[- ]have|可选|有空|以后|低优)/i

function cleanLine(raw: string): string {
  return raw
    .replace(/^\s*(?:[-*+•]|\d+[.)、])\s*/, '')
    .replace(/^\s*\[[ xX]?\]\s*/, '')
    .replace(/^(?:todo|action|待办事项|待办|行动项|下一步|后续)\s*[:：]\s*/i, '')
    .replace(/^请\s*/, '')
    .replace(/\s+/g, ' ')
    .trim()
}

function splitAssignee(line: string): { text: string; assignee: string | null } {
  const match = /^(?:负责人|assignee|owner)\s*[:：]\s*([^\s，,。;；]+)[\s，,。;；-]*(.*)$/i.exec(line)
  if (match) return { text: match[2]?.trim() || line, assignee: match[1] }
  const atMatch = /^(?:@([\w\u4e00-\u9fa5.-]{1,40}))\s+(.+)$/.exec(line)
  if (atMatch) return { text: atMatch[2].trim(), assignee: atMatch[1] }
  return { text: line, assignee: null }
}

/** 从会议转写/记录确定性提取建议任务（不写盘；供 Human 确认后创建）。 */
export function extractMeetingSuggestions(
  transcript: string,
  options: { idFactory?: () => string; max?: number } = {},
): MeetingSuggestion[] {
  const idFactory = options.idFactory ?? (() => crypto.randomUUID())
  const max = Math.min(MEETING_MAX_SUGGESTIONS, Math.max(1, Math.trunc(options.max ?? 12)))
  const lines = transcript.split(/\r?\n/).map((line) => line.trim()).filter((line) => line.length > 0)
  const suggestions: MeetingSuggestion[] = []
  const seen = new Set<string>()
  const push = (line: string, forced: boolean) => {
    if (suggestions.length >= max) return
    const cleaned = cleanLine(line)
    if (cleaned.length < 2) return
    if (!forced && !ACTION_HINT.test(cleaned) && !/^\[[ xX]?\]/.test(line.trim())) return
    const { text, assignee } = splitAssignee(cleaned)
    if (text.length < 2) return
    const title = text.length > 140 ? `${text.slice(0, 139)}…` : text
    const key = title.toLowerCase()
    if (seen.has(key)) return
    seen.add(key)
    const priority = HIGH_PRIORITY_HINT.test(text) ? 'high' : LOW_PRIORITY_HINT.test(text) ? 'low' : 'medium'
    suggestions.push({
      id: idFactory(),
      title,
      notes: `来源会议记录：\n${line.trim()}`,
      priority,
      assigneeHint: assignee,
      sourceLine: line.trim().slice(0, 500),
    })
  }
  const actionLines = lines.filter((line) => ACTION_HINT.test(line) || /^\s*\[[ xX]?\]/.test(line))
  if (actionLines.length > 0) {
    for (const line of actionLines) push(line, true)
  } else {
    // 无显式行动词时，退化为提取带列表标记的条目；再没有则取前 3 行非空内容。
    const bulletLines = lines.filter((line) => /^\s*(?:[-*+•]|\d+[.)、])\s+/.test(line))
    if (bulletLines.length > 0) for (const line of bulletLines) push(line, true)
    else for (const line of lines.slice(0, 3)) push(line, true)
  }
  return suggestions
}

export function normalizeMeetingSuggestionStored(raw: unknown): MeetingSuggestion | null {
  if (typeof raw !== 'object' || raw === null) return null
  const item = raw as Partial<MeetingSuggestion>
  if (typeof item.id !== 'string' || typeof item.title !== 'string' || typeof item.notes !== 'string') return null
  return {
    id: item.id,
    title: item.title,
    notes: item.notes,
    priority: item.priority === 'high' || item.priority === 'low' ? item.priority : 'medium',
    assigneeHint: typeof item.assigneeHint === 'string' && item.assigneeHint.length > 0 ? item.assigneeHint : null,
    sourceLine: typeof item.sourceLine === 'string' ? item.sourceLine : '',
  }
}

export function normalizeMeetingCaptureStored(raw: unknown): MeetingCapture | null {
  if (typeof raw !== 'object' || raw === null) return null
  const item = raw as Partial<MeetingCapture>
  if (typeof item.id !== 'string' || typeof item.projectId !== 'string' || typeof item.title !== 'string') return null
  if (typeof item.transcript !== 'string' || typeof item.createdAt !== 'string') return null
  return {
    id: item.id,
    projectId: item.projectId,
    title: item.title,
    transcript: item.transcript,
    suggestions: Array.isArray(item.suggestions)
      ? item.suggestions.map(normalizeMeetingSuggestionStored).filter((s): s is MeetingSuggestion => s !== null)
      : [],
    createdTaskIds: Array.isArray(item.createdTaskIds) ? item.createdTaskIds.filter((id): id is string => typeof id === 'string') : [],
    acceptedSuggestionIds: Array.isArray(item.acceptedSuggestionIds) ? item.acceptedSuggestionIds.filter((id): id is string => typeof id === 'string') : [],
    createdBy: typeof item.createdBy === 'string' ? item.createdBy : '',
    createdAt: item.createdAt,
    updatedAt: typeof item.updatedAt === 'string' && item.updatedAt.length > 0 ? item.updatedAt : item.createdAt,
    version: typeof item.version === 'number' && item.version >= 1 ? Math.trunc(item.version) : 1,
  }
}
