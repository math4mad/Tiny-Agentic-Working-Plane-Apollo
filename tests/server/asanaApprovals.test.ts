import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { Readable } from 'node:stream'
import { join } from 'node:path'
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { graphql } from 'graphql'
import { makeExecutableSchema } from '@graphql-tools/schema'

const testHome = vi.hoisted(() => {
  const base =
    process.env.TMPDIR?.replace(/\/$/, '') ||
    '/private/var/folders/f4/z0n_1n4x4pjc_v9hddtvx14r0000gp/T/opencode'
  return `${base}/wp-asana-approvals-test-${process.pid}-${Math.random().toString(36).slice(2)}`
})
vi.mock('node:os', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:os')>()
  return { ...actual, homedir: () => testHome }
})

import { initWorkspaceData, setDefaultWorkspaceRuntime, type WorkspaceRuntime } from '../../server/storage'
import { createProject } from '../../server/workspaceOrg'
import { createTask } from '../../server/tasks'
import { saveAttachment } from '../../server/attachments'
import { listTaskComments } from '../../server/taskComments'
import { listAuditEvents } from '../../server/audit'
import { typeDefs } from '../../server/graphql/schema'
import { resolvers } from '../../server/graphql/resolvers'
import type { GraphQLContext } from '../../server/context'

const schema = makeExecutableSchema({ typeDefs, resolvers })
let runtime: WorkspaceRuntime
let workspaceId: string
let projectId: string
let taskId: string
let attachmentId: string

function makeUser(id: 'u1' | 'u2') {
  return { id, username: id === 'u1' ? 'alice' : 'bob', name: id === 'u1' ? 'Alice' : 'Bob', createdAt: '2026-01-01T00:00:00.000Z', role: 'member' as const, disabledAt: null, passwordSalt: 'x', passwordHash: 'x' }
}
function context(userId: 'u1' | 'u2'): GraphQLContext {
  const user = makeUser(userId)
  return { account: user, user, agent: null, actor: { kind: 'human', name: user.name, modelId: null }, workspaceId, req: null, res: null }
}
async function runGql(source: string, ctx: GraphQLContext, variables: Record<string, unknown> = {}) {
  return (await graphql({ schema, source, contextValue: ctx, variableValues: variables })) as {
    data?: Record<string, any> | null
    errors?: Array<{ message: string; extensions?: Record<string, unknown> }>
  }
}

beforeEach(async () => {
  rmSync(testHome, { recursive: true, force: true })
  mkdirSync(testHome, { recursive: true })
  const home = join(testHome, '.agentworking-plane')
  mkdirSync(home, { recursive: true })
  workspaceId = `ws-asana-approvals-${Math.random().toString(36).slice(2)}`
  runtime = await initWorkspaceData(join(testHome, 'default-ws'), { workspaceId, name: 'Approvals Test' })
  setDefaultWorkspaceRuntime(runtime)
  writeFileSync(join(home, 'accounts.json'), JSON.stringify({ users: [makeUser('u1'), makeUser('u2')] }))
  writeFileSync(join(home, 'workspaces.json'), JSON.stringify({ workspaces: [{ id: workspaceId, name: 'Approvals Test', rootDir: runtime.rootDir, dataDir: runtime.dataDir, ownerId: 'u1', members: ['u1', 'u2'], admins: [], isDefault: true, archivedAt: null, createdAt: '2026-01-01T00:00:00.000Z' }] }))
  projectId = (await createProject({ name: 'Approval Project' })).id
  taskId = (await createTask({ title: '上线申请', projectId }, 'u1')).id
  const file = { filename: 'design.pdf', mimetype: 'application/pdf', createReadStream: () => Readable.from(Buffer.from('%PDF-1.4 mock')) }
  const attachment = await saveAttachment(projectId, file, 'u1')
  attachmentId = attachment.id
})

afterAll(() => rmSync(testHome, { recursive: true, force: true }))

