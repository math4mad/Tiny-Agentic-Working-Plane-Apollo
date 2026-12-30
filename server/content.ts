/**
 * 站内固定内容 `/content`：把 Working Plane 的实体渲染为稳定 Markdown（供浏览器 / Markdown 拷贝工具 / 外部 Agent 读取）。
 *
 * - `GET /content`：当前工作区可见内容索引（动态链接由当前请求地址 origin 拼接）；
 * - `GET /content/<kind>/<id>`：单个实体 Markdown（task / proposal / research / document / stage / reference）；
 * - 正文中的 `workingplane://` 链接改写为基于当前 origin 的 `<origin>/content/...` 固定站内链接；
 * - 权限：Human 工作区成员（Cookie）或 Agent Token（按内容类型校验 Scope / 项目范围 / private 可见性）。
 */
import type { IncomingMessage, ServerResponse } from 'node:http'
import { readFile } from 'node:fs/promises'
import {
  CONTENT_KINDS,
  CONTENT_KIND_LABELS,
  contentAbsoluteUrl,
  isContentKind,
  originFromHeaders,
  rewriteWorkingPlaneLinks,
  type ContentKind,
} from '../src/domain/content'
import { canViewDocument, type Document, type DocumentAccessContext } from '../src/domain/document'
import type { Proposal } from '../src/domain/proposal'
import type { Task } from '../src/domain/task'
import {
  documentEntityUri,
  proposalEntityUri,
  researchEntityUri,
  scopedActivityUri,
  scopedTaskUri,
  stageEntityUri,
} from '../src/domain/workingPlaneUri'
import type { PublicAgent } from './agents'
import type { PublicUser } from './auth'
import { resolveContextParts } from './context'
import { getAttachmentFile, listAttachments } from './attachments'
import { listActivity, readMemoBody, readReviewBody } from './activity'
import { getDocument, listDocuments } from './documents'
import { getProposal, listProposals } from './proposals'
import { getReference, listReferences, readReferenceSnapshot } from './references'
import { getResearch, listResearch, readResearchBody } from './research'
import { listStage, readStage } from './repo'
import { readTasks } from './storage'
import { agentCanAccessProject, canViewTask } from './taskAccess'
import { getTask } from './tasks'
import { workspaceInfo } from './storage'
import { getWorkspaceOrg } from './workspaceOrg'
import { withRequestWorkspace } from './workspaces'

export class ContentNotFoundError extends Error {
  constructor(message = '内容不存在或已被删除') {
    super(message)
    this.name = 'ContentNotFoundError'
  }
}

export class ContentForbiddenError extends Error {
  constructor(message = '无权访问该内容') {
    super(message)
    this.name = 'ContentForbiddenError'
  }
}

/** 内容访问主体（与 GraphQLContext 中最小的可见性上下文一致）。 */
export interface ContentAccessContext {
  user: PublicUser | null
  agent: PublicAgent | null
  workspaceId: string
}

/** 从当前 HTTP 请求动态解析服务器地址（例如 http://127.0.0.1:4000 / http://127.0.0.1:8000）。 */
export function requestOrigin(req: IncomingMessage): string {
  const headers = req.headers
  return originFromHeaders({
    host: headers.host,
    forwardedHost: headers['x-forwarded-host'],
    forwardedProto: headers['x-forwarded-proto'],
    encrypted: Boolean((req.socket as { encrypted?: boolean }).encrypted),
    fallbackPort: Number(process.env.PORT ?? 4000),
  })
}

function agentHasScope(agent: PublicAgent | null, scope: string): boolean {
  if (agent === null) return true
  if (agent.readOnly === true && scope.endsWith('_WRITE')) return false
  return agent.scopes.includes(scope as never)
}

function agentScopeForKind(kind: ContentKind): 'TASKS_READ' | 'WORKSPACE_READ' {
  return kind === 'task' ? 'TASKS_READ' : 'WORKSPACE_READ'
}

