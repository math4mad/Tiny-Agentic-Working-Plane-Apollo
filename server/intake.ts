/**
 * 公开 Intake Form 端点（Plane P1-5a）：`GET /intake/<token>` + `POST /intake/<token>`。
 *
 * - 不经过 GraphQL 鉴权 / Cookie / Agent Token；仅凭高熵 token 访问；
 * - 无效 / 禁用 / 轮换后 / 删除后的 token 统一 404（不泄露状态）；
 * - 公开 GET 仅返回标题 / 说明 / 字段定义 / Turnstile 开关，不包含 projectId / workspaceId /
 *   createdBy / 内部 id / 提交统计；
 * - POST 支持 JSON 与 HTML 表单（application/x-www-form-urlencoded），提交创建 origin=form 任务，
 *   由任务服务按项目 triageEnabled 与 Triage 规则进入待分诊队列（或直接创建）；
 * - 防滥用：按 token+IP 固定窗口限流（429 + Retry-After）、请求体大小限制（413）、蜜罐字段、
 *   可选 Cloudflare Turnstile 校验；提交只写审计 / Inbox，不向公开响应泄露内部 id。
 */
import type { IncomingMessage, ServerResponse } from 'node:http'
import {
  INTAKE_MAX_NOTES_LENGTH,
  INTAKE_MAX_SUBMISSION_TITLE_LENGTH,
  buildPublicIntakeFormData,
  isValidIntakeTokenShape,
  validateIntakeSubmission,
  type IntakeForm,
} from '../src/domain/intakeForm'
import { appendAuditEvent } from './audit'
import {
  notifyTaskEventSafe,
  notifyWorkspaceManagersSafe,
} from './inbox'
import { createTask } from './tasks'
import {
  getIntakeFormByToken,
  recordIntakeFormSubmission,
} from './intakeForms'
import { runWithWorkspace, workspaceInfo } from './storage'
import {
  listAllWorkspaces,
  runtimeOf,
  type WorkspaceRecord,
} from './workspaces'

const DEFAULT_INTAKE_RATE_LIMIT_MAX = 30
const DEFAULT_INTAKE_RATE_LIMIT_WINDOW_MS = 60_000
const DEFAULT_INTAKE_MAX_BODY_BYTES = 64 * 1024

interface IntakeRateWindow {
  count: number
  resetAt: number
}

const intakeRateWindows = new Map<string, IntakeRateWindow>()

function parsePositiveIntEnv(name: string, fallback: number): number {
  const raw = process.env[name]?.trim()
  if (!raw) return fallback
  const parsed = Number.parseInt(raw, 10)
  return Number.isFinite(parsed) && parsed > 0 ? Math.trunc(parsed) : fallback
}

function intakeRateLimitMax(): number {
  return parsePositiveIntEnv('WORKING_PLANE_INTAKE_RATE_LIMIT_MAX', DEFAULT_INTAKE_RATE_LIMIT_MAX)
}

function intakeRateLimitWindowMs(): number {
  return parsePositiveIntEnv(
    'WORKING_PLANE_INTAKE_RATE_LIMIT_WINDOW_MS',
    DEFAULT_INTAKE_RATE_LIMIT_WINDOW_MS,
  )
}

function intakeMaxBodyBytes(): number {
  return parsePositiveIntEnv('WORKING_PLANE_INTAKE_MAX_BODY_BYTES', DEFAULT_INTAKE_MAX_BODY_BYTES)
}

