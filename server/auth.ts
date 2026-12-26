/**
 * 最小多用户鉴权：用户名 + 密码（scrypt 哈希）+ HTTP-only Cookie 会话。
 *
 * 账号为服务端全局账号，保存在服务端私有目录 `~/.agentworking-plane/`；
 * 工作区成员关系由 `workspaces.ts` 管理（一个用户可加入多个工作区）。
 *
 * 实例级角色（role）：
 * - `instance_owner`：实例所有者（可任命管理员 / 所有者、修改实例设置）；
 * - `instance_admin`：实例管理员（可查看盘点、禁用非所有者账号、应急吊销 Token，不能操作所有者）；
 * - `member`：普通账号（默认角色）。
 *
 * 禁用账号（disabledAt 非空）无法登录，已有会话立即失效。
 */
import { randomBytes, scrypt as scryptCallback, timingSafeEqual, createHash } from 'node:crypto'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { appendAuditEvent, auditActorFromUser, systemAuditActor } from './audit'
import { getInstanceSettings } from './instanceSettings'
import { enqueue, readJsonOrNull, writeTextAtomic } from './storage'

const scrypt = promisify(scryptCallback)

const AUTH_DIR = join(homedir(), '.agentworking-plane')
const ACCOUNTS_FILE = join(AUTH_DIR, 'accounts.json')
const SESSIONS_FILE = join(AUTH_DIR, 'sessions.json')

export const SESSION_COOKIE = 'wp_session'
const SESSION_TTL_SECONDS = 7 * 24 * 60 * 60
const SESSION_TTL_MS = SESSION_TTL_SECONDS * 1000
/** 会话 lastUsedAt 落盘节流间隔（毫秒）。 */
const LAST_USED_THROTTLE_MS = 60 * 1000

/** 实例级角色。 */
export const USER_ROLES = ['instance_owner', 'instance_admin', 'member'] as const

/** 单个实例角色。 */
export type UserRole = (typeof USER_ROLES)[number]

/** 判断是否为合法实例角色。 */
export function isUserRole(value: unknown): value is UserRole {
  return typeof value === 'string' && (USER_ROLES as readonly string[]).includes(value)
}

/** 对外暴露的用户信息（不含密码哈希）。 */
export interface PublicUser {
  id: string
  username: string
  name: string
  createdAt: string
  role: UserRole
  disabledAt: string | null
}

interface UserRecord extends PublicUser {
  passwordSalt: string
  passwordHash: string
}

interface SessionRecord {
  tokenHash: string
  userId: string
  createdAt: string
  expiresAt: string
  /** 最近一次活跃时间（节流更新）。 */
  lastUsedAt?: string
}

interface AccountsFile {
  users: UserRecord[]
}

interface SessionsFile {
  sessions: SessionRecord[]
}

/** 对 scrypt 参数做最小约束。 */
const SCRYPT_KEY_LENGTH = 64

function sha256(value: string): string {
  return createHash('sha256').update(value).digest('hex')
}

async function readAccounts(): Promise<UserRecord[]> {
  const parsed = (await readJsonOrNull(ACCOUNTS_FILE)) as Partial<AccountsFile> | null
  if (parsed === null || typeof parsed !== 'object' || !Array.isArray(parsed.users)) return []
  return parsed.users
    .filter(
      (item): item is UserRecord =>
        typeof item === 'object' &&
        item !== null &&
        typeof item.id === 'string' &&
        typeof item.username === 'string' &&
        typeof item.name === 'string' &&
        typeof item.createdAt === 'string' &&
        typeof item.passwordHash === 'string' &&
        typeof item.passwordSalt === 'string',
    )
    .map((item) => ({
      ...item,
      role: isUserRole(item.role) ? item.role : 'member',
      disabledAt: typeof item.disabledAt === 'string' ? item.disabledAt : null,
    }))
}

async function writeAccounts(users: UserRecord[]): Promise<void> {
  await writeTextAtomic(ACCOUNTS_FILE, `${JSON.stringify({ users }, null, 2)}\n`)
}

async function readSessions(): Promise<SessionRecord[]> {
  const parsed = (await readJsonOrNull(SESSIONS_FILE)) as Partial<SessionsFile> | null
  if (parsed === null || typeof parsed !== 'object' || !Array.isArray(parsed.sessions)) return []
  return parsed.sessions.filter(
    (item): item is SessionRecord =>
      typeof item === 'object' &&
      item !== null &&
      typeof item.tokenHash === 'string' &&
      typeof item.userId === 'string' &&
      typeof item.expiresAt === 'string',
  )
}