function documentAccess(context: ContentAccessContext): DocumentAccessContext {
  return {
    userId: context.user?.id ?? null,
    isWorkspaceMember: context.user !== null || context.agent !== null,
  }
}

function canViewProposal(proposal: Proposal, context: ContentAccessContext): boolean {
  return agentCanAccessProject(context.agent, proposal.projectId)
}

function canViewReference(projectId: string, context: ContentAccessContext): boolean {
  return agentCanAccessProject(context.agent, projectId)
}

function canViewResearchAttachment(projectId: string, context: ContentAccessContext): boolean {
  return agentCanAccessProject(context.agent, projectId)
}

function clipSection(text: string): string {
  return text.trim().length > 0 ? text.trim() : '（空）'
}

function taskMetaLines(task: Task): string[] {
  const lines = [
    `状态：${task.status}`,
    `优先级：${task.priority}`,
    `归属桶：${task.bucket}`,
  ]
  if (task.dueDate !== null) lines.push(`到期日：${task.dueDate}`)
  if (task.tags.length > 0) lines.push(`标签：${task.tags.join('、')}`)
  if (task.visibility === 'private') lines.push('可见性：private')
  return lines
}

/** 渲染任务卡上下文 Markdown（含备注、协作记录、动态内容链接）。 */
async function renderTaskMarkdown(
  task: Task,
  origin: string,
  workspaceId: string,
): Promise<{ markdown: string; title: string; uri: string }> {
  const org = await getWorkspaceOrg()
  const project = task.projectId !== null ? org.projects.find((item) => item.id === task.projectId) ?? null : null
  const taskUriCanonical = scopedTaskUri(workspaceId, task.id, project)
  const lines: string[] = []
  lines.push(`# ${task.title}`, '')
  lines.push(`> 站内内容链接：${contentAbsoluteUrl(origin, 'task', task.id)}`)
  lines.push(`> 工作区 URI：${taskUriCanonical}`)
  for (const line of taskMetaLines(task)) lines.push(`> ${line}`)
  if (task.projectId !== null) lines.push(`> 所属项目：${task.projectId}`)
  lines.push('', '## 任务备注', '', rewriteWorkingPlaneLinks(clipSection(task.notes), origin))

  const activity = await listActivity(task.id)
  if (activity.memos.length > 0) {
    lines.push('', '## 备忘录（Memo）')
    for (const memo of activity.memos) {
      lines.push('', `### ${memo.title}`, '')
      lines.push(
        `> 作者：${memo.actor.name}（${memo.actor.kind}） · 时间：${memo.createdAt} · URI：${scopedActivityUri(workspaceId, task.id, 'memo', memo.id, project)}`,
      )
      let body = ''
      try {
        body = await readMemoBody(memo.id)
      } catch {
        body = memo.summary
      }
      lines.push('', rewriteWorkingPlaneLinks(clipSection(body), origin))
    }
  }
  if (activity.reviews.length > 0) {
    lines.push('', '## 评论与评审（Review）')
    for (const review of activity.reviews) {
      lines.push('', `### ${review.actor.name} 的 ${review.rating} 分评论`, '')
      let body = ''
      try {
        body = await readReviewBody(review.id)
      } catch {
        body = review.summary
      }
      lines.push(rewriteWorkingPlaneLinks(clipSection(body), origin))
    }
  }
  if (activity.submissions.length > 0) {
    lines.push('', '## 提交记录（Submission）')
    for (const submission of activity.submissions) {
      lines.push(
        `- ${submission.actor.name} · ${submission.createdAt} · hash：${submission.hash || '—'} · machine：${submission.machine || '—'} · ${submission.note}`,
      )
    }
  }
  if (activity.acceptances.length > 0) {
    lines.push('', '## 审查 / 验收（Acceptance）')
    for (const acceptance of activity.acceptances) {
      lines.push(
        `- ${acceptance.reviewer.name} · ${acceptance.createdAt} · 结论：${acceptance.conclusion} · commit：${acceptance.commit ?? '—'}${acceptance.comment ? ` · 意见：${acceptance.comment}` : ''}`,
      )
    }
  }
  return { markdown: `${lines.join('\n')}\n`, title: task.title, uri: taskUriCanonical }
}

