/**
 * Documents 知识库存储（Linear P1-7）：`<workspace dataDir>/documents.json`
 * `{ documents: Document[], versions: DocumentVersion[] }`。
 *
 * - 每次更新保存版本快照（每文档最多保留最近 20 个历史版本）；
 * - 删除文档时解除子文档 parentId，不递归删除；
 * - shareToken 由创建时生成，查询需登录并按文档可见性校验（resolver 负责）。
 */
import { randomBytes } from 'node:crypto'
import { join } from 'node:path'
import {
  findDocumentTemplate,
  normalizeDocument,
  normalizeDocumentBody,
  normalizeDocumentScope,
  normalizeDocumentTags,
  normalizeDocumentTitle,
  normalizeDocumentVersion,
  normalizeDocumentVisibility,
  type Document,
  type DocumentComment,
  type DocumentDraft,
  type DocumentPatch,
  type DocumentVersion,
} from '../src/domain/document'
import { diffDocumentBodies, type DocumentDiffResult } from '../src/domain/documentDiff'
import { enqueue, getDataDir, readJsonOrNull, writeTextAtomic } from './storage'
import { getWorkspaceOrg } from './workspaceOrg'

const DOCUMENTS_FILE = 'documents.json'
const MAX_VERSIONS_PER_DOCUMENT = 20

interface DocumentsIndex {
  documents: Document[]
  versions: DocumentVersion[]
}

function indexPath(): string {
  return join(getDataDir(), DOCUMENTS_FILE)
}

async function readIndex(): Promise<DocumentsIndex> {
  const parsed = (await readJsonOrNull(indexPath())) as Partial<DocumentsIndex> | null
  if (parsed === null || typeof parsed !== 'object') return { documents: [], versions: [] }
  return {
    documents: Array.isArray(parsed.documents)
      ? parsed.documents.map(normalizeDocument).filter((doc): doc is Document => doc !== null)
      : [],
    versions: Array.isArray(parsed.versions)
      ? parsed.versions
          .map(normalizeDocumentVersion)
          .filter((version): version is DocumentVersion => version !== null)
      : [],
  }
}

async function writeIndex(index: DocumentsIndex): Promise<void> {
  await writeTextAtomic(indexPath(), `${JSON.stringify(index, null, 2)}\n`)
}

async function requireProjectExists(projectId: string): Promise<void> {
  const org = await getWorkspaceOrg()
  if (!org.projects.some((project) => project.id === projectId)) {
    throw new Error('项目不存在或无权访问')
  }
}

function validateParentId(
  documents: readonly Document[],
  documentId: string | null,
  parentId: string | null | undefined,
  scope: Document['scope'],
  projectId: string | null,
): string | null {
  if (parentId === undefined || parentId === null) return null
  const normalized = parentId.trim()
  if (normalized.length === 0) return null
  if (documentId !== null && normalized === documentId) throw new Error('文档不能嵌套为自己')
  const parent = documents.find((doc) => doc.id === normalized)
  if (!parent) throw new Error('父文档不存在或已被删除')
  if (parent.scope !== scope || parent.projectId !== projectId) {
    throw new Error('父文档必须与子文档位于同一作用域 / 项目')
  }
  // 防环：沿父链向上检查。
  const seen = new Set<string>(documentId !== null ? [documentId] : [])
  let cursor: string | null = normalized
  while (cursor !== null) {
    if (seen.has(cursor)) throw new Error('文档嵌套不能形成环')
    seen.add(cursor)
    const current = documents.find((doc) => doc.id === cursor)
    cursor = current?.parentId ?? null
  }
  return normalized
}

function generateShareToken(): string {
  return randomBytes(18).toString('base64url')
}

function generateDocumentPublicToken(): string {
  return randomBytes(24).toString('base64url')
}

/** 列出全部文档（resolver 按可见性过滤）。 */
export async function listDocuments(): Promise<Document[]> {
  const index = await readIndex()
  return [...index.documents]
}

/** 按 id 读取文档。 */
export async function getDocument(id: string): Promise<Document | null> {
  const index = await readIndex()
  return index.documents.find((doc) => doc.id === id) ?? null
}