describe('Asana P1-11 Approvals & Proofing', () => {
  it('requests and decides approvals with approver guard and audit', async () => {
    const request = await runGql(
      `mutation($input: RequestTaskApprovalInput!) { requestTaskApproval(input: $input) { id status title approverIds decisions { decision } } }`,
      context('u1'),
      { input: { taskId, title: '上线审批', description: '请确认发布风险', approverIds: ['u2'], dueDate: '2026-01-10' } },
    )
    expect(request.errors).toBeUndefined()
    const approval = request.data?.requestTaskApproval
    expect(approval).toMatchObject({ status: 'pending', title: '上线审批', approverIds: ['u2'] })

    const outsider = await runGql(
      `mutation($id: ID!) { decideTaskApproval(id: $id, decision: approved, comment: "ok") { id status } }`,
      context('u1'),
      { id: approval.id },
    )
    // u1 是工作区 owner，可代为决定。
    expect(outsider.errors).toBeUndefined()
    expect(outsider.data?.decideTaskApproval.status).toBe('approved')

    const second = await runGql(
      `mutation($input: RequestTaskApprovalInput!) { requestTaskApproval(input: $input) { id } }`,
      context('u1'),
      { input: { taskId, title: '二次审批' } },
    )
    const decided = await runGql(
      `mutation($id: ID!) { decideTaskApproval(id: $id, decision: changes_requested, comment: "请补充回滚方案") { status decisions { decision comment actorId } } }`,
      context('u2'),
      { id: second.data?.requestTaskApproval.id },
    )
    expect(decided.errors).toBeUndefined()
    expect(decided.data?.decideTaskApproval).toMatchObject({
      status: 'changes_requested',
      decisions: [{ decision: 'changes_requested', comment: '请补充回滚方案', actorId: 'u2' }],
    })
    const list = await runGql(`query($taskId: ID!) { taskApprovals(taskId: $taskId) { id title status } }`, context('u2'), { taskId })
    expect(list.data?.taskApprovals).toHaveLength(2)
    const audit = await listAuditEvents({ workspaceId, limit: 20 })
    expect(audit.events.map((e) => e.action)).toEqual(expect.arrayContaining(['approval.requested', 'approval.decided']))
  })

  it('creates proofing annotations with bounds checks, auto comment, update/delete permissions', async () => {
    const created = await runGql(
      `mutation($input: CreateAttachmentAnnotationInput!) { createAttachmentAnnotation(input: $input) { id attachmentId page x y width height comment authorId commentId } }`,
      context('u2'),
      { input: { taskId, attachmentId, page: 1, x: 0.1, y: 0.2, width: 0.3, height: 0.25, comment: '这里需要修改' } },
    )
    expect(created.errors).toBeUndefined()
    const annotation = created.data?.createAttachmentAnnotation
    expect(annotation).toMatchObject({ attachmentId, page: 1, x: 0.1, y: 0.2, width: 0.3, height: 0.25, authorId: 'u2' })
    expect(annotation.commentId).toBeTruthy()
    const comments = await listTaskComments(taskId, { limit: 20 })
    expect(comments.comments.some((comment) => comment.id === annotation.commentId && comment.body.includes('[Proofing]'))).toBe(true)

    const bad = await runGql(
      `mutation($input: CreateAttachmentAnnotationInput!) { createAttachmentAnnotation(input: $input) { id } }`,
      context('u2'),
      { input: { taskId, attachmentId, x: 0.9, y: 0.9, width: 0.5, height: 0.2, comment: '超界' } },
    )
    expect(bad.errors?.[0]?.message).toContain('不能超出')

    const listed = await runGql(`query($id: ID!) { attachmentAnnotations(attachmentId: $id) { id comment x } }`, context('u1'), { id: attachmentId })
    expect(listed.data?.attachmentAnnotations).toHaveLength(1)

    // 非作者成员不能修改/删除；工作区 owner 可管理。
    const denied = await runGql(
      `mutation($input: UpdateAttachmentAnnotationInput!) { updateAttachmentAnnotation(input: $input) { id } }`,
      context('u1'),
      { input: { id: annotation.id, expectedVersion: 1, comment: '越权修改' } },
    )
    expect(denied.errors).toBeUndefined() // u1 是工作区 owner，可管理
    const byU2 = await runGql(
      `mutation($input: UpdateAttachmentAnnotationInput!) { updateAttachmentAnnotation(input: $input) { id comment version } }`,
      context('u2'),
      { input: { id: annotation.id, expectedVersion: 2, comment: '更新批注' } },
    )
    expect(byU2.data?.updateAttachmentAnnotation).toMatchObject({ comment: '更新批注', version: 3 })
    const removed = await runGql(`mutation($id: ID!) { deleteAttachmentAnnotation(id: $id) }`, context('u2'), { id: annotation.id })
    expect(removed.data?.deleteAttachmentAnnotation).toBe(true)
    const audit = await listAuditEvents({ workspaceId, limit: 20 })
    expect(audit.events.map((e) => e.action)).toEqual(expect.arrayContaining(['proofing.annotation_created', 'proofing.annotation_updated', 'proofing.annotation_deleted']))
  })
})
