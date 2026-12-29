/**
 * 公开只读分享端点（Plane 吸纳 P0-3a）：`GET /share/<token>`。
 *
 * - 不接触 GraphQL 鉴权 / Cookie / Agent Token；仅凭高熵 token 访问；
 * - 支持 HTML（只读 Board / List 简版）、JSON、CSV、Markdown 导出（`?format=json|csv|markdown`）；
 * - 数据脱敏：只包含任务标题 / 状态 / 优先级 / 截止日 / 标签 / 里程碑标题 / 负责人显示名；
 *   永不包含 private 任务、notes、Memo/Review/Submission/Acceptance、附件、评论、Agent 运行、
 *   成员用户名 / 邮箱、workspaceId、token / secret 回显；
 * - 无效 / 撤销 / 过期 token 统一返回 404（不泄露链接状态）；按 IP 限流（429 + Retry-After）；
 * - 响应统一 `Cache-Control: no-store` + `X-Robots-Tag: noindex, nofollow` + `Referrer-Policy: no-referrer`；
 * - 成功 GET 累加 viewCount / lastViewedAt 并写审计 `share_link.viewed`（detail 不含 token）。
 */
import type { IncomingMessage, ServerResponse } from 'node:http'
import { appendAuditEvent } from './audit'
import { listUsers } from './auth'
import { listMilestones } from './milestones'
import { getSavedView } from './savedViews'
import {
  getShareLinkByToken,
  recordShareLinkView,
} from './shareLinks'
import { readTasks, runWithWorkspace, workspaceInfo } from './storage'
import {
  SHARE_TASK_PRIORITY_LABELS,
  SHARE_TASK_STATUS_LABELS,
  isValidShareTokenShape,
  isShareLinkActive,
  type PublicShareData,
  type PublicShareLayout,
  type PublicShareTask,
  type ShareLink,
} from '../src/domain/shareLink'
import { filterTasks, sortTasksForView } from '../src/domain/savedView'
import { todayIso } from '../src/domain/date'
import { getWorkspaceOrg } from './workspaceOrg'
import {
  listAllWorkspaces,
  runtimeOf,
  type WorkspaceRecord,
} from './workspaces'

const DEFAULT_SHARE_RATE_LIMIT_MAX = 60
const DEFAULT_SHARE_RATE_LIMIT_WINDOW_MS = 60_000
const STATUS_COLUMNS = ['open', 'in_progress', 'review', 'completed'] as const

// —— 公开分享限流（进程内按客户端 key 固定窗口；多实例部署建议改用共享存储 / 网关限流） ——
interface ShareRateWindow {
  count: number
  resetAt: number
}

const shareRateWindows = new Map<string, ShareRateWindow>()

function parseIntEnv(name: string, fallback: number): number {
  const raw = process.env[name]?.trim()
  if (!raw) return fallback
  const parsed = Number.parseInt(raw, 10)
  return Number.isFinite(parsed) && parsed > 0 ? Math.trunc(parsed) : fallback
}

function shareRateLimitMax(): number {
  return parseIntEnv('WORKING_PLANE_SHARE_RATE_LIMIT_MAX', DEFAULT_SHARE_RATE_LIMIT_MAX)
}

function shareRateLimitWindowMs(): number {
  return parseIntEnv('WORKING_PLANE_SHARE_RATE_LIMIT_WINDOW_MS', DEFAULT_SHARE_RATE_LIMIT_WINDOW_MS)
}