/** 按分享 token 读取文档（resolver 校验登录与可见性）。 */
export async function getDocumentByShareToken(token: string): Promise<Document | null> {
  const normalized = token.trim()
  if (normalized.length === 0) return null
  const index = await readIndex()
  return index.documents.find((doc) => doc.shareToken === normalized) ?? null
}

/** 读取某文档指定版本快照。 */
export async function getDocumentVersion(
  documentId: string,
  version: number,
): Promise<DocumentVersion | null> {
  const index = await readIndex()
  return (
    index.versions.find(
      (item) => item.documentId === documentId && item.version === version,
    ) ?? null
  )
}

/** 对比两个版本快照（行级 diff；版本不存在报错）。 */
export async function diffDocumentVersions(
  documentId: string,
  fromVersion: number,
  toVersion: number,
): Promise<DocumentDiffResult & { fromVersion: DocumentVersion; toVersion: DocumentVersion }> {
  const [from, to] = await Promise.all([
    getDocumentVersion(documentId, fromVersion),
    getDocumentVersion(documentId, toVersion),
  ])
  if (from === null) throw new Error(`文档版本 v${fromVersion} 不存在（可能已超出保留上限）`)
  if (to === null) throw new Error(`文档版本 v${toVersion} 不存在（可能已超出保留上限）`)
  const diff = diffDocumentBodies(from.body, to.body)
  return { ...diff, fromVersion: from, toVersion: to }
}

/** 恢复到指定历史版本：以该版本内容创建新版本（不删除历史）。 */
export async function restoreDocumentVersion(
  documentId: string,
  version: number,
  actorId: string,
  expectedVersion?: number | null,
): Promise<Document> {
  const snapshot = await getDocumentVersion(documentId, version)
  if (snapshot === null) {
    throw new Error(`文档版本 v${version} 不存在（可能已超出保留上限）`)
  }
  return updateDocument(
    documentId,
    { title: snapshot.title, body: snapshot.body, expectedVersion: expectedVersion ?? null },
    actorId,
  )
}

/** 按公开分享 token 读取文档（公开端点使用；调用方校验 token/可见性）。 */
export async function getDocumentByPublicToken(token: string): Promise<Document | null> {
  const normalized = token.trim()
  if (normalized.length === 0) return null
  const index = await readIndex()
  return index.documents.find((doc) => doc.publicShareToken === normalized) ?? null
}

/** 创建文档公开只读链接（private 文档拒绝；已存在则返回现有 token）。 */
export async function createDocumentPublicLink(
  id: string,
  actorId: string,
): Promise<Document> {
  return enqueue(async () => {
    const index = await readIndex()
    const doc = index.documents.find((item) => item.id === id)
    if (!doc) throw new Error('文档不存在或已被删除')
    if (doc.visibility === 'private') throw new Error('private 文档不能创建公开只读链接')
    if (doc.publicShareToken !== null) return doc
    const now = new Date().toISOString()
    const next: Document = {
      ...doc,
      publicShareToken: generateDocumentPublicToken(),
      publicShareCreatedAt: now,
      publicShareCreatedBy: actorId,
      publicShareViewCount: 0,
      publicShareLastViewedAt: null,
    }
    index.documents = index.documents.map((item) => (item.id === id ? next : item))
    await writeIndex(index)
    return next
  })
}

/** 撤销文档公开只读链接（旧 token 立即失效）。 */
export async function revokeDocumentPublicLink(id: string): Promise<Document> {
  return enqueue(async () => {
    const index = await readIndex()
    const doc = index.documents.find((item) => item.id === id)
    if (!doc) throw new Error('文档不存在或已被删除')
    const next: Document = {
      ...doc,
      publicShareToken: null,
      publicShareCreatedAt: null,
      publicShareCreatedBy: null,
      publicShareViewCount: 0,
      publicShareLastViewedAt: null,
    }
    index.documents = index.documents.map((item) => (item.id === id ? next : item))
    await writeIndex(index)
    return next
  })
}

