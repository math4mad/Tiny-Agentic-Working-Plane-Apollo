/**
 * 实例治理与 Agent Fleet 服务层测试：
 * - 实例所有者 bootstrap 与注册策略；
 * - 实例角色 / 禁用 / 强制下线 / 重置密码权限矩阵；
 * - 审计日志不含敏感信息；
 * - 跨工作区 Token ownerless 标记与应急吊销；
 * - 工作区成员角色、转让、归档与恢复。
 *
 * 隔离方式：mock `node:os` 的 homedir 到临时目录，并在每个用例前重建默认工作区。
 */
import { mkdirSync, rmSync } from 'node:fs'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { join } from 'node:path'
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const testHome = vi.hoisted(() => {
  const base =
    process.env.TMPDIR?.replace(/\/$/, '') ||
    '/private/var/folders/f4/z0n_1n4x4pjc_v9hddtvx14r0000gp/T/opencode'
  return `${base}/wp-instance-test-${process.pid}-${Math.random().toString(36).slice(2)}`
})

vi.mock('node:os', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:os')>()
  return { ...actual, homedir: () => testHome }
})

import {
  ensureInstanceOwner,
  forceLogoutUser,
  login,
  logout,
  register,
  resetUserPassword,
  resolveUserFromRequest,
  setUserDisabled,
  updateUserRole,
  type PublicUser,
} from '../../server/auth'
import { appendAuditEvent, listAuditEvents, systemAuditActor } from '../../server/audit'
import { createAgentToken, listAgents } from '../../server/agents'
import {
  getInstanceAgentTokens,
  getInstanceAuditLog,
  getInstanceOverview,
  getInstanceUsers,
  getInstanceWorkspaces,
  revokeInstanceAgentToken,
} from '../../server/instance'
import {
  getInstanceSettings,
  updateInstanceSettings,
} from '../../server/instanceSettings'
import {
  initWorkspaceData,
  runWithWorkspace,
  setDefaultWorkspaceRuntime,
  writeTextAtomic,
  type WorkspaceRuntime,
} from '../../server/storage'
import {
  addMemberByUsername,
  createWorkspace,
  initWorkspaceRegistry,
  joinDefaultWorkspace,
  listAllWorkspaces,
  listWorkspacesForUser,
  removeWorkspaceMember,
  resolveRequestWorkspace,
  setWorkspaceArchived,
  transferWorkspaceOwnership,
  updateWorkspaceMemberRole,
} from '../../server/workspaces'

function fakeResponse(): {
  res: ServerResponse
  cookie: () => string | null
} {
  let cookieHeader: string | null = null
  const res = {
    setHeader(name: string, value: unknown) {
      if (name.toLowerCase() === 'set-cookie') {
        const raw = Array.isArray(value) ? String(value[0]) : String(value)
        cookieHeader = raw.split(';')[0] ?? null
      }
    },
  } as unknown as ServerResponse
  return { res, cookie: () => cookieHeader }
}

function requestWithCookie(cookie: string): IncomingMessage {
  return { headers: { cookie } } as unknown as IncomingMessage
}

async function registerUser(username: string, password = 'secret1'): Promise<PublicUser> {
  const { res } = fakeResponse()
  return register({ username, password }, res)
}

let runtime: WorkspaceRuntime

beforeEach(async () => {
  rmSync(testHome, { recursive: true, force: true })
  mkdirSync(testHome, { recursive: true })
  runtime = await initWorkspaceData(join(testHome, 'default-ws'), {
    workspaceId: 'ws-default',
    name: 'Default',
  })
  setDefaultWorkspaceRuntime(runtime)
  await initWorkspaceRegistry()
  delete process.env.WORKING_PLANE_INSTANCE_OWNER
  delete process.env.WORKING_PLANE_AGENT_APPROVED_TOOLS
})

afterEach(() => {
  delete process.env.WORKING_PLANE_INSTANCE_OWNER
  delete process.env.WORKING_PLANE_AGENT_APPROVED_TOOLS
})

afterAll(() => {
  rmSync(testHome, { recursive: true, force: true })
})