/** 检查并消耗一次限流配额（固定窗口）。 */
export function checkIntakeRateLimit(
  key: string,
  now: number = Date.now(),
): { allowed: boolean; retryAfterSeconds: number } {
  const windowMs = intakeRateLimitWindowMs()
  const max = intakeRateLimitMax()
  const normalizedKey = key.trim().length > 0 ? key.trim() : 'unknown'
  if (intakeRateWindows.size > 5000) {
    for (const [entryKey, entry] of intakeRateWindows) {
      if (entry.resetAt <= now) intakeRateWindows.delete(entryKey)
    }
  }
  const current = intakeRateWindows.get(normalizedKey)
  if (current === undefined || current.resetAt <= now) {
    intakeRateWindows.set(normalizedKey, { count: 1, resetAt: now + windowMs })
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
export function resetIntakeRateLimitState(): void {
  intakeRateWindows.clear()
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

function baseHeaders(turnstileRequired = false): Record<string, string> {
  const csp = [
    "default-src 'none'",
    "style-src 'unsafe-inline'",
    "form-action 'self'",
    "base-uri 'none'",
    "frame-ancestors 'none'",
    ...(turnstileRequired
      ? [
          'script-src https://challenges.cloudflare.com',
          'frame-src https://challenges.cloudflare.com',
          'connect-src https://challenges.cloudflare.com',
        ]
      : []),
  ].join('; ')
  return {
    'cache-control': 'no-store, max-age=0',
    pragma: 'no-cache',
    'x-robots-tag': 'noindex, nofollow',
    'referrer-policy': 'no-referrer',
    'x-content-type-options': 'nosniff',
    'content-security-policy': csp,
  }
}

function sendJson(
  req: IncomingMessage,
  res: ServerResponse,
  status: number,
  payload: unknown,
  turnstileRequired = false,
  extraHeaders: Record<string, string> = {},
): void {
  const headers = {
    ...baseHeaders(turnstileRequired),
    ...extraHeaders,
    'content-type': 'application/json; charset=utf-8',
  }
  for (const [key, value] of Object.entries(headers)) res.setHeader(key, value)
  res.statusCode = status
  const body = JSON.stringify(payload)
  res.setHeader('content-length', Buffer.byteLength(body))
  if (req.method === 'HEAD') res.end()
  else res.end(body)
}

function sendHtml(
  req: IncomingMessage,
  res: ServerResponse,
  status: number,
  html: string,
  turnstileRequired = false,
  extraHeaders: Record<string, string> = {},
): void {
  const headers = {
    ...baseHeaders(turnstileRequired),
    ...extraHeaders,
    'content-type': 'text/html; charset=utf-8',
  }
  for (const [key, value] of Object.entries(headers)) res.setHeader(key, value)
  res.statusCode = status
  res.setHeader('content-length', Buffer.byteLength(html))
  if (req.method === 'HEAD') res.end()
  else res.end(html)
}

function sendError(
  req: IncomingMessage,
  res: ServerResponse,
  status: number,
  code: string,
  message: string,
  options: { html?: boolean; turnstileRequired?: boolean; extraHeaders?: Record<string, string> } = {},
): void {
  if (options.html === true) {
    sendHtml(
      req,
      res,
      status,
      renderMessagePage('无法提交表单', message),
      options.turnstileRequired === true,
      options.extraHeaders,
    )
    return
  }
  sendJson(
    req,
    res,
    status,
    { ok: false, error: code, message },
    options.turnstileRequired === true,
    options.extraHeaders,
  )
}

function renderMessagePage(title: string, message: string): string {
  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow">
<title>${escapeHtml(title)}</title>
<style>
:root { color-scheme: light dark; }
body { margin: 0; font-family: system-ui, -apple-system, "Segoe UI", sans-serif; background: #f6f7f9; color: #111827; }
main { max-width: 640px; margin: 48px auto; padding: 32px; background: #fff; border: 1px solid #e5e7eb; border-radius: 12px; }
h1 { font-size: 22px; margin: 0 0 12px; }
p { line-height: 1.6; color: #374151; white-space: pre-wrap; }
</style>
</head>
<body><main><h1>${escapeHtml(title)}</h1><p>${escapeHtml(message)}</p></main></body>
</html>`
}

function turnstileSiteKey(): string | null {
  const key = process.env.WORKING_PLANE_TURNSTILE_SITE_KEY?.trim()
  return key && key.length > 0 ? key : null
}

function renderFieldInput(field: IntakeForm['fields'][number]): string {
  const name = `field_${field.key}`
  const required = field.required ? ' required' : ''
  const placeholder = field.placeholder !== null ? ` placeholder="${escapeHtml(field.placeholder)}"` : ''
  const maxLength = field.type !== 'checkbox' ? ` maxlength="${field.maxLength}"` : ''
  if (field.type === 'textarea') {
    return `<label class="field"><span>${escapeHtml(field.label)}${field.required ? ' *' : ''}</span><textarea name="${escapeHtml(name)}" rows="5"${required}${placeholder}${maxLength}></textarea></label>`
  }
  if (field.type === 'select') {
    const options = [
      `<option value="">请选择</option>`,
      ...field.options.map(
        (option) => `<option value="${escapeHtml(option)}">${escapeHtml(option)}</option>`,
      ),
    ].join('')
    return `<label class="field"><span>${escapeHtml(field.label)}${field.required ? ' *' : ''}</span><select name="${escapeHtml(name)}"${required}>${options}</select></label>`
  }
  if (field.type === 'checkbox') {
    return `<label class="field checkbox"><input type="checkbox" name="${escapeHtml(name)}" value="true"${required}><span>${escapeHtml(field.label)}${field.required ? ' *' : ''}</span></label>`
  }
  const inputType =
    field.type === 'email' ? 'email' : field.type === 'number' ? 'text' : 'text'
  const inputMode = field.type === 'number' ? ' inputmode="decimal"' : ''
  return `<label class="field"><span>${escapeHtml(field.label)}${field.required ? ' *' : ''}</span><input type="${inputType}" name="${escapeHtml(name)}"${required}${placeholder}${maxLength}${inputMode}></label>`
}

function renderIntakeFormHtml(form: IntakeForm, siteKey: string | null): string {
  const fieldsHtml = form.fields.map(renderFieldInput).join('\n')
  const description = form.description.length > 0 ? `<p class="desc">${escapeHtml(form.description)}</p>` : ''
  const turnstileScript = form.turnstileRequired
    ? '<script src="https://challenges.cloudflare.com/turnstile/v0/api.js" async defer></script>'
    : ''
  const turnstileWidget = form.turnstileRequired
    ? siteKey !== null
      ? `<div class="cf-turnstile" data-sitekey="${escapeHtml(siteKey)}"></div>`
      : '<p class="hint">Turnstile 尚未配置，暂时无法提交。</p>'
    : ''
  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow">
<title>${escapeHtml(form.title)}</title>
${turnstileScript}
<style>
:root { color-scheme: light dark; }
body { margin: 0; font-family: system-ui, -apple-system, "Segoe UI", sans-serif; background: #f6f7f9; color: #111827; }
main { max-width: 640px; margin: 48px auto; padding: 32px; background: #fff; border: 1px solid #e5e7eb; border-radius: 12px; }
h1 { font-size: 22px; margin: 0 0 8px; }
.desc { color: #4b5563; line-height: 1.6; white-space: pre-wrap; }
form { display: grid; gap: 16px; margin-top: 24px; }
.field { display: grid; gap: 6px; font-size: 14px; }
.field.checkbox { grid-template-columns: auto 1fr; align-items: center; }
label span { font-weight: 600; }
input[type="text"], input[type="email"], textarea, select { width: 100%; box-sizing: border-box; padding: 10px 12px; border: 1px solid #d1d5db; border-radius: 8px; font: inherit; }
textarea { resize: vertical; }
.hp { position: absolute; left: -10000px; width: 1px; height: 1px; overflow: hidden; }
button { padding: 10px 16px; border: 0; border-radius: 8px; background: #111827; color: #fff; font: inherit; font-weight: 600; cursor: pointer; }
.hint { color: #b45309; font-size: 13px; }
</style>
</head>
<body><main>
<h1>${escapeHtml(form.title)}</h1>
${description}
<form method="POST" action="/intake/${encodeURIComponent(form.token)}">
<label class="field"><span>标题 *</span><input type="text" name="title" required maxlength="${INTAKE_MAX_SUBMISSION_TITLE_LENGTH}"></label>
${fieldsHtml}
<label class="field"><span>备注</span><textarea name="notes" rows="4" maxlength="${INTAKE_MAX_NOTES_LENGTH}"></textarea></label>
<div class="hp" aria-hidden="true"><label>Website<input type="text" name="website" tabindex="-1" autocomplete="off"></label></div>
${turnstileWidget}
<button type="submit">提交</button>
</form>
</main></body>
</html>`
}

function wantsJson(req: IncomingMessage, url: URL): boolean {
  const format = url.searchParams.get('format')?.trim().toLowerCase()
  if (format === 'json') return true
  if (format !== undefined && format.length > 0) return false
  const accept = req.headers.accept
  const raw = Array.isArray(accept) ? accept.join(',') : (accept ?? '')
  return raw.includes('application/json') && !raw.includes('text/html')
}

function isFormPost(req: IncomingMessage): boolean {
  const contentType = req.headers['content-type']
  const raw = Array.isArray(contentType) ? contentType.join(',') : (contentType ?? '')
  return raw.toLowerCase().includes('application/x-www-form-urlencoded')
}

class BodyTooLargeError extends Error {}

async function readBodyLimited(req: IncomingMessage, maxBytes: number): Promise<string> {
  const chunks: Buffer[] = []
  let size = 0
  for await (const chunk of req) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as Uint8Array)
    size += buffer.length
    if (size > maxBytes) throw new BodyTooLargeError('提交内容过大')
    chunks.push(buffer)
  }
  return Buffer.concat(chunks).toString('utf8')
}

function parseUrlEncodedSubmission(text: string): Record<string, unknown> {
  const params = new URLSearchParams(text)
  const fields: Record<string, string> = {}
  let title = ''
  let notes = ''
  let website = ''
  let turnstileToken = ''
  for (const [key, value] of params) {
    if (key === 'title') title = value
    else if (key === 'notes') notes = value
    else if (key === 'website') website = value
    else if (key === 'cf-turnstile-response') turnstileToken = value
    else if (key.startsWith('field_')) fields[key.slice('field_'.length)] = value
  }
  return { title, notes, fields, website, turnstileToken }
}

function parseJsonSubmission(text: string): Record<string, unknown> {
  if (text.trim().length === 0) return {}
  const parsed = JSON.parse(text) as unknown
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    throw new Error('提交格式不合法')
  }
  return parsed as Record<string, unknown>
}

async function verifyTurnstileToken(
  token: string,
  remoteIp: string,
): Promise<'ok' | 'missing_config' | 'failed'> {
  const secret = process.env.WORKING_PLANE_TURNSTILE_SECRET_KEY?.trim()
  if (!secret) return 'missing_config'
  const normalized = token.trim()
  if (normalized.length === 0 || normalized.length > 2048) return 'failed'
  try {
    const body = new URLSearchParams({ secret, response: normalized })
    if (remoteIp.length > 0) body.set('remoteip', remoteIp)
    const response = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body,
    })
    const data = (await response.json()) as { success?: unknown }
    return data.success === true ? 'ok' : 'failed'
  } catch {
    return 'failed'
  }
}

async function findActiveIntakeTarget(
  rawToken: string,
): Promise<{ form: IntakeForm; record: WorkspaceRecord } | null> {
  let token: string
  try {
    token = decodeURIComponent(rawToken).trim()
  } catch {
    return null
  }
  if (!isValidIntakeTokenShape(token)) return null
  const records = await listAllWorkspaces()
  for (const record of records) {
    if (record.archivedAt !== null) continue
    const form = await runWithWorkspace(runtimeOf(record), () => getIntakeFormByToken(token))
    if (form === null) continue
    if (!form.enabled) return null
    return { form, record }
  }
  return null
}

/** 公开 GET 响应数据（JSON）。 */
function publicFormPayload(form: IntakeForm): Record<string, unknown> {
  const publicData = buildPublicIntakeFormData(form)
  const siteKey = turnstileSiteKey()
  return {
    ...publicData,
    turnstile: {
      required: publicData.turnstileRequired,
      siteKey,
    },
  }
}

/** 提交成功后创建任务并写审计 / 通知（必须在目标工作区上下文中调用）。 */
async function createTaskFromSubmission(
  form: IntakeForm,
  title: string,
  notes: string,
): Promise<{ taskId: string; triageState: string } | null> {
  let matchedRuleIds: string[] = []
  const task = await createTask(
    { title, notes, projectId: form.projectId, origin: 'form' },
    null,
    {
      origin: 'form',
      onRuleMatch: (ids) => {
        matchedRuleIds = ids
      },
    },
  )
  const { workspaceId } = await workspaceInfo()
  await recordIntakeFormSubmission(form.id)
  await appendAuditEvent({
    actor: { id: null, name: 'public-intake', kind: 'system' },
    action: 'intake_form.submitted',
    targetType: 'intake_form',
    targetId: form.id,
    workspaceId,
    detail: `taskId=${task.id}; projectId=${form.projectId}; origin=form; triageState=${task.triageState}; matchedRules=${matchedRuleIds.join(',')}`,
  })
  if (matchedRuleIds.length > 0) {
    await appendAuditEvent({
      actor: { id: null, name: 'public-intake', kind: 'system' },
      action: 'triage.rules_applied',
      targetType: 'task',
      targetId: task.id,
      workspaceId,
      detail: `rules=${matchedRuleIds.join(',')}`,
    })
  }
  const dedupeKey = `intake_form_submitted:${task.id}`
  if (task.assigneeId !== null) {
    await notifyTaskEventSafe({
      task,
      kind: 'intake_form_submitted',
      priority: 'normal',
      title: `新表单提交：${task.title}`,
      summary: `来自表单「${form.title}」${task.triageState === 'pending' ? '，已进入 Triage 待分诊' : ''}`,
      actorKind: 'system',
      actorName: 'Intake Form',
      recipientUserIds: [task.assigneeId],
      dedupeKey,
    })
  }
  await notifyWorkspaceManagersSafe({
    kind: 'intake_form_submitted',
    priority: 'normal',
    title: `新表单提交：${task.title}`,
    summary: `来自表单「${form.title}」${task.triageState === 'pending' ? '，已进入 Triage 待分诊' : ''}`,
    actorKind: 'system',
    actorName: 'Intake Form',
    taskId: task.id,
    projectId: task.projectId,
    dedupeKey,
  })
  return { taskId: task.id, triageState: task.triageState }
}

/** HTTP 入口：`GET /intake/:token` 与 `POST /intake/:token`（由 server/index.ts 正向路由）。 */
export async function handleIntakeRequest(
  req: IncomingMessage,
  res: ServerResponse,
  url: URL,
  rawToken: string,
): Promise<void> {
  if (req.method !== 'GET' && req.method !== 'HEAD' && req.method !== 'POST') {
    res.setHeader('allow', 'GET, HEAD, POST')
    sendError(req, res, 405, 'method_not_allowed', '不支持的方法')
    return
  }
  let token: string
  try {
    token = decodeURIComponent(rawToken).trim()
  } catch {
    sendError(req, res, 404, 'not_found', '表单不存在')
    return
  }
  const rate = checkIntakeRateLimit(`intake:${token}:${clientKeyOf(req)}`)
  if (!rate.allowed) {
    sendError(req, res, 429, 'rate_limited', '请求过于频繁，请稍后重试', {
      html: req.method === 'POST' && isFormPost(req),
      extraHeaders: { 'retry-after': String(rate.retryAfterSeconds) },
    })
    return
  }
  const target = await findActiveIntakeTarget(token)
  if (target === null) {
    sendError(req, res, 404, 'not_found', '表单不存在', {
      html: req.method === 'POST' && isFormPost(req),
    })
    return
  }
  const { form, record } = target

  if (req.method === 'GET' || req.method === 'HEAD') {
    if (wantsJson(req, url)) {
      sendJson(req, res, 200, publicFormPayload(form), form.turnstileRequired)
    } else {
      sendHtml(req, res, 200, renderIntakeFormHtml(form, turnstileSiteKey()), form.turnstileRequired)
    }
    return
  }

  // POST submission
  const formPost = isFormPost(req)
  const htmlErrors = formPost
  let text: string
  try {
    text = await readBodyLimited(req, intakeMaxBodyBytes())
  } catch (cause) {
    if (cause instanceof BodyTooLargeError) {
      sendError(req, res, 413, 'payload_too_large', '提交内容过大', {
        html: htmlErrors,
        turnstileRequired: form.turnstileRequired,
      })
      return
    }
    sendError(req, res, 400, 'invalid_submission', '提交格式不合法', {
      html: htmlErrors,
      turnstileRequired: form.turnstileRequired,
    })
    return
  }
  let input: Record<string, unknown>
  try {
    input = formPost ? parseUrlEncodedSubmission(text) : parseJsonSubmission(text)
  } catch {
    sendError(req, res, 400, 'invalid_submission', '提交格式不合法', {
      html: htmlErrors,
      turnstileRequired: form.turnstileRequired,
    })
    return
  }
  const validation = validateIntakeSubmission(form, input)
  if (!validation.ok) {
    sendError(
      req,
      res,
      400,
      validation.error,
      validation.message,
      { html: htmlErrors, turnstileRequired: form.turnstileRequired },
    )
    return
  }
  if (form.turnstileRequired) {
    const turnstileToken =
      typeof input.turnstileToken === 'string'
        ? input.turnstileToken
        : typeof input['cf-turnstile-response'] === 'string'
          ? (input['cf-turnstile-response'] as string)
          : ''
    const remoteIp = clientKeyOf(req)
    const verified = await verifyTurnstileToken(turnstileToken, remoteIp)
    if (verified === 'missing_config') {
      sendError(req, res, 503, 'turnstile_unavailable', 'Turnstile 尚未配置', {
        html: htmlErrors,
        turnstileRequired: form.turnstileRequired,
      })
      return
    }
    if (verified === 'failed') {
      sendError(req, res, 400, 'turnstile_failed', '人机验证失败，请重试', {
        html: htmlErrors,
        turnstileRequired: form.turnstileRequired,
      })
      return
    }
  }

  const result = await runWithWorkspace(runtimeOf(record), async () => {
    // 重新读取确认 token 没有在提交过程中被轮换 / 禁用 / 删除。
    const current = await getIntakeFormByToken(token)
    if (current === null || !current.enabled) return null
    return createTaskFromSubmission(current, validation.value.title, validation.value.notes)
  })
  if (result === null) {
    sendError(req, res, 404, 'not_found', '表单不存在', {
      html: htmlErrors,
      turnstileRequired: form.turnstileRequired,
    })
    return
  }
  if (htmlErrors) {
    sendHtml(
      req,
      res,
      200,
      renderMessagePage('提交成功', '你的提交已收到，我们会尽快处理。'),
      form.turnstileRequired,
    )
    return
  }
  sendJson(
    req,
    res,
    200,
    { ok: true, message: '提交成功' },
    form.turnstileRequired,
  )
}