/** 轮换文档公开只读 token（旧 token 立即失效）。 */
export async function rotateDocumentPublicLink(id: string): Promise<Document> {
  return enqueue(async () => {
    const index = await readIndex()
    const doc = index.documents.find((item) => item.id === id)
    if (!doc) throw new Error('文档不存在或已被删除')
    if (doc.visibility === 'private') throw new Error('private 文档不能创建公开只读链接')
    const next: Document = {
      ...doc,
      publicShareToken: generateDocumentPublicToken(),
      publicShareViewCount: 0,
      publicShareLastViewedAt: null,
    }
    index.documents = index.documents.map((item) => (item.id === id ? next : item))
    await writeIndex(index)
    return next
  })
}

/** 记录公开只读访问（累加计数；不改变文档 version）。 */
export async function recordDocumentPublicView(id: string): Promise<Document | null> {
  return enqueue(async () => {
    const index = await readIndex()
    const doc = index.documents.find((item) => item.id === id)
    if (!doc) return null
    const next: Document = {
      ...doc,
      publicShareViewCount: doc.publicShareViewCount + 1,
      publicShareLastViewedAt: new Date().toISOString(),
    }
    index.documents = index.documents.map((item) => (item.id === id ? next : item))
    await writeIndex(index)
    return next
  })
}

/** 读取某文档的版本历史（新 → 旧）。 */
export async function listDocumentVersions(documentId: string): Promise<DocumentVersion[]> {
  const index = await readIndex()
  return index.versions
    .filter((version) => version.documentId === documentId)
    .sort((a, b) => b.version - a.version)
}

/** 创建文档。 */
export async function createDocument(
  input: DocumentDraft,
  actorId: string,
): Promise<Document> {
  const scope = normalizeDocumentScope(input.scope)
  const title = normalizeDocumentTitle(input.title)
  const template = findDocumentTemplate(input.templateId)
  const body = normalizeDocumentBody(input.body !== undefined && input.body !== null ? input.body : template.body)
  const projectId =
    scope === 'project' && typeof input.projectId === 'string' && input.projectId.trim().length > 0
      ? input.projectId.trim()
      : null
  if (scope === 'project') {
    if (projectId === null) throw new Error('项目文档必须指定 projectId')
    await requireProjectExists(projectId)
  }
  const now = new Date().toISOString()

  return enqueue(async () => {
    const index = await readIndex()
    const parentId = validateParentId(index.documents, null, input.parentId, scope, projectId)
    const document: Document = {
      id: crypto.randomUUID(),
      scope,
      projectId,
      parentId,
      title,
      body,
      tags: normalizeDocumentTags(input.tags),
      visibility: normalizeDocumentVisibility(input.visibility),
      visibleUserIds: Array.isArray(input.visibleUserIds)
        ? [...new Set(input.visibleUserIds.filter((id): id is string => typeof id === 'string' && id.length > 0))]
        : [],
      templateId: typeof input.templateId === 'string' && input.templateId.length > 0 ? input.templateId : null,
      version: 1,
      createdAt: now,
      updatedAt: now,
      createdBy: actorId,
      updatedBy: actorId,
      shareToken: generateShareToken(),
      publicShareToken: null,
      publicShareCreatedAt: null,
      publicShareCreatedBy: null,
      publicShareViewCount: 0,
      publicShareLastViewedAt: null,
      comments: [],
    }
    index.documents.push(document)
    index.versions.push({
      documentId: document.id,
      version: 1,
      title: document.title,
      body: document.body,
      updatedBy: actorId,
      updatedAt: now,
    })
    await writeIndex(index)
    return document
  })
}