describe('instance bootstrap & registration policy', () => {
  it('promotes the first registered account to instance_owner and later ones to member', async () => {
    const alice = await registerUser('alice')
    const bob = await registerUser('bob')
    expect(alice.role).toBe('instance_owner')
    expect(alice.disabledAt).toBeNull()
    expect(bob.role).toBe('member')
  })

  it('promotes the earliest account on migration and honors WORKING_PLANE_INSTANCE_OWNER', async () => {
    const accountsFile = join(testHome, '.agentworking-plane', 'accounts.json')
    await writeTextAtomic(
      accountsFile,
      JSON.stringify({
        users: [
          {
            id: 'u-late',
            username: 'alice',
            name: 'Alice',
            createdAt: '2025-02-01T00:00:00.000Z',
            passwordSalt: 'x',
            passwordHash: 'y',
          },
          {
            id: 'u-early',
            username: 'bob',
            name: 'Bob',
            createdAt: '2025-01-01T00:00:00.000Z',
            passwordSalt: 'x',
            passwordHash: 'y',
          },
        ],
      }),
    )

    const promoted = await ensureInstanceOwner()
    expect(promoted).toEqual(['bob'])
    expect((await getInstanceUsers()).find((u) => u.username === 'bob')?.role).toBe(
      'instance_owner',
    )
    expect((await getInstanceUsers()).find((u) => u.username === 'alice')?.role).toBe('member')
    const audit = await listAuditEvents({ action: 'instance.owner_bootstrapped' })
    expect(audit.total).toBe(1)
    expect(audit.events[0]?.targetId).toBe('bob')

    // 再次调用不会重复提升或重复审计
    expect(await ensureInstanceOwner()).toEqual([])

    process.env.WORKING_PLANE_INSTANCE_OWNER = 'alice'
    expect(await ensureInstanceOwner()).toEqual(['alice'])
    expect((await getInstanceUsers()).find((u) => u.username === 'alice')?.role).toBe(
      'instance_owner',
    )
  })

  it('closes registration and only lets instance owners change settings', async () => {
    const alice = await registerUser('alice')
    const bob = await registerUser('bob')
    expect(await getInstanceSettings()).toEqual({
      registration: 'open',
      autoJoinDefaultWorkspace: true,
    })

    await expect(
      updateInstanceSettings({ registration: 'closed' }, bob),
    ).rejects.toThrow(/实例所有者/)

    const closed = await updateInstanceSettings(
      { registration: 'closed', autoJoinDefaultWorkspace: false },
      alice,
    )
    expect(closed).toEqual({ registration: 'closed', autoJoinDefaultWorkspace: false })
    await expect(registerUser('carol')).rejects.toThrow(/关闭注册/)

    await updateInstanceSettings({ registration: 'open' }, alice)
    const carol = await registerUser('carol')
    expect(carol.role).toBe('member')
  })
})