/** 检查并消耗一次限流配额（固定窗口）。 */
export function checkShareRateLimit(
  key: string,
  now: number = Date.now(),
): { allowed: boolean; retryAfterSeconds: number } {
  const windowMs = shareRateLimitWindowMs()
  const max = shareRateLimitMax()
  const normalizedKey = key.trim().length > 0 ? key.trim() : 'unknown'
  if (shareRateWindows.size > 5000) {
    for (const [entryKey, entry] of shareRateWindows) {
      if (entry.resetAt <= now) shareRateWindows.delete(entryKey)
    }
  }
  const current = shareRateWindows.get(normalizedKey)
  if (current === undefined || current.resetAt <= now) {
    shareRateWindows.set(normalizedKey, { count: 1, resetAt: now + windowMs })
    return { allowed: true, retryAfterSeconds: 0 }
  }
  if (current.count >= max) {
    return {
      allowed: false,
      retryAfterSeconds: Math.max(1, Math.ceil((current.resetAt - now) / 1000)),
    }
  }
  current.count += 1
  return { allowed: true, retryAfterSeconds: 0 }
}

/** 测试 / 运维辅助：清空进程内限流窗口。 */
export function resetShareRateLimitState(): void {
  shareRateWindows.clear()
}

function clientKeyOf(req: IncomingMessage): string {
  const forwarded = req.headers['x-forwarded-for']
  const raw = Array.isArray(forwarded) ? forwarded[0] : forwarded
  if (typeof raw === 'string' && raw.trim().length > 0) {
    return raw.split(',')[0]?.trim() ?? 'unknown'
  }
  const remote = req.socket?.remoteAddress
  return typeof remote === 'string' && remote.length > 0 ? remote : 'unknown'
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

function statusLabel(status: string): string {
  return SHARE_TASK_STATUS_LABELS[status] ?? status
}

function priorityLabel(priority: string): string {
  return SHARE_TASK_PRIORITY_LABELS[priority] ?? priority
}

function layoutOverrideOf(url: URL): PublicShareLayout | null {
  const raw = url.searchParams.get('layout')?.trim().toLowerCase()
  return raw === 'board' || raw === 'list' ? raw : null
}

function formatOf(url: URL): 'html' | 'json' | 'csv' | 'markdown' | null {
  const raw = url.searchParams.get('format')?.trim().toLowerCase()
  if (raw === undefined || raw.length === 0 || raw === 'html') return 'html'
  if (raw === 'json') return 'json'
  if (raw === 'csv') return 'csv'
  if (raw === 'markdown' || raw === 'md') return 'markdown'
  return null
}

async function findShareTarget(rawToken: string): Promise<{
  link: ShareLink
  record: WorkspaceRecord
} | null> {
  let token: string
  try {
    token = decodeURIComponent(rawToken).trim()
  } catch {
    return null
  }
  if (!isValidShareTokenShape(token)) return null
  const records = await listAllWorkspaces()
  for (const record of records) {
    if (record.archivedAt !== null) continue
    const result = await runWithWorkspace(runtimeOf(record), async () => {
      const link = await getShareLinkByToken(token)
      if (link === null) return null
      return { link, active: isShareLinkActive(link) }
    })
    if (result !== null) {
      if (!result.active) return null
      return { link: result.link, record }
    }
  }
  return null
}

/** 构建脱敏公开分享数据（必须在目标工作区上下文中调用）。 */
async function buildPublicShareData(
  link: ShareLink,
  layoutOverride: PublicShareLayout | null,
): Promise<PublicShareData | null> {
  const allTasks = await readTasks()
  // 公开分享永远不包含 private 任务。
  const workspaceVisibleTasks = allTasks.filter((task) => task.visibility === 'workspace')
  const users = await listUsers()
  const displayNameById = new Map(users.map((user) => [user.id, user.name.trim() || user.username]))

  let tasks
  let resourceName: string
  let layout: PublicShareLayout
  let groupBy: string

  if (link.resourceKind === 'project') {
    const org = await getWorkspaceOrg()
    const project = org.projects.find((item) => item.id === link.resourceId)
    if (project === undefined) return null
    resourceName = project.name
    const projectTasks = workspaceVisibleTasks.filter((task) => task.projectId === project.id)
    tasks = sortTasksForView(projectTasks, 'status', 'asc')
    layout = layoutOverride ?? 'board'
    groupBy = 'status'
  } else {
    const view = await getSavedView(link.resourceId)
    if (view === null) return null
    resourceName = view.name
    let base = workspaceVisibleTasks
    if (view.scope === 'project' && view.projectId !== null) {
      base = base.filter((task) => task.projectId === view.projectId)
    }
    const filtered = filterTasks(base, view.filters, { today: todayIso() })
    tasks = sortTasksForView(filtered, view.sortBy, view.sortDirection)
    layout = layoutOverride ?? view.layout
    groupBy = view.groupBy
  }

  // 里程碑标题：仅按任务涉及的项目读取，不暴露里程碑 id / 日期 / 描述。
  const milestoneTitleById = new Map<string, string>()
  const projectIds = [
    ...new Set(
      tasks
        .map((task) => task.projectId)
        .filter((id): id is string => typeof id === 'string' && id.length > 0),
    ),
  ]
  for (const projectId of projectIds) {
    const milestones = await listMilestones(projectId)
    for (const milestone of milestones) milestoneTitleById.set(milestone.id, milestone.title)
  }

  const publicTasks: PublicShareTask[] = tasks.map((task) => ({
    title: task.title,
    status: task.status,
    priority: task.priority,
    dueDate: task.dueDate,
    tags: [...task.tags],
    milestone:
      task.milestoneId === null ? null : (milestoneTitleById.get(task.milestoneId) ?? null),
    assignee:
      task.assigneeId === null ? null : (displayNameById.get(task.assigneeId) ?? null),
  }))

  return {
    resourceKind: link.resourceKind,
    resourceName,
    layout,
    groupBy,
    generatedAt: new Date().toISOString(),
    expiresAt: link.expiresAt,
    taskCount: publicTasks.length,
    tasks: publicTasks,
  }
}

function renderTaskCardHtml(task: PublicShareTask): string {
  const meta: string[] = []
  meta.push(
    `<span class="badge priority-${escapeHtml(task.priority)}">优先级 ${escapeHtml(priorityLabel(task.priority))}</span>`,
  )
  if (task.dueDate !== null) meta.push(`<span class="meta">截止 ${escapeHtml(task.dueDate)}</span>`)
  if (task.assignee !== null) meta.push(`<span class="meta">负责人 ${escapeHtml(task.assignee)}</span>`)
  if (task.milestone !== null) meta.push(`<span class="meta">里程碑 ${escapeHtml(task.milestone)}</span>`)
  const tags =
    task.tags.length > 0
      ? `<div class="tags">${task.tags.map((tag) => `<span class="tag">${escapeHtml(tag)}</span>`).join('')}</div>`
      : ''
  return `<article class="card">
  <h3>${escapeHtml(task.title)}</h3>
  <div class="meta-row">${meta.join('')}</div>
  ${tags}
</article>`
}

function renderShareHtml(data: PublicShareData): string {
  const title = escapeHtml(data.resourceName)
  const board = STATUS_COLUMNS.map((status) => {
    const columnTasks = data.tasks.filter((task) => task.status === status)
    return `<section class="column" data-status="${status}">
  <header><h2>${escapeHtml(statusLabel(status))}</h2><span class="count">${columnTasks.length}</span></header>
  <div class="cards">${columnTasks.map(renderTaskCardHtml).join('\n') || '<p class="empty">暂无任务</p>'}</div>
</section>`
  }).join('\n')
  const list =
    data.tasks.length === 0
      ? '<p class="empty">暂无任务</p>'
      : `<table>
<thead><tr><th>标题</th><th>状态</th><th>优先级</th><th>截止日</th><th>标签</th><th>里程碑</th><th>负责人</th></tr></thead>
<tbody>${data.tasks
          .map(
            (task) =>
              `<tr><td>${escapeHtml(task.title)}</td><td>${escapeHtml(statusLabel(task.status))}</td><td>${escapeHtml(priorityLabel(task.priority))}</td><td>${task.dueDate === null ? '—' : escapeHtml(task.dueDate)}</td><td>${escapeHtml(task.tags.join('、') || '—')}</td><td>${task.milestone === null ? '—' : escapeHtml(task.milestone)}</td><td>${task.assignee === null ? '—' : escapeHtml(task.assignee)}</td></tr>`,
          )
          .join('\n')}</tbody>
</table>`
  const body = data.layout === 'board' ? `<div class="board">${board}</div>` : list
  const layoutLinks =
    data.layout === 'board'
      ? `<a href="?layout=list">列表视图</a>`
      : `<a href="?layout=board">看板视图</a>`
  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow">
<title>${title} · 只读分享</title>
<style>
:root { color-scheme: light; }
* { box-sizing: border-box; }
body { margin: 0; padding: 24px; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif; background: #f6f7f9; color: #1f2328; }
header.page { max-width: 1280px; margin: 0 auto 20px; display: flex; flex-wrap: wrap; align-items: center; gap: 12px; }
header.page h1 { margin: 0; font-size: 22px; }
.badge-readonly { font-size: 11px; padding: 2px 8px; border-radius: 999px; background: #e7f0ff; color: #1d4ed8; border: 1px solid #bfdbfe; }
.page-meta { color: #6b7280; font-size: 12px; }
.toolbar { max-width: 1280px; margin: 0 auto 16px; display: flex; flex-wrap: wrap; gap: 12px; font-size: 12px; }
.toolbar a { color: #1d4ed8; text-decoration: none; }
.toolbar a:hover { text-decoration: underline; }
.board { max-width: 1280px; margin: 0 auto; display: grid; grid-template-columns: repeat(4, minmax(220px, 1fr)); gap: 12px; align-items: start; overflow-x: auto; }
.column { background: #eef0f3; border-radius: 10px; padding: 10px; min-width: 220px; }
.column > header { display: flex; align-items: center; justify-content: space-between; padding: 0 2px 8px; }
.column h2 { margin: 0; font-size: 13px; color: #374151; }
.count { font-size: 11px; color: #6b7280; background: #fff; border-radius: 999px; padding: 1px 7px; }
.cards { display: flex; flex-direction: column; gap: 8px; }
.card { background: #fff; border: 1px solid #e5e7eb; border-radius: 8px; padding: 10px; box-shadow: 0 1px 2px rgba(0,0,0,.03); }
.card h3 { margin: 0 0 6px; font-size: 13px; line-height: 1.45; font-weight: 600; }
.meta-row { display: flex; flex-wrap: wrap; gap: 4px 8px; align-items: center; font-size: 11px; color: #6b7280; }
.badge.priority-high { background: #fee2e2; color: #b91c1c; padding: 1px 6px; border-radius: 999px; }
.badge.priority-medium { background: #fef3c7; color: #92400e; padding: 1px 6px; border-radius: 999px; }
.badge.priority-low { background: #e0f2fe; color: #075985; padding: 1px 6px; border-radius: 999px; }
.tags { display: flex; flex-wrap: wrap; gap: 4px; margin-top: 6px; }
.tag { font-size: 10px; background: #f3f4f6; color: #4b5563; border-radius: 4px; padding: 1px 5px; }
table { max-width: 1280px; margin: 0 auto; width: 100%; border-collapse: collapse; background: #fff; border: 1px solid #e5e7eb; border-radius: 10px; overflow: hidden; font-size: 12px; }
th, td { padding: 8px 10px; border-bottom: 1px solid #f0f1f3; text-align: left; vertical-align: top; }
th { background: #f3f4f6; color: #4b5563; font-weight: 600; font-size: 11px; }
tr:last-child td { border-bottom: 0; }
.empty { color: #9ca3af; font-size: 12px; padding: 8px; margin: 0; }
footer.note { max-width: 1280px; margin: 20px auto 0; color: #9ca3af; font-size: 11px; }
@media (max-width: 760px) { body { padding: 12px; } }
</style>
</head>
<body>
<header class="page">
  <h1>${title}</h1>
  <span class="badge-readonly">只读分享</span>
  <span class="page-meta">共 ${data.taskCount} 个任务 · 生成于 ${escapeHtml(data.generatedAt)}${data.expiresAt !== null ? ` · 有效期至 ${escapeHtml(data.expiresAt)}` : ''}</span>
</header>
<div class="toolbar">
  ${layoutLinks}
  <a href="?format=csv">导出 CSV</a>
  <a href="?format=markdown">导出 Markdown</a>
  <a href="?format=json">JSON</a>
</div>
${body}
<footer class="note">只读公开页面：仅包含任务标题、状态、优先级、截止日、标签、里程碑与负责人显示名；不包含私有任务、备注正文、协作记录、评论、附件或 Agent 运行。</footer>
</body>
</html>
`
}

function csvCell(value: string): string {
  let text = value
  // 防 CSV 公式注入（= + - @ 开头）。
  if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`
  if (/[",\r\n]/.test(text)) text = `"${text.replace(/"/g, '""')}"`
  return text
}

function renderShareCsv(data: PublicShareData): string {
  const rows: string[][] = [
    ['Title', 'Status', 'Priority', 'Due date', 'Tags', 'Milestone', 'Assignee'],
    ...data.tasks.map((task) => [
      task.title,
      task.status,
      task.priority,
      task.dueDate ?? '',
      task.tags.join('; '),
      task.milestone ?? '',
      task.assignee ?? '',
    ]),
  ]
  return `${rows.map((row) => row.map(csvCell).join(',')).join('\r\n')}\r\n`
}

function markdownCell(value: string): string {
  return value.replace(/\r?\n/g, ' ').replace(/\|/g, '\\|')
}

function renderShareMarkdown(data: PublicShareData): string {
  const lines: string[] = [
    `# ${data.resourceName}`,
    '',
    `> 只读分享 · 共 ${data.taskCount} 个任务 · 生成于 ${data.generatedAt}${data.expiresAt !== null ? ` · 有效期至 ${data.expiresAt}` : ''}`,
    '',
    '| 标题 | 状态 | 优先级 | 截止日 | 标签 | 里程碑 | 负责人 |',
    '| --- | --- | --- | --- | --- | --- | --- |',
  ]
  for (const task of data.tasks) {
    lines.push(
      `| ${markdownCell(task.title)} | ${markdownCell(statusLabel(task.status))} | ${markdownCell(priorityLabel(task.priority))} | ${task.dueDate ?? '—'} | ${markdownCell(task.tags.join('、') || '—')} | ${markdownCell(task.milestone ?? '—')} | ${markdownCell(task.assignee ?? '—')} |`,
    )
  }
  if (data.tasks.length === 0) lines.push('| — | — | — | — | — | — | — |')
  lines.push('')
  return `${lines.join('\n')}\n`
}

function basePublicHeaders(): Record<string, string> {
  return {
    'cache-control': 'no-store, max-age=0',
    pragma: 'no-cache',
    'x-robots-tag': 'noindex, nofollow',
    'referrer-policy': 'no-referrer',
    'x-content-type-options': 'nosniff',
  }
}

function sendShareError(
  req: IncomingMessage,
  res: ServerResponse,
  status: number,
  code: string,
  extraHeaders: Record<string, string> = {},
): void {
  const headers = { ...basePublicHeaders(), ...extraHeaders, 'content-type': 'application/json; charset=utf-8' }
  for (const [key, value] of Object.entries(headers)) res.setHeader(key, value)
  res.statusCode = status
  const payload = JSON.stringify({ error: code })
  res.setHeader('content-length', Buffer.byteLength(payload))
  if (req.method === 'HEAD') res.end()
  else res.end(payload)
}

function sanitizeFilenamePart(value: string): string {
  const cleaned = value
    .trim()
    .replace(/[\\/:*?"<>|\s]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80)
  return cleaned.length > 0 ? cleaned : 'share'
}

/** HTTP 入口：`GET /share/:token`（由 server/index.ts 正向路由，不经过 GraphQL 鉴权）。 */
export async function handleShareRequest(
  req: IncomingMessage,
  res: ServerResponse,
  url: URL,
  rawToken: string,
): Promise<void> {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.setHeader('allow', 'GET, HEAD')
    sendShareError(req, res, 405, 'method_not_allowed')
    return
  }

  const rate = checkShareRateLimit(clientKeyOf(req))
  if (!rate.allowed) {
    sendShareError(req, res, 429, 'rate_limited', {
      'retry-after': String(rate.retryAfterSeconds),
    })
    return
  }

  const format = formatOf(url)
  if (format === null) {
    sendShareError(req, res, 400, 'unsupported_format')
    return
  }
  const target = await findShareTarget(rawToken)
  if (target === null) {
    // 无效 / 撤销 / 过期统一 404，不泄露 token 状态。
    sendShareError(req, res, 404, 'not_found')
    return
  }

  const layoutOverride = layoutOverrideOf(url)
  let data: PublicShareData | null = null
  let workspaceId = ''
  try {
    const built = await runWithWorkspace(runtimeOf(target.record), async () => {
      const info = await workspaceInfo()
      workspaceId = info.workspaceId
      return buildPublicShareData(target.link, layoutOverride)
    })
    data = built
  } catch (cause) {
    console.warn(
      '[share] 公开分享数据构建失败:',
      cause instanceof Error ? cause.message : String(cause),
    )
    data = null
  }
  if (data === null) {
    sendShareError(req, res, 404, 'not_found')
    return
  }

  // 成功 GET 记录访问（HEAD 不计数）；失败只告警不影响响应。
  if (req.method === 'GET') {
    try {
      await runWithWorkspace(runtimeOf(target.record), async () => {
        await recordShareLinkView(target.link.id)
      })
      await appendAuditEvent({
        actor: { id: null, name: 'public-share', kind: 'system' },
        action: 'share_link.viewed',
        targetType: 'share_link',
        targetId: target.link.id,
        workspaceId: workspaceId || target.link.workspaceId,
        detail: `format=${format}; layout=${data.layout}`,
      })
    } catch (cause) {
      console.warn(
        '[share] 记录分享访问失败（不影响响应）:',
        cause instanceof Error ? cause.message : String(cause),
      )
    }
  }

  const headers = basePublicHeaders()
  let body: string
  let contentType: string
  if (format === 'json') {
    contentType = 'application/json; charset=utf-8'
    body = JSON.stringify(data)
  } else if (format === 'csv') {
    contentType = 'text/csv; charset=utf-8'
    body = renderShareCsv(data)
    res.setHeader(
      'content-disposition',
      `attachment; filename="${sanitizeFilenamePart(data.resourceName)}-${data.generatedAt.slice(0, 10)}.csv"`,
    )
  } else if (format === 'markdown') {
    contentType = 'text/markdown; charset=utf-8'
    body = renderShareMarkdown(data)
    res.setHeader(
      'content-disposition',
      `attachment; filename="${sanitizeFilenamePart(data.resourceName)}-${data.generatedAt.slice(0, 10)}.md"`,
    )
  } else {
    contentType = 'text/html; charset=utf-8'
    body = renderShareHtml(data)
    res.setHeader(
      'content-security-policy',
      "default-src 'none'; style-src 'unsafe-inline'; img-src data:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
    )
    res.setHeader('x-frame-options', 'DENY')
  }
  for (const [key, value] of Object.entries(headers)) res.setHeader(key, value)
  res.setHeader('content-type', contentType)
  res.setHeader('content-length', String(Buffer.byteLength(body)))
  res.statusCode = 200
  if (req.method === 'HEAD') {
    res.end()
    return
  }
  res.end(body)
}
