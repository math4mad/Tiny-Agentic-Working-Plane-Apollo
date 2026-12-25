/**
 * 最小多用户鉴权：用户名 + 密码（scrypt 哈希）+ HTTP-only Cookie 会话。
 *
 * 账号为服务端全局账号，保存在服务端私有目录 `~/.agentworking-plane/`；
 * 工作区成员关系由 `workspaces.ts` 管理（一个用户可加入多个工作区）。
 */
import { randomBytes, scrypt as scryptCallback, timingSafeEqual, createHash } from 'node:crypto'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { enqueue, readJsonOrNull, writeTextAtomic } from './storage'

const scrypt = promisify(scryptCallback)

const AUTH_DIR = join(homedir(), '.agentworking-plane')
const ACCOUNTS_FILE = join(AUTH_DIR, 'accounts.json')
const SESSIONS_FILE = join(AUTH_DIR, 'sessions.json')

export const SESSION_COOKIE = 'wp_session'
const SESSION_TTL_SECONDS = 7 * 24 * 60 * 60
const SESSION_TTL_MS = SESSION_TTL_SECONDS * 1000

/** 对外暴露的用户信息（不含密码哈希）。 */
export interface PublicUser {
  id: string
  username: string
  name: string
  createdAt: string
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
  return parsed.users.filter(
    (item): item is UserRecord =>
      typeof item === 'object' &&
      item !== null &&
      typeof item.id === 'string' &&
      typeof item.username === 'string' &&
      typeof item.passwordHash === 'string' &&
      typeof item.passwordSalt === 'string',
  )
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

/** 根据请求 Cookie 解析当前登录用户；未登录或会话过期返回 null。 */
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
  return user ? toPublicUser(user) : null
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
  const now = new Date()
  const session: SessionRecord = {
    tokenHash: sha256(token),
    userId: user.id,
    createdAt: now.toISOString(),
    expiresAt: new Date(now.getTime() + SESSION_TTL_MS).toISOString(),
  }
  const sessions = await readSessions()
  const alive = sessions.filter((item) => Date.parse(item.expiresAt) > Date.now())
  alive.push(session)
  await writeSessions(alive)
  setSessionCookie(res, token, SESSION_TTL_SECONDS)
}

/** 注册新用户并自动登录。 */
export async function register(
  input: { username: string; password: string; name?: string | null },
  res: ServerResponse,
): Promise<PublicUser> {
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

    const record: UserRecord = {
      id: crypto.randomUUID(),
      username,
      name,
      createdAt: new Date().toISOString(),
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