async function writeSessions(sessions: SessionRecord[]): Promise<void> {
  await writeTextAtomic(SESSIONS_FILE, `${JSON.stringify({ sessions }, null, 2)}\n`)
}

async function hashPassword(password: string, salt: string): Promise<string> {
  const derived = (await scrypt(password, salt, SCRYPT_KEY_LENGTH)) as Buffer
  return derived.toString('hex')
}

async function verifyPassword(password: string, user: UserRecord): Promise<boolean> {
  const actual = await hashPassword(password, user.passwordSalt)
  const expected = user.passwordHash
  if (actual.length !== expected.length) return false
  return timingSafeEqual(Buffer.from(actual, 'hex'), Buffer.from(expected, 'hex'))
}

function toPublicUser(record: UserRecord): PublicUser {
  return {
    id: record.id,
    username: record.username,
    name: record.name,
    createdAt: record.createdAt,
    role: isUserRole(record.role) ? record.role : 'member',
    disabledAt: record.disabledAt ?? null,
  }
}

/** 解析 Cookie 请求头。 */
export function parseCookies(header: string | undefined): Record<string, string> {
  const result: Record<string, string> = {}
  if (typeof header !== 'string' || header.length === 0) return result
  for (const part of header.split(';')) {
    const index = part.indexOf('=')
    if (index <= 0) continue
    const key = part.slice(0, index).trim()
    const value = part.slice(index + 1).trim()
    if (key.length > 0) result[key] = decodeURIComponent(value)
  }
  return result
}

/** 从请求中取会话 token。 */
export function sessionTokenFromRequest(req: IncomingMessage): string | null {
  const cookies = parseCookies(req.headers.cookie)
  const token = cookies[SESSION_COOKIE]
  return typeof token === 'string' && token.length > 0 ? token : null
}

/** 根据请求 Cookie 解析当前登录用户；未登录、会话过期或账号被禁用返回 null。 */
export async function resolveUserFromRequest(req: IncomingMessage): Promise<PublicUser | null> {
  const token = sessionTokenFromRequest(req)
  if (token === null) return null
  const tokenHash = sha256(token)
  const sessions = await readSessions()
  const session = sessions.find((item) => item.tokenHash === tokenHash)
  if (!session) return null
  if (Date.parse(session.expiresAt) <= Date.now()) {
    await enqueue(async () => {
      const current = await readSessions()
      await writeSessions(current.filter((item) => item.tokenHash !== tokenHash))
    })
    return null
  }
  const users = await readAccounts()
  const user = users.find((item) => item.id === session.userId)
  if (!user) return null
  if (user.disabledAt !== null) {
    // 被禁用账号的旧会话立即失效并清理。
    await enqueue(async () => {
      const current = await readSessions()
      await writeSessions(current.filter((item) => item.tokenHash !== tokenHash))
    })
    return null
  }
  const lastUsedMs = session.lastUsedAt !== undefined ? Date.parse(session.lastUsedAt) : 0
  if (!Number.isFinite(lastUsedMs) || Date.now() - lastUsedMs > LAST_USED_THROTTLE_MS) {
    const now = new Date().toISOString()
    await enqueue(async () => {
      const current = await readSessions()
      const target = current.find((item) => item.tokenHash === tokenHash)
      if (!target) return
      target.lastUsedAt = now
      await writeSessions(current)
    })
  }
  return toPublicUser(user)
}

/** 写入 Cookie：HttpOnly + SameSite=Lax，浏览器 JS 无法读取。 */
function setSessionCookie(res: ServerResponse, token: string, maxAgeSeconds: number): void {
  res.setHeader(
    'Set-Cookie',
    `${SESSION_COOKIE}=${encodeURIComponent(token)}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${maxAgeSeconds}`,
  )
}

/** 写入新会话记录并设置 Cookie；调用方负责串行化。 */
async function createSession(user: UserRecord, res: ServerResponse): Promise<void> {
  const token = randomBytes(32).toString('base64url')
  const now = Date.now()
  const nowIso = new Date(now).toISOString()
  const session: SessionRecord = {
    tokenHash: sha256(token),
    userId: user.id,
    createdAt: nowIso,
    expiresAt: new Date(now + SESSION_TTL_MS).toISOString(),
    lastUsedAt: nowIso,
  }
  const sessions = await readSessions()
  const alive = sessions.filter((item) => Date.parse(item.expiresAt) > now)
  alive.push(session)
  await writeSessions(alive)
  setSessionCookie(res, token, SESSION_TTL_SECONDS)
}

