/**
 * 只读分享链接存储（Plane 吸纳 P0-3a）：`<workspace dataDir>/share-links.json`
 * `{ links: ShareLink[] }`。
 *
 * - 管理操作（创建 / 撤销 / 轮换 token）由 resolver 校验 Human 工作区 owner/admin；
 * - 公开访问通过 token 查找并校验未撤销 / 未过期，由 server/share.ts 渲染脱敏只读页面；
 * - token 为 24 字节高熵随机值（base64url 32 字符），轮换后旧 token 立即失效。
 */
import { randomBytes, randomUUID } from 'node:crypto'
import { join } from 'node:path'
import {
  isShareLinkActive,
  normalizeShareExpiresAt,
  normalizeShareLink,
  normalizeShareLinkResourceKind,
  normalizeShareResourceId,
  type ShareLink,
  type ShareLinkDraft,
} from '../src/domain/shareLink'
import { getSavedView } from './savedViews'
import { enqueue, getDataDir, readJsonOrNull, workspaceInfo, writeTextAtomic } from './storage'
import { getWorkspaceOrg } from './workspaceOrg'

const SHARE_LINKS_FILE = 'share-links.json'

interface ShareLinksIndex {
  links: ShareLink[]
}

function indexPath(): string {
  return join(getDataDir(), SHARE_LINKS_FILE)
}

async function readIndex(): Promise<ShareLinksIndex> {
  const parsed = (await readJsonOrNull(indexPath())) as Partial<ShareLinksIndex> | null
  if (parsed === null || typeof parsed !== 'object' || !Array.isArray(parsed.links)) {
    return { links: [] }
  }
  return {
    links: parsed.links
      .map(normalizeShareLink)
      .filter((link): link is ShareLink => link !== null),
  }
}

async function writeIndex(index: ShareLinksIndex): Promise<void> {
  await writeTextAtomic(indexPath(), `${JSON.stringify(index, null, 2)}\n`)
}

function generateShareToken(): string {
  return randomBytes(24).toString('base64url')
}

/** 列表（可按资源类型 / 资源 id 过滤；新 → 旧）。 */
export async function listShareLinks(
  filter: { resourceKind?: string | null; resourceId?: string | null } = {},
): Promise<ShareLink[]> {
  const index = await readIndex()
  const kind =
    filter.resourceKind === undefined || filter.resourceKind === null || filter.resourceKind === ''
      ? null
      : normalizeShareLinkResourceKind(filter.resourceKind)
  const resourceId =
    typeof filter.resourceId === 'string' && filter.resourceId.trim().length > 0
      ? filter.resourceId.trim()
      : null
  return index.links
    .filter((link) => (kind === null ? true : link.resourceKind === kind))
    .filter((link) => (resourceId === null ? true : link.resourceId === resourceId))
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt) || a.id.localeCompare(b.id))
}

/** 按 id 读取分享链接。 */
export async function getShareLink(id: string): Promise<ShareLink | null> {
  const linkId = id.trim()
  if (linkId.length === 0) return null
  const index = await readIndex()
  return index.links.find((link) => link.id === linkId) ?? null
}

/** 按 token 读取分享链接（公开端点使用；调用方需再校验 active 状态）。 */
export async function getShareLinkByToken(token: string): Promise<ShareLink | null> {
  const normalized = token.trim()
  if (normalized.length === 0) return null
  const index = await readIndex()
  return index.links.find((link) => link.token === normalized) ?? null
}

/** 创建分享链接（校验资源存在；token 高熵随机）。 */
export async function createShareLink(
  draft: ShareLinkDraft,
  createdBy: string,
): Promise<ShareLink> {
  const resourceKind = normalizeShareLinkResourceKind(draft.resourceKind)
  const resourceId = normalizeShareResourceId(draft.resourceId)
  const expiresAt = normalizeShareExpiresAt(draft.expiresAt)
  if (resourceKind === 'project') {
    const org = await getWorkspaceOrg()
    if (!org.projects.some((project) => project.id === resourceId)) {
      throw new Error('项目不存在或无权访问')
    }
  } else {
    const view = await getSavedView(resourceId)
    if (view === null) throw new Error('保存视图不存在或无权访问')
  }
  const { workspaceId } = await workspaceInfo()
  const now = new Date().toISOString()
  const link: ShareLink = {
    id: randomUUID(),
    workspaceId,
    resourceKind,
    resourceId,
    token: generateShareToken(),
    expiresAt,
    revokedAt: null,
    createdAt: now,
    createdBy,
    lastViewedAt: null,
    viewCount: 0,
  }
  return enqueue(async () => {
    const index = await readIndex()
    index.links.push(link)
    await writeIndex(index)
    return link
  })
}

/** 撤销分享链接（幂等：已撤销时保留原 revokedAt）。 */
export async function revokeShareLink(id: string): Promise<ShareLink> {
  const linkId = id.trim()
  return enqueue(async () => {
    const index = await readIndex()
    const position = index.links.findIndex((link) => link.id === linkId)
    if (position < 0) throw new Error('分享链接不存在')
    const current = index.links[position]
    if (current.revokedAt !== null) return current
    const updated: ShareLink = { ...current, revokedAt: new Date().toISOString() }
    index.links[position] = updated
    await writeIndex(index)
    return updated
  })
}

/** 轮换 token：旧 token 立即失效；已撤销的链接拒绝轮换（需新建链接重新发布）。 */
export async function rotateShareLinkToken(id: string): Promise<ShareLink> {
  const linkId = id.trim()
  return enqueue(async () => {
    const index = await readIndex()
    const position = index.links.findIndex((link) => link.id === linkId)
    if (position < 0) throw new Error('分享链接不存在')
    const current = index.links[position]
    if (current.revokedAt !== null) throw new Error('分享链接已撤销，无法轮换 token')
    const updated: ShareLink = { ...current, token: generateShareToken() }
    index.links[position] = updated
    await writeIndex(index)
    return updated
  })
}

/** 公开访问成功时累加 viewCount 并记录 lastViewedAt。 */
export async function recordShareLinkView(id: string): Promise<ShareLink | null> {
  const linkId = id.trim()
  return enqueue(async () => {
    const index = await readIndex()
    const position = index.links.findIndex((link) => link.id === linkId)
    if (position < 0) return null
    const current = index.links[position]
    const viewedAt = new Date().toISOString()
    const updated: ShareLink = {
      ...current,
      viewCount: current.viewCount + 1,
      lastViewedAt: viewedAt,
    }
    index.links[position] = updated
    await writeIndex(index)
    return updated
  })
}

/** 判断链接当前是否有效（导出便于测试）。 */
export function isShareLinkValid(link: ShareLink, now: Date = new Date()): boolean {
  return isShareLinkActive(link, now)
}

/** 在指定工作区上下文中按 token 查找有效链接（公开端点跨工作区查找时逐工作区调用）。 */
export async function findActiveShareLinkByToken(
  token: string,
  now: Date = new Date(),
): Promise<ShareLink | null> {
  const link = await getShareLinkByToken(token)
  if (link === null) return null
  return isShareLinkActive(link, now) ? link : null
}