/** 更新文档（支持 expectedVersion 乐观锁）；保存新版本快照并裁剪历史。 */
export async function updateDocument(
  id: string,
  patch: DocumentPatch,
  actorId: string,
): Promise<Document> {
  return enqueue(async () => {
    const index = await readIndex()
    const current = index.documents.find((doc) => doc.id === id)
    if (!current) throw new Error('文档不存在或已被删除')
    if (
      patch.expectedVersion !== undefined &&
      patch.expectedVersion !== null &&
      patch.expectedVersion !== current.version
    ) {
      throw new Error(`文档版本冲突：当前版本为 ${current.version}，请刷新后重试`)
    }
    const nextTitle =
      patch.title !== undefined && patch.title !== null
        ? normalizeDocumentTitle(patch.title)
        : current.title
    const nextBody =
      patch.body !== undefined && patch.body !== null
        ? normalizeDocumentBody(patch.body)
        : current.body
    const nextParentId =
      patch.parentId !== undefined
        ? validateParentId(
            index.documents,
            current.id,
            patch.parentId,
            current.scope,
            current.projectId,
          )
        : current.parentId
    const now = new Date().toISOString()
    const next: Document = {
      ...current,
      title: nextTitle,
      body: nextBody,
      tags: patch.tags !== undefined ? normalizeDocumentTags(patch.tags) : current.tags,
      visibility:
        patch.visibility !== undefined
          ? normalizeDocumentVisibility(patch.visibility)
          : current.visibility,
      visibleUserIds:
        patch.visibleUserIds !== undefined && patch.visibleUserIds !== null
          ? [...new Set(patch.visibleUserIds.filter((uid) => typeof uid === 'string' && uid.length > 0))]
          : current.visibleUserIds,
      parentId: nextParentId,
      version: current.version + 1,
      updatedAt: now,
      updatedBy: actorId,
    }
    index.documents = index.documents.map((doc) => (doc.id === id ? next : doc))
    index.versions.push({
      documentId: id,
      version: next.version,
      title: next.title,
      body: next.body,
      updatedBy: actorId,
      updatedAt: now,
    })
    const versionsForDoc = index.versions.filter((version) => version.documentId === id)
    if (versionsForDoc.length > MAX_VERSIONS_PER_DOCUMENT) {
      const keep = new Set(
        versionsForDoc
          .sort((a, b) => b.version - a.version)
          .slice(0, MAX_VERSIONS_PER_DOCUMENT)
          .map((version) => version.version),
      )
      index.versions = index.versions.filter(
        (version) => version.documentId !== id || keep.has(version.version),
      )
    }
    await writeIndex(index)
    return next
  })
}

/** 删除文档（解除子文档 parentId，删除版本历史；返回是否删除）。 */
export async function deleteDocument(id: string): Promise<boolean> {
  return enqueue(async () => {
    const index = await readIndex()
    if (!index.documents.some((doc) => doc.id === id)) return false
    const now = new Date().toISOString()
    index.documents = index.documents
      .filter((doc) => doc.id !== id)
      .map((doc) =>
        doc.parentId === id ? { ...doc, parentId: null, updatedAt: now, version: doc.version + 1 } : doc,
      )
    index.versions = index.versions.filter((version) => version.documentId !== id)
    await writeIndex(index)
    return true
  })
}

/** 添加文档评论。 */
export async function addDocumentComment(
  documentId: string,
  input: { authorId: string; authorName: string; body: string },
): Promise<Document> {
  const body = input.body.trim()
  if (body.length === 0) throw new Error('评论内容不能为空')
  if (body.length > 4000) throw new Error('评论内容不能超过 4000 个字符')
  return enqueue(async () => {
    const index = await readIndex()
    const doc = index.documents.find((item) => item.id === documentId)
    if (!doc) throw new Error('文档不存在或已被删除')
    const comment: DocumentComment = {
      id: crypto.randomUUID(),
      authorId: input.authorId,
      authorName: input.authorName || input.authorId,
      body,
      createdAt: new Date().toISOString(),
    }
    const next: Document = { ...doc, comments: [...doc.comments, comment] }
    index.documents = index.documents.map((item) => (item.id === documentId ? next : item))
    await writeIndex(index)
    return next
  })
}

/** 重置 / 轮换分享 token（旧分享链接立即失效）。 */
export async function rotateDocumentShareToken(
  id: string,
  actorId: string,
): Promise<Document> {
  return enqueue(async () => {
    const index = await readIndex()
    const doc = index.documents.find((item) => item.id === id)
    if (!doc) throw new Error('文档不存在或已被删除')
    const next: Document = {
      ...doc,
      shareToken: generateShareToken(),
      updatedAt: new Date().toISOString(),
      updatedBy: actorId,
      version: doc.version + 1,
    }
    index.documents = index.documents.map((item) => (item.id === id ? next : item))
    await writeIndex(index)
    return next
  })
}