async function renderProposalMarkdown(
  proposal: Proposal,
  origin: string,
  workspaceId: string,
  context: ContentAccessContext,
): Promise<{ markdown: string; title: string; uri: string }> {
  const tasks = (await readTasks())
    .filter((task) => task.proposalId === proposal.id && canViewTask(task, context))
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
  const lines = [
    `# ${proposal.title}`,
    '',
    `> 站内内容链接：${contentAbsoluteUrl(origin, 'proposal', proposal.id)}`,
    `> 工作区 URI：${proposalEntityUri(workspaceId, proposal.id)}`,
    `> 状态：${proposal.status}`,
    `> 所属项目：${proposal.projectId}`,
    '',
    '## 目标',
    '',
    rewriteWorkingPlaneLinks(clipSection(proposal.goal), origin),
    '',
    `## 关联任务（${tasks.length}）`,
    '',
  ]
  if (tasks.length === 0) {
    lines.push('（暂无可见任务）')
  } else {
    for (const task of tasks) {
      lines.push(
        `- [${task.title}](${contentAbsoluteUrl(origin, 'task', task.id)}) · ${task.status} · ${task.priority}`,
      )
    }
  }
  return { markdown: `${lines.join('\n')}\n`, title: proposal.title, uri: proposalEntityUri(workspaceId, proposal.id) }
}

async function renderDocumentMarkdown(
  doc: Document,
  origin: string,
  workspaceId: string,
): Promise<{ markdown: string; title: string; uri: string }> {
  const lines = [
    `# ${doc.title}`,
    '',
    `> 站内内容链接：${contentAbsoluteUrl(origin, 'document', doc.id)}`,
    `> 工作区 URI：${documentEntityUri(workspaceId, doc.id)}`,
    `> 范围：${doc.scope}${doc.projectId ? ` · 项目：${doc.projectId}` : ''} · 版本：v${doc.version}`,
  ]
  if (doc.tags.length > 0) lines.push(`> 标签：${doc.tags.join('、')}`)
  if (doc.visibility === 'private') lines.push('> 可见性：private')
  lines.push('', '---', '', rewriteWorkingPlaneLinks(clipSection(doc.body), origin))
  return { markdown: `${lines.join('\n')}\n`, title: doc.title, uri: documentEntityUri(workspaceId, doc.id) }
}

async function renderResearchMarkdown(
  id: string,
  origin: string,
  workspaceId: string,
  context: ContentAccessContext,
): Promise<{ markdown: string; title: string; uri: string }> {
  const report = await getResearch(id)
  if (report !== null) {
    const body = await readResearchBody(report.id).catch(() => report.summary)
    const lines = [
      `# ${report.title}`,
      '',
      `> 站内内容链接：${contentAbsoluteUrl(origin, 'research', report.id)}`,
      `> 工作区 URI：${researchEntityUri(workspaceId, report.id)}`,
      '',
      '---',
      '',
      rewriteWorkingPlaneLinks(clipSection(body), origin),
    ]
    return {
      markdown: `${lines.join('\n')}\n`,
      title: report.title,
      uri: researchEntityUri(workspaceId, report.id),
    }
  }
  const attachments = await listAttachments(null, 'research')
  const attachment = attachments.find((item) => item.id === id)
  if (attachment === undefined) throw new ContentNotFoundError('Research 报告不存在或已被删除')
  if (!canViewResearchAttachment(attachment.projectId, context)) {
    throw new ContentForbiddenError()
  }
  const file = await getAttachmentFile(id)
  if (file === null) throw new ContentNotFoundError('Research 报告不存在或已被删除')
  let body = ''
  try {
    body = await readFile(file.path, 'utf8')
  } catch {
    throw new ContentNotFoundError('Research 报告正文无法读取')
  }
  const title = attachment.title || attachment.filename
  const lines = [
    `# ${title}`,
    '',
    `> 站内内容链接：${contentAbsoluteUrl(origin, 'research', attachment.id)}`,
    `> 工作区 URI：${researchEntityUri(workspaceId, attachment.id)}`,
    `> 所属项目：${attachment.projectId}`,
    '',
    '---',
    '',
    rewriteWorkingPlaneLinks(clipSection(body), origin),
  ]
  return {
    markdown: `${lines.join('\n')}\n`,
    title,
    uri: researchEntityUri(workspaceId, attachment.id),
  }
}

