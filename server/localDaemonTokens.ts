/**
 * 本地 CLI daemon 专用 Token（`wp_daemon_...`）。
 *
 * - 单机单用户 MVP：daemon 用 Token 调用 register/heartbeat/claim/event/complete 接口；
 * - 明文仅创建时返回一次，服务端只保存 SHA-256 哈希；
 * - 存储于 `~/.agentworking-plane/daemon-tokens.json`（按 workspaceId 隔离）；
 * - 与既有 Agent Token（`wp_agent_...`）分离，便于独立吊销与审计。
 */
import { createHash, randomBytes } from 'node:crypto'
import { homedir } from 'node:os'
import { join } from 'node:path'
import type { LocalDaemonTokenView } from '../src/domain/localRuntime'
import { enqueue, readJsonOrNull, writeTextAtomic, workspaceInfo } from './storage'

const TOKENS_FILE = join(homedir(), '.agentworking-plane', 'daemon-tokens.json')
const TOKEN_PREFIX = 'wp_daemon_'
const LAST_USED_THROTTLE_MS = 60 * 1000

export interface DaemonTokenRecord {
  id: string
  workspaceId: string
  name: string
  tokenHash: string
  tokenPrefix: string
  createdAt: string
  createdBy: string
  lastUsedAt: string | null
  revokedAt: string | null
}

interface TokensFile {
  tokens: DaemonTokenRecord[]
}

export interface ResolvedDaemonToken {
  id: string
  workspaceId: string
  name: string
}

function sha256(value: string): string {
  return createHash('sha256').update(value).digest('hex')
}

function toView(record: DaemonTokenRecord): LocalDaemonTokenView {
  return {
    id: record.id,
    name: record.name,
    tokenPrefix: record.tokenPrefix,
    createdAt: record.createdAt,
    lastUsedAt: record.lastUsedAt,
    revokedAt: record.revokedAt,
  }
}

async function readTokens(): Promise<DaemonTokenRecord[]> {
  const parsed = (await readJsonOrNull(TOKENS_FILE)) as Partial<TokensFile> | null
  if (parsed === null || typeof parsed !== 'object' || !Array.isArray(parsed.tokens)) return []
  return parsed.tokens
    .filter(
      (item): item is DaemonTokenRecord =>
        typeof item === 'object' &&
        item !== null &&
        typeof item.id === 'string' &&
        typeof item.workspaceId === 'string' &&
        typeof item.name === 'string' &&
        typeof item.tokenHash === 'string' &&
        typeof item.createdAt === 'string',
    )
    .map((item) => ({
      ...item,
      lastUsedAt: typeof item.lastUsedAt === 'string' ? item.lastUsedAt : null,
      revokedAt: typeof item.revokedAt === 'string' ? item.revokedAt : null,
    }))
}

async function writeTokens(tokens: DaemonTokenRecord[]): Promise<void> {
  await writeTextAtomic(TOKENS_FILE, `${JSON.stringify({ tokens }, null, 2)}\n`)
}

/** 创建 daemon Token（明文仅返回一次）。 */
export async function createLocalDaemonToken(
  input: { name: string },
  createdBy: string,
): Promise<{ token: string; tokenInfo: LocalDaemonTokenView }> {
  const name = input.name.trim()
  if (name.length === 0) throw new Error('daemon 名称不能为空')
  if (name.length > 64) throw new Error('daemon 名称不能超过 64 个字符')
  const { workspaceId } = await workspaceInfo()
  const token = `${TOKEN_PREFIX}${randomBytes(32).toString('base64url')}`
  const record: DaemonTokenRecord = {
    id: crypto.randomUUID(),
    workspaceId,
    name,
    tokenHash: sha256(token),
    tokenPrefix: token.slice(0, TOKEN_PREFIX.length + 8),
    createdAt: new Date().toISOString(),
    createdBy,
    lastUsedAt: null,
    revokedAt: null,
  }
  await enqueue(async () => {
    const tokens = await readTokens()
    await writeTokens([...tokens, record])
  })
  return { token, tokenInfo: toView(record) }
}

/** 当前工作区的 daemon Token 列表（不含哈希与明文）。 */
export async function listLocalDaemonTokens(): Promise<LocalDaemonTokenView[]> {
  const { workspaceId } = await workspaceInfo()
  const tokens = await readTokens()
  return tokens
    .filter((item) => item.workspaceId === workspaceId)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    .map(toView)
}

/** 吊销当前工作区的 daemon Token。 */
export async function revokeLocalDaemonToken(id: string): Promise<boolean> {
  const { workspaceId } = await workspaceInfo()
  let found = false
  await enqueue(async () => {
    const tokens = await readTokens()
    const index = tokens.findIndex((item) => item.id === id && item.workspaceId === workspaceId)
    if (index < 0) return
    const current = tokens[index] as DaemonTokenRecord
    if (current.revokedAt === null) {
      tokens[index] = { ...current, revokedAt: new Date().toISOString() }
      await writeTokens(tokens)
    }
    found = true
  })
  return found
}

/** 根据 Bearer Token 解析当前工作区内的有效 daemon Token。 */
export async function resolveDaemonToken(token: string): Promise<ResolvedDaemonToken | null> {
  if (typeof token !== 'string' || !token.startsWith(TOKEN_PREFIX)) return null
  const hash = sha256(token)
  const { workspaceId } = await workspaceInfo()
  const tokens = await readTokens()
  const record = tokens.find(
    (item) =>
      item.workspaceId === workspaceId &&
      item.tokenHash === hash &&
      item.revokedAt === null,
  )
  if (record === undefined) return null
  const now = Date.now()
  const lastUsedMs = record.lastUsedAt ? Date.parse(record.lastUsedAt) : 0
  if (!Number.isFinite(lastUsedMs) || now - lastUsedMs > LAST_USED_THROTTLE_MS) {
    // 节流更新 lastUsedAt；失败不影响认证。
    try {
      await enqueue(async () => {
        const latest = await readTokens()
        const index = latest.findIndex((item) => item.id === record.id)
        if (index >= 0) {
          latest[index] = {
            ...(latest[index] as DaemonTokenRecord),
            lastUsedAt: new Date(now).toISOString(),
          }
          await writeTokens(latest)
        }
      })
    } catch {
      // ignore
    }
  }
  return { id: record.id, workspaceId: record.workspaceId, name: record.name }
}

/** 仅根据 Token 解析所属工作区（用于请求工作区路由，认证前）。 */
export async function resolveDaemonWorkspaceId(token: string): Promise<string | null> {
  if (typeof token !== 'string' || !token.startsWith(TOKEN_PREFIX)) return null
  const hash = sha256(token)
  const tokens = await readTokens()
  const record = tokens.find((item) => item.tokenHash === hash && item.revokedAt === null)
  return record?.workspaceId ?? null
}