/** 解析 WORKING_PLANE_INSTANCE_OWNER=<username,...> 环境变量。 */
function envInstanceOwnerUsernames(): string[] {
  const raw = process.env.WORKING_PLANE_INSTANCE_OWNER?.trim() ?? ''
  if (raw.length === 0) return []
  return raw
    .split(',')
    .map((item) => item.trim().toLowerCase())
    .filter((item) => item.length > 0)
}

/**
 * 实例所有者 bootstrap（启动时调用）。
 *
 * 1. `WORKING_PLANE_INSTANCE_OWNER` 指定的用户名提升为 instance_owner；
 * 2. 若仍没有任何 instance_owner，则把最早注册的账号提升为 instance_owner（仅首次迁移兜底）。
 * 不隐式提升后续新用户。
 */
export async function ensureInstanceOwner(): Promise<string[]> {
  const envOwners = envInstanceOwnerUsernames()
  const promoted = await enqueue(async () => {
    const users = await readAccounts()
    if (users.length === 0) return []
    const changed: string[] = []
    for (const user of users) {
      if (envOwners.includes(user.username.toLowerCase()) && user.role !== 'instance_owner') {
        user.role = 'instance_owner'
        changed.push(user.username)
      }
    }
    const hasOwner = users.some((item) => item.role === 'instance_owner')
    if (!hasOwner) {
      const earliest = [...users].sort((a, b) => {
        const diff = Date.parse(a.createdAt) - Date.parse(b.createdAt)
        return Number.isFinite(diff) && diff !== 0 ? diff : 0
      })[0]
      if (earliest !== undefined) {
        earliest.role = 'instance_owner'
        changed.push(earliest.username)
      }
    }
    if (changed.length > 0) await writeAccounts(users)
    return changed
  })
  for (const username of promoted) {
    await appendAuditEvent({
      actor: systemAuditActor('instance-bootstrap'),
      action: 'instance.owner_bootstrapped',
      targetType: 'user',
      targetId: username,
      detail: `提升 ${username} 为 instance_owner`,
    })
  }
  return promoted
}

/** 注册新用户并自动登录。 */
export async function register(
  input: { username: string; password: string; name?: string | null },
  res: ServerResponse,
): Promise<PublicUser> {
  const settings = await getInstanceSettings()
  if (settings.registration === 'closed') {
    throw new Error('实例已关闭注册，请联系实例所有者')
  }
  const username = input.username.trim()
  const password = input.password
  const name = (input.name ?? '').trim() || username

  if (username.length < 2 || username.length > 32) throw new Error('用户名长度需在 2–32 个字符之间')
  if (!/^[a-zA-Z0-9_.-]+$/.test(username)) {
    throw new Error('用户名只能包含字母、数字、下划线、点或连字符')
  }
  if (password.length < 6 || password.length > 128) throw new Error('密码长度需在 6–128 个字符之间')
  if (name.length > 64) throw new Error('显示名称不能超过 64 个字符')

  const salt = randomBytes(16).toString('hex')
  const passwordHash = await hashPassword(password, salt)

  return enqueue(async () => {
    const users = await readAccounts()
    const exists = users.some((item) => item.username.toLowerCase() === username.toLowerCase())
    if (exists) throw new Error('用户名已存在')

    const envOwners = envInstanceOwnerUsernames()
    const noOwnerYet =
      users.length === 0 || !users.some((item) => item.role === 'instance_owner')
    const role: UserRole =
      envOwners.includes(username.toLowerCase()) || (users.length === 0 && noOwnerYet)
        ? 'instance_owner'
        : 'member'
    const record: UserRecord = {
      id: crypto.randomUUID(),
      username,
      name,
      createdAt: new Date().toISOString(),
      role,
      disabledAt: null,
      passwordSalt: salt,
      passwordHash,
    }
    await writeAccounts([...users, record])
    await createSession(record, res)
    return toPublicUser(record)
  })
}