async function renderStageMarkdown(
  name: string,
  origin: string,
  workspaceId: string,
): Promise<{ markdown: string; title: string; uri: string }> {
  let body: string
  try {
    body = await readStage(name)
  } catch {
    throw new ContentNotFoundError('阶段总结文档不存在或已被删除')
  }
  const heading = /^#\s+(.+)$/m.exec(body)
  const title = heading?.[1]?.trim() || name.replace(/\.md$/i, '')
  const lines = [
    `# ${title}`,
    '',
    `> 站内内容链接：${contentAbsoluteUrl(origin, 'stage', name)}`,
    `> 工作区 URI：${stageEntityUri(workspaceId, name)}`,
    '',
    '---',
    '',
    rewriteWorkingPlaneLinks(clipSection(body), origin),
  ]
  return { markdown: `${lines.join('\n')}\n`, title, uri: stageEntityUri(workspaceId, name) }
}

async function renderReferenceMarkdown(
  id: string,
  origin: string,
  context: ContentAccessContext,
): Promise<{ markdown: string; title: string; uri: string }> {
  const entry = await getReference(id)
  if (entry === null) throw new ContentNotFoundError('参考资料不存在或已被删除')
  if (!canViewReference(entry.projectId, context)) throw new ContentForbiddenError()
  const snapshot = await readReferenceSnapshot(id)
  const title = entry.snapshot?.title || entry.content
  const lines = [
    `# ${title}`,
    '',
    `> 站内固定内容链接：${contentAbsoluteUrl(origin, 'reference', entry.id)}`,
    `> 原始链接：${entry.url}`,
    `> 分类：${entry.category} · 状态：${entry.status}${entry.tags.length > 0 ? ` · 标签：${entry.tags.join('、')}` : ''}`,
    `> 简介：${entry.content}`,
  ]
  if (entry.snapshot !== null) {
    lines.push(
      `> 网页上下文快照：${entry.snapshot.status === 'ready' ? '已抓取' : '抓取失败'} · ${entry.snapshot.fetchedAt}${entry.snapshot.finalUrl && entry.snapshot.finalUrl !== entry.url ? ` · 最终地址：${entry.snapshot.finalUrl}` : ''}`,
    )
  }
  if (entry.note.trim().length > 0) {
    lines.push('', '## 备注 / 用途', '', rewriteWorkingPlaneLinks(entry.note.trim(), origin))
  }
  lines.push('', '## 网页上下文（固定站内内容）', '')
  if (snapshot !== null && snapshot.trim().length > 0) {
    lines.push(rewriteWorkingPlaneLinks(snapshot.trim(), origin))
  } else if (entry.snapshot?.status === 'failed') {
    lines.push(`> 抓取失败：${entry.snapshot.error ?? '未知错误'}`)
  } else {
    lines.push('> 尚未抓取网页上下文；可在 References 页签点击「抓取上下文」生成固定站内 Markdown。')
  }
  return { markdown: `${lines.join('\n')}\n`, title, uri: `workingplane://workspace/${encodeURIComponent(context.workspaceId)}/reference/${encodeURIComponent(entry.id)}` }
}