describe('account governance', () => {
  it('enforces role / disable / force logout / reset password permissions and audits', async () => {
    const alice = await registerUser('alice')
    const bob = await registerUser('bob')
    const carol = await registerUser('carol')

    // bob 登录并持有会话
    const bobLogin = fakeResponse()
    await login({ username: 'bob', password: 'secret1' }, bobLogin.res)
    const bobCookie = bobLogin.cookie()
    expect(bobCookie).not.toBeNull()
    expect(await resolveUserFromRequest(requestWithCookie(bobCookie ?? ''))).not.toBeNull()

    // 普通成员不能修改角色 / 禁用
    await expect(updateUserRole(bob, carol.id, 'instance_admin')).rejects.toThrow(/实例所有者/)
    await expect(setUserDisabled(bob, carol.id, true)).rejects.toThrow(/实例管理员权限/)

    // 所有者不能修改自己的角色 / 禁用自己
    await expect(updateUserRole(alice, alice.id, 'member')).rejects.toThrow(/自己/)
    await expect(setUserDisabled(alice, alice.id, true)).rejects.toThrow(/自己/)

    // 提升 bob 为实例管理员
    const promoted = await updateUserRole(alice, bob.id, 'instance_admin')
    expect(promoted.role).toBe('instance_admin')

    // 管理员不能修改角色、不能操作实例所有者、不能修改实例设置
    await expect(updateUserRole(bob, carol.id, 'instance_admin')).rejects.toThrow(/实例所有者/)
    await expect(setUserDisabled(bob, alice.id, true)).rejects.toThrow(/实例所有者/)
    await expect(forceLogoutUser(bob, alice.id)).rejects.toThrow(/实例所有者/)
    await expect(resetUserPassword(bob, alice.id)).rejects.toThrow(/实例所有者/)
    await expect(
      updateInstanceSettings({ registration: 'closed' }, bob),
    ).rejects.toThrow(/实例所有者/)

    // 管理员可以禁用普通成员，禁用后旧会话立即失效且无法登录
    const disabled = await setUserDisabled(alice, bob.id, true)
    expect(disabled.disabledAt).not.toBeNull()
    expect(await resolveUserFromRequest(requestWithCookie(bobCookie ?? ''))).toBeNull()
    await expect(login({ username: 'bob', password: 'secret1' }, fakeResponse().res)).rejects.toThrow(
      /禁用/,
    )
    await setUserDisabled(alice, bob.id, false)

    // 重新登录后由管理员重置密码：旧密码和旧会话失效，临时密码可登录
    const bobLogin2 = fakeResponse()
    await login({ username: 'bob', password: 'secret1' }, bobLogin2.res)
    const reset = await resetUserPassword(alice, bob.id)
    expect(reset.username).toBe('bob')
    expect(reset.temporaryPassword.length).toBeGreaterThanOrEqual(8)
    expect(await resolveUserFromRequest(requestWithCookie(bobLogin2.cookie() ?? ''))).toBeNull()
    await expect(login({ username: 'bob', password: 'secret1' }, fakeResponse().res)).rejects.toThrow(
      /用户名或密码错误/,
    )
    const loginWithTemp = fakeResponse()
    const loggedIn = await login(
      { username: 'bob', password: reset.temporaryPassword },
      loginWithTemp.res,
    )
    expect(loggedIn.id).toBe(bob.id)

    // 强制下线清理会话
    const removed = await forceLogoutUser(alice, bob.id)
    expect(removed).toBeGreaterThanOrEqual(1)
    expect(await resolveUserFromRequest(requestWithCookie(loginWithTemp.cookie() ?? ''))).toBeNull()

    // 审计不包含临时密码
    const audit = await listAuditEvents({})
    const serialized = JSON.stringify(audit.events)
    expect(serialized).not.toContain(reset.temporaryPassword)
    expect(serialized).not.toContain('secret1')
    expect(audit.events.some((event) => event.action === 'user.password_reset')).toBe(true)
    expect(audit.events.some((event) => event.action === 'user.disabled')).toBe(true)
  })

  it('logs out a session and prevents reuse', async () => {
    await registerUser('alice')
    const aliceLogin = fakeResponse()
    await login({ username: 'alice', password: 'secret1' }, aliceLogin.res)
    const cookie = aliceLogin.cookie() ?? ''
    expect(await resolveUserFromRequest(requestWithCookie(cookie))).not.toBeNull()
    await logout(requestWithCookie(cookie), fakeResponse().res)
    expect(await resolveUserFromRequest(requestWithCookie(cookie))).toBeNull()
  })
})