/** 登录并写入会话 Cookie。 */
export async function login(
  input: { username: string; password: string },
  res: ServerResponse,
): Promise<PublicUser> {
  const username = input.username.trim()
  const users = await readAccounts()
  const user = users.find((item) => item.username.toLowerCase() === username.toLowerCase())
  const ok = user !== undefined && (await verifyPassword(input.password, user))
  if (!ok || user === undefined) throw new Error('用户名或密码错误')
  if (user.disabledAt !== null) throw new Error('账号已被禁用，请联系实例管理员')
  await enqueue(async () => {
    await createSession(user, res)
  })
  return toPublicUser(user)
}

/** 退出登录：删除当前会话并清除 Cookie。 */
export async function logout(req: IncomingMessage, res: ServerResponse): Promise<boolean> {
  const token = sessionTokenFromRequest(req)
  if (token !== null) {
    const tokenHash = sha256(token)
    await enqueue(async () => {
      const sessions = await readSessions()
      await writeSessions(sessions.filter((item) => item.tokenHash !== tokenHash))
    })
  }
  res.setHeader('Set-Cookie', [
    `${SESSION_COOKIE}=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0`,
    'wp_workspace=; SameSite=Lax; Path=/; Max-Age=0',
  ])
  return true
}

/** 全部全局用户（供工作区成员过滤与负责人下拉使用）。 */
export async function listUsers(): Promise<PublicUser[]> {
  const users = await readAccounts()
  return users.sort((a, b) => a.username.localeCompare(b.username)).map(toPublicUser)
}

/** 按用户名查找用户（用于工作区添加成员）。 */
export async function findUserByUsername(username: string): Promise<PublicUser | null> {
  const users = await readAccounts()
  const target = users.find(
    (item) => item.username.toLowerCase() === username.trim().toLowerCase(),
  )
  return target ? toPublicUser(target) : null
}

/** 按 id 查找用户。 */
export async function findUserById(id: string): Promise<PublicUser | null> {
  const users = await readAccounts()
  const target = users.find((item) => item.id === id)
  return target ? toPublicUser(target) : null
}

/** 会话统计：每个账号的有效会话数与最近活跃时间。 */
export async function getSessionStats(): Promise<
  Map<string, { sessionCount: number; lastActiveAt: string | null }>
> {
  const sessions = await readSessions()
  const now = Date.now()
  const stats = new Map<string, { sessionCount: number; lastActiveAt: string | null }>()
  for (const session of sessions) {
    if (Date.parse(session.expiresAt) <= now) continue
    const current = stats.get(session.userId) ?? { sessionCount: 0, lastActiveAt: null }
    current.sessionCount += 1
    const activeAt = session.lastUsedAt ?? session.createdAt
    if (current.lastActiveAt === null || activeAt > current.lastActiveAt) {
      current.lastActiveAt = activeAt
    }
    stats.set(session.userId, current)
  }
  return stats
}

async function removeUserSessions(userId: string): Promise<number> {
  const sessions = await readSessions()
  const next = sessions.filter((item) => item.userId !== userId)
  const removed = sessions.length - next.length
  if (removed > 0) await writeSessions(next)
  return removed
}

function requireActorRecord(users: UserRecord[], actorId: string): UserRecord {
  const actor = users.find((item) => item.id === actorId)
  if (!actor) throw new Error('操作账号不存在')
  return actor
}

function requireAdminActor(actor: UserRecord): void {
  if (actor.role !== 'instance_owner' && actor.role !== 'instance_admin') {
    throw new Error('需要实例管理员权限')
  }
}

function isActiveOwner(user: UserRecord): boolean {
  return user.role === 'instance_owner' && user.disabledAt === null
}

/** 修改账号的实例角色（仅实例所有者；不能修改自己；至少保留一名有效实例所有者）。 */
export async function updateUserRole(
  actor: PublicUser,
  targetId: string,
  role: UserRole,
): Promise<PublicUser> {
  if (!isUserRole(role)) throw new Error('非法角色')
  if (targetId === actor.id) throw new Error('不能修改自己的角色')
  let detail = ''
  const updated = await enqueue(async () => {
    const users = await readAccounts()
    const actorRecord = requireActorRecord(users, actor.id)
    if (actorRecord.role !== 'instance_owner') throw new Error('只有实例所有者可以修改账号角色')
    const target = users.find((item) => item.id === targetId)
    if (!target) throw new Error('用户不存在')
    if (target.role === role) return target
    if (target.role === 'instance_owner' && role !== 'instance_owner') {
      const otherOwners = users.filter((item) => item.id !== target.id && isActiveOwner(item))
      if (otherOwners.length === 0) throw new Error('必须至少保留一名有效的实例所有者')
    }
    detail = `${target.username}: ${target.role} → ${role}`
    target.role = role
    await writeAccounts(users)
    return target
  })
  if (detail.length > 0) {
    await appendAuditEvent({
      actor: auditActorFromUser(actor),
      action: 'user.role_changed',
      targetType: 'user',
      targetId: updated.id,
      detail,
    })
  }
  return toPublicUser(updated)
}