/** 渲染单个实体的固定站内 Markdown 内容。 */
export async function buildContentMarkdown(
  kind: ContentKind,
  id: string,
  origin: string,
  context: ContentAccessContext,
): Promise<{ markdown: string; title: string; uri: string }> {
  const normalizedOrigin = origin
  switch (kind) {
    case 'task': {
      const task = await getTask(id)
      if (task === null) throw new ContentNotFoundError('任务不存在或已被删除')
      if (!canViewTask(task, context)) throw new ContentForbiddenError()
      return renderTaskMarkdown(task, normalizedOrigin, context.workspaceId)
    }
    case 'proposal': {
      const proposal = await getProposal(id)
      if (proposal === null) throw new ContentNotFoundError('提案不存在或已被删除')
      if (!canViewProposal(proposal, context)) throw new ContentForbiddenError()
      return renderProposalMarkdown(proposal, normalizedOrigin, context.workspaceId, context)
    }
    case 'document': {
      const doc = await getDocument(id)
      if (doc === null) throw new ContentNotFoundError('文档不存在或已被删除')
      if (!canViewDocument(doc, documentAccess(context))) throw new ContentForbiddenError()
      if (doc.projectId !== null && !agentCanAccessProject(context.agent, doc.projectId)) {
        throw new ContentForbiddenError()
      }
      return renderDocumentMarkdown(doc, normalizedOrigin, context.workspaceId)
    }
    case 'research':
      return renderResearchMarkdown(id, normalizedOrigin, context.workspaceId, context)
    case 'stage':
      return renderStageMarkdown(id, normalizedOrigin, context.workspaceId)
    case 'reference':
      return renderReferenceMarkdown(id, normalizedOrigin, context)
  }
}