describe('instance overview & agent fleet', () => {
  it('aggregates metadata, marks ownerless tokens and allows emergency revocation', async () => {
    const alice = await registerUser('alice')
    const bob = await registerUser('bob')
    await joinDefaultWorkspace(alice.id)
    await joinDefaultWorkspace(bob.id)

    const { token, agent } = await createAgentToken(
      { name: 'bob-bot', scopes: ['TASKS_READ'] },
      bob.id,
    )
    expect(token.startsWith('wp_agent_')).toBe(true)
    expect(agent.lastUsedAt).toBeNull()

    let overview = await getInstanceOverview()
    expect(overview.totalUsers).toBe(2)
    expect(overview.activeUsers).toBe(2)
    expect(overview.disabledUsers).toBe(0)
    expect(overview.instanceOwnerCount).toBe(1)
    expect(overview.totalWorkspaces).toBe(1)
    expect(overview.totalAgentTokens).toBe(1)
    expect(overview.ownerlessAgentTokens).toBe(0)
    expect(overview.registration).toBe('open')
    expect(overview.autoJoinDefaultWorkspace).toBe(true)

    const tokens = await getInstanceAgentTokens()
    expect(tokens).toHaveLength(1)
    expect(tokens[0]?.ownerless).toBe(false)
    expect(tokens[0]?.createdByName).toBe('bob')
    expect(tokens[0]?.workspaceId).toBe(runtime.workspaceId)

    // 创建人被禁用后 Token 标记为 ownerless，但不会自动删除
    await setUserDisabled(alice, bob.id, true)
    overview = await getInstanceOverview()
    expect(overview.disabledUsers).toBe(1)
    expect(overview.activeUsers).toBe(1)
    expect(overview.ownerlessAgentTokens).toBe(1)
    const ownerless = await getInstanceAgentTokens()
    expect(ownerless[0]?.ownerless).toBe(true)
    expect(await listAgents()).toHaveLength(1)

    const users = await getInstanceUsers()
    expect(users.find((u) => u.id === bob.id)?.disabledAt).not.toBeNull()
    expect(users.find((u) => u.id === bob.id)?.agentTokenCount).toBe(1)

    const workspaces = await getInstanceWorkspaces()
    expect(workspaces[0]?.memberCount).toBe(2)
    expect(workspaces[0]?.agentTokenCount).toBe(1)

    // 普通成员不能应急吊销；实例所有者可以，且审计不包含 Token 明文
    await expect(revokeInstanceAgentToken(bob, agent.id)).rejects.toThrow(/实例管理员权限/)
    expect(await revokeInstanceAgentToken(alice, agent.id)).toBe(true)
    expect(await revokeInstanceAgentToken(alice, agent.id)).toBe(false)
    const audit = await getInstanceAuditLog({ action: 'agent_token.revoked_admin' })
    expect(audit.total).toBe(1)
    expect(audit.events[0]?.workspaceId).toBe(runtime.workspaceId)
    expect(JSON.stringify(audit.events)).not.toContain(token)
    expect(await getInstanceAgentTokens()).toHaveLength(0)
  })

  it('audit log supports filtering, pagination and ordering', async () => {
    await appendAuditEvent({
      actor: systemAuditActor('test'),
      action: 'test.first',
      targetType: 'x',
      targetId: '1',
      workspaceId: 'ws-a',
    })
    await appendAuditEvent({
      actor: systemAuditActor('test'),
      action: 'test.second',
      targetType: 'x',
      targetId: '2',
      workspaceId: 'ws-b',
    })
    const page = await getInstanceAuditLog({ limit: 1, offset: 0 })
    expect(page.total).toBe(2)
    expect(page.events).toHaveLength(1)
    expect(page.events[0]?.action).toBe('test.second')
    const filtered = await getInstanceAuditLog({ workspaceId: 'ws-a' })
    expect(filtered.total).toBe(1)
    expect(filtered.events[0]?.targetId).toBe('1')
  })
})