/** 禁用 / 启用账号（管理员不能操作实例所有者；不能禁用自己；禁用时清理全部会话）。 */
export async function setUserDisabled(
  actor: PublicUser,
  targetId: string,
  disabled: boolean,
): Promise<PublicUser> {
  if (targetId === actor.id) throw new Error('不能禁用或启用自己')
  const updated = await enqueue(async () => {
    const users = await readAccounts()
    const actorRecord = requireActorRecord(users, actor.id)
    requireAdminActor(actorRecord)
    const target = users.find((item) => item.id === targetId)
    if (!target) throw new Error('用户不存在')
    if (actorRecord.role === 'instance_admin' && target.role === 'instance_owner') {
      throw new Error('实例管理员不能操作实例所有者')
    }
    if (disabled && target.role === 'instance_owner' && target.disabledAt === null) {
      const otherOwners = users.filter((item) => item.id !== target.id && isActiveOwner(item))
      if (otherOwners.length === 0) throw new Error('必须至少保留一名有效的实例所有者')
    }
    target.disabledAt = disabled ? new Date().toISOString() : null
    await writeAccounts(users)
    if (disabled) await removeUserSessions(target.id)
    return target
  })
  await appendAuditEvent({
    actor: auditActorFromUser(actor),
    action: disabled ? 'user.disabled' : 'user.enabled',
    targetType: 'user',
    targetId: updated.id,
    detail: `${updated.username} ${disabled ? '已禁用' : '已启用'}`,
  })
  return toPublicUser(updated)
}

/** 强制下线账号（清理其全部会话）；返回清理的会话数。 */
export async function forceLogoutUser(actor: PublicUser, targetId: string): Promise<number> {
  const { removed, username } = await enqueue(async () => {
    const users = await readAccounts()
    const actorRecord = requireActorRecord(users, actor.id)
    requireAdminActor(actorRecord)
    const target = users.find((item) => item.id === targetId)
    if (!target) throw new Error('用户不存在')
    if (actorRecord.role === 'instance_admin' && target.role === 'instance_owner') {
      throw new Error('实例管理员不能操作实例所有者')
    }
    const count = await removeUserSessions(target.id)
    return { removed: count, username: target.username }
  })
  await appendAuditEvent({
    actor: auditActorFromUser(actor),
    action: 'user.force_logout',
    targetType: 'user',
    targetId,
    detail: `${username}: 清理 ${removed} 个会话`,
  })
  return removed
}

/** 管理员重置账号密码：生成一次性临时密码、清理全部会话，审计不记录密码。 */
export async function resetUserPassword(
  actor: PublicUser,
  targetId: string,
): Promise<{ temporaryPassword: string; username: string }> {
  const temporaryPassword = randomBytes(9).toString('base64url')
  const salt = randomBytes(16).toString('hex')
  const passwordHash = await hashPassword(temporaryPassword, salt)
  const username = await enqueue(async () => {
    const users = await readAccounts()
    const actorRecord = requireActorRecord(users, actor.id)
    requireAdminActor(actorRecord)
    if (targetId === actor.id) throw new Error('不能通过此操作重置自己的密码')
    const target = users.find((item) => item.id === targetId)
    if (!target) throw new Error('用户不存在')
    if (actorRecord.role === 'instance_admin' && target.role === 'instance_owner') {
      throw new Error('实例管理员不能重置实例所有者的密码')
    }
    target.passwordSalt = salt
    target.passwordHash = passwordHash
    await writeAccounts(users)
    await removeUserSessions(target.id)
    return target.username
  })
  await appendAuditEvent({
    actor: auditActorFromUser(actor),
    action: 'user.password_reset',
    targetType: 'user',
    targetId,
    detail: `${username}: 已重置密码并清理全部会话`,
  })
  return { temporaryPassword, username }
}