/** 渲染 `/content` 索引（按可见性 / 项目范围过滤后的全部站内内容链接）。 */
export async function buildContentIndexMarkdown(
  origin: string,
  context: ContentAccessContext,
  onlyKind?: ContentKind | null,
): Promise<string> {
  const [{ name, workspaceId }] = await Promise.all([workspaceInfo()])
  const lines: string[] = [
    '# Working Plane 内容索引',
    '',
    `> 工作区：${name}（${workspaceId}）`,
    `> 服务器地址：${origin}`,
    '> 动态链接会随当前访问地址自动变化；单个实体内容在 `/content/<kind>/<id>` 固定保存并返回 Markdown。',
    '',
  ]
  const include = (kind: ContentKind): boolean => onlyKind === undefined || onlyKind === null || onlyKind === kind

  if (include('task')) {
    const tasks = (await readTasks())
      .filter((task) => canViewTask(task, context))
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
    lines.push(`## 任务卡（${tasks.length}）`, '')
    if (tasks.length === 0) lines.push('（暂无）')
    for (const task of tasks) {
      lines.push(
        `- [${task.title}](${contentAbsoluteUrl(origin, 'task', task.id)}) · ${task.status} · ${task.priority}${task.tags.length > 0 ? ` · #${task.tags.join(' #')}` : ''}`,
      )
    }
    lines.push('')
  }

  if (include('proposal')) {
    const proposals = (await listProposals()).filter((proposal) => canViewProposal(proposal, context))
    lines.push(`## 提案（${proposals.length}）`, '')
    if (proposals.length === 0) lines.push('（暂无）')
    for (const proposal of proposals) {
      lines.push(
        `- [${proposal.title}](${contentAbsoluteUrl(origin, 'proposal', proposal.id)}) · ${proposal.status} · ${proposal.goal.replace(/\s+/g, ' ').slice(0, 80)}`,
      )
    }
    lines.push('')
  }

  if (include('document')) {
    const access = documentAccess(context)
    const docs = (await listDocuments())
      .filter((doc) => canViewDocument(doc, access))
      .filter((doc) => doc.projectId === null || agentCanAccessProject(context.agent, doc.projectId))
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
    lines.push(`## 文档（${docs.length}）`, '')
    if (docs.length === 0) lines.push('（暂无）')
    for (const doc of docs) {
      lines.push(
        `- [${doc.title}](${contentAbsoluteUrl(origin, 'document', doc.id)}) · ${doc.scope} · v${doc.version}`,
      )
    }
    lines.push('')
  }

  if (include('research')) {
    const reports = await listResearch()
    const attachments = (await listAttachments(null, 'research')).filter((item) =>
      canViewResearchAttachment(item.projectId, context),
    )
    const total = reports.length + attachments.length
    lines.push(`## Research 报告（${total}）`, '')
    if (total === 0) lines.push('（暂无）')
    for (const report of reports) {
      lines.push(`- [${report.title}](${contentAbsoluteUrl(origin, 'research', report.id)})`)
    }
    for (const attachment of attachments) {
      lines.push(
        `- [${attachment.title || attachment.filename}](${contentAbsoluteUrl(origin, 'research', attachment.id)}) · 项目：${attachment.projectId}`,
      )
    }
    lines.push('')
  }

  if (include('stage')) {
    const stages = await listStage()
    lines.push(`## 阶段总结（${stages.length}）`, '')
    if (stages.length === 0) lines.push('（暂无）')
    for (const stage of stages) {
      lines.push(`- [${stage.title}](${contentAbsoluteUrl(origin, 'stage', stage.name)})`)
    }
    lines.push('')
  }

  if (include('reference')) {
    const references = (await listReferences()).filter((entry) =>
      canViewReference(entry.projectId, context),
    )
    lines.push(`## 参考资料（${references.length}）`, '')
    if (references.length === 0) lines.push('（暂无）')
    for (const entry of references) {
      const snapshotNote =
        entry.snapshot?.status === 'ready'
          ? ' · 已抓取上下文'
          : entry.snapshot?.status === 'failed'
            ? ' · 抓取失败'
            : ''
      lines.push(
        `- [${entry.content}](${contentAbsoluteUrl(origin, 'reference', entry.id)}) · ${entry.category}${snapshotNote}`,
      )
    }
    lines.push('')
  }

  return `${lines.join('\n').replace(/\n{3,}/g, '\n\n').trimEnd()}\n`
}

function sendJson(res: ServerResponse, status: number, payload: unknown): void {
  res.statusCode = status
  res.setHeader('content-type', 'application/json; charset=utf-8')
  res.end(JSON.stringify(payload))
}

async function authorizeContentRead(
  req: IncomingMessage,
  res: ServerResponse,
  requiredScope: 'TASKS_READ' | 'WORKSPACE_READ' | 'ANY' | null,
): Promise<boolean> {
  const parts = await resolveContextParts(req)
  if (parts.user === null && parts.agent === null) {
    sendJson(res, 401, {
      errors: [{ message: '请先登录或提供有效的 Agent Token', extensions: { code: 'UNAUTHENTICATED' } }],
    })
    return false
  }
  if (parts.agent !== null) {
    if (requiredScope === 'ANY') {
      const ok =
        agentHasScope(parts.agent, 'TASKS_READ') || agentHasScope(parts.agent, 'WORKSPACE_READ')
      if (!ok) {
        sendJson(res, 403, {
          errors: [
            {
              message: 'Agent Token 缺少权限：TASKS_READ / WORKSPACE_READ',
              extensions: { code: 'FORBIDDEN', requiredScope: 'TASKS_READ' },
            },
          ],
        })
        return false
      }
    } else if (requiredScope !== null && !agentHasScope(parts.agent, requiredScope)) {
      sendJson(res, 403, {
        errors: [
          {
            message: `Agent Token 缺少权限：${requiredScope}`,
            extensions: { code: 'FORBIDDEN', requiredScope },
          },
        ],
      })
      return false
    }
  }
  return true
}