describe('workspace membership governance', () => {
  it('handles member roles, removal, ownership transfer, archive and restore', async () => {
    const alice = await registerUser('alice')
    const bob = await registerUser('bob')
    const carol = await registerUser('carol')
    const dave = await registerUser('dave')

    const workspace = await createWorkspace({ name: 'Team' }, alice.id)
    expect(workspace.ownerId).toBe(alice.id)
    expect(workspace.members).toEqual([alice.id])

    // 非成员 / 普通成员不能添加成员
    await expect(addMemberByUsername(workspace.id, bob.id, carol.id)).rejects.toThrow(/所有者或管理员/)
    await addMemberByUsername(workspace.id, alice.id, bob.id)
    await addMemberByUsername(workspace.id, alice.id, carol.id)
    await addMemberByUsername(workspace.id, alice.id, dave.id)

    // 只有所有者能调整成员角色
    await expect(updateWorkspaceMemberRole(workspace.id, bob.id, carol.id, 'admin')).rejects.toThrow(
      /所有者/,
    )
    const withAdmin = await updateWorkspaceMemberRole(workspace.id, alice.id, bob.id, 'admin')
    expect(withAdmin.admins).toEqual([bob.id])
    await expect(updateWorkspaceMemberRole(workspace.id, alice.id, alice.id, 'member')).rejects.toThrow(
      /所有者/,
    )

    // 管理员不能移除所有者 / 其他管理员，但可以移除普通成员
    await expect(removeWorkspaceMember(workspace.id, bob.id, alice.id)).rejects.toThrow(/所有者/)
    await updateWorkspaceMemberRole(workspace.id, alice.id, carol.id, 'admin')
    await expect(removeWorkspaceMember(workspace.id, bob.id, carol.id)).rejects.toThrow(/其他管理员/)
    const afterRemoval = await removeWorkspaceMember(workspace.id, bob.id, dave.id)
    expect(afterRemoval.members).not.toContain(dave.id)
    expect(afterRemoval.admins).not.toContain(dave.id)

    // 所有权转让：新所有者必须是成员；转让后原所有者降为成员
    await expect(transferWorkspaceOwnership(workspace.id, bob.id, carol.id)).rejects.toThrow(
      /所有者/,
    )
    await expect(transferWorkspaceOwnership(workspace.id, alice.id, dave.id)).rejects.toThrow(
      /成员/,
    )
    const transferred = await transferWorkspaceOwnership(workspace.id, alice.id, bob.id)
    expect(transferred.ownerId).toBe(bob.id)
    expect(transferred.admins).not.toContain(bob.id)

    // 默认工作区不能归档
    await expect(
      setWorkspaceArchived(runtime.workspaceId, { id: alice.id, isInstanceAdmin: false }, true),
    ).rejects.toThrow(/默认工作区/)

    // 非所有者不能归档；所有者归档后不出现在普通列表，也不能再选择为请求工作区
    await expect(
      setWorkspaceArchived(workspace.id, { id: alice.id, isInstanceAdmin: false }, true),
    ).rejects.toThrow(/所有者/)
    await setWorkspaceArchived(workspace.id, { id: bob.id, isInstanceAdmin: false }, true)
    expect((await listWorkspacesForUser(bob.id)).map((w) => w.id)).not.toContain(workspace.id)
    expect(
      (await listWorkspacesForUser(bob.id, { includeArchived: true })).map((w) => w.id),
    ).toContain(workspace.id)
    const archivedRequest = {
      headers: { 'x-working-plane-workspace': workspace.id },
    } as unknown as IncomingMessage
    expect((await resolveRequestWorkspace(archivedRequest)).workspaceId).toBe(runtime.workspaceId)
    await expect(addMemberByUsername(workspace.id, bob.id, dave.id)).rejects.toThrow(/已归档/)

    // 归档状态可由实例管理员恢复
    await expect(
      setWorkspaceArchived(workspace.id, { id: carol.id, isInstanceAdmin: false }, false),
    ).rejects.toThrow(/所有者/)
    const restored = await setWorkspaceArchived(
      workspace.id,
      { id: 'instance-admin', isInstanceAdmin: true },
      false,
    )
    expect(restored.archivedAt).toBeNull()
    expect((await listAllWorkspaces()).find((w) => w.id === workspace.id)?.archivedAt).toBeNull()
  })

  it('isolates workspace data context for runtime operations', async () => {
    const alice = await registerUser('alice')
    await joinDefaultWorkspace(alice.id)
    const workspace = await createWorkspace({ name: 'Second' }, alice.id)
    const secondRuntime: WorkspaceRuntime = {
      workspaceId: workspace.id,
      name: workspace.name,
      rootDir: workspace.rootDir,
      dataDir: workspace.dataDir,
    }
    const token = await runWithWorkspace(secondRuntime, () =>
      createAgentToken({ name: 'second-bot', scopes: ['TASKS_READ'] }, alice.id),
    )
    expect(token.agent.name).toBe('second-bot')
    expect(await listAgents()).toHaveLength(0)
    const secondAgents = await runWithWorkspace(secondRuntime, () => listAgents())
    expect(secondAgents).toHaveLength(1)
  })
})