/** 处理 `GET /content` 与 `GET /content/<kind>/<id>`（支持 HEAD）。 */
export async function handleContentRequest(
  req: IncomingMessage,
  res: ServerResponse,
  url: URL,
): Promise<void> {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.setHeader('allow', 'GET, HEAD')
    sendJson(res, 405, { errors: [{ message: 'Method not allowed' }] })
    return
  }
  await withRequestWorkspace(req, async () => {
    let segments: string[] = []
    try {
      segments = url.pathname
        .split('/')
        .filter((segment) => segment.length > 0)
        .map((segment) => decodeURIComponent(segment))
    } catch {
      sendJson(res, 400, { errors: [{ message: 'Invalid content path' }] })
      return
    }
    const [, kindSegment, idSegment, ...rest] = segments
    const isIndex = segments.length === 1
    const isKindIndex = segments.length === 2 && kindSegment !== undefined && isContentKind(kindSegment)
    const isEntity =
      segments.length === 3 &&
      kindSegment !== undefined &&
      idSegment !== undefined &&
      idSegment.length > 0 &&
      rest.length === 0 &&
      isContentKind(kindSegment)

    if (!isIndex && !isKindIndex && !isEntity) {
      sendJson(res, 404, { errors: [{ message: '内容路径不存在' }] })
      return
    }
    const onlyKind = isKindIndex ? (kindSegment as ContentKind) : null
    const requiredScope = isEntity
      ? agentScopeForKind(kindSegment as ContentKind)
      : 'ANY'
    if (!(await authorizeContentRead(req, res, requiredScope))) return

    const parts = await resolveContextParts(req)
    const context: ContentAccessContext = {
      user: parts.user,
      agent: parts.agent,
      workspaceId: parts.workspaceId,
    }
    const origin = requestOrigin(req)
    try {
      const result =
        isEntity && kindSegment !== undefined && idSegment !== undefined
          ? await buildContentMarkdown(kindSegment as ContentKind, idSegment, origin, context)
          : {
              markdown: await buildContentIndexMarkdown(origin, context, onlyKind),
              title: 'Working Plane 内容索引',
              uri: `workingplane://workspace/${encodeURIComponent(context.workspaceId)}`,
            }
      const payload = Buffer.from(result.markdown, 'utf8')
      res.statusCode = 200
      res.setHeader('content-type', 'text/markdown; charset=utf-8')
      res.setHeader('content-length', payload.byteLength)
      res.setHeader('cache-control', 'private, no-cache')
      res.setHeader('x-content-type-options', 'nosniff')
      res.setHeader('x-working-plane-uri', result.uri)
      res.setHeader(
        'content-disposition',
        `inline; filename="${result.title.replace(/[^\x20-\x7e]/g, '_').replace(/["\\]/g, '_') || 'content'}.md"`,
      )
      if (req.method === 'HEAD') {
        res.end()
        return
      }
      res.end(payload)
    } catch (cause) {
      if (cause instanceof ContentNotFoundError) {
        sendJson(res, 404, { errors: [{ message: cause.message, extensions: { code: 'NOT_FOUND' } }] })
        return
      }
      if (cause instanceof ContentForbiddenError) {
        sendJson(res, 403, { errors: [{ message: cause.message, extensions: { code: 'FORBIDDEN' } }] })
        return
      }
      sendJson(res, 500, {
        errors: [
          {
            message: cause instanceof Error ? cause.message : '读取站内内容失败',
            extensions: { code: 'INTERNAL_SERVER_ERROR' },
          },
        ],
      })
    }
  })
}

/** 导出类型供测试使用。 */
export type { ContentKind }
export { CONTENT_KINDS, CONTENT_KIND_LABELS, isContentKind }
