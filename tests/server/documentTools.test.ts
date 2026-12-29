import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { graphql } from 'graphql'
import { makeExecutableSchema } from '@graphql-tools/schema'

const testHome = vi.hoisted(() => {
  const base =
    process.env.TMPDIR?.replace(/\/$/, '') ||
    '/private/var/folders/f4/z0n_1n4x4pjc_v9hddtvx14r0000gp/T/opencode'
  return `${base}/wp-doc-tools-test-${process.pid}-${Math.random().toString(36).slice(2)}`
})
vi.mock('node:os', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:os')>()
  return { ...actual, homedir: () => testHome }
})

import {
  initWorkspaceData,
  setDefaultWorkspaceRuntime,
  type WorkspaceRuntime,
} from '../../server/storage'
import { createProject } from '../../server/workspaceOrg'
import { createDocument, updateDocument } from '../../server/documents'
import { listAuditEvents } from '../../server/audit'
import { typeDefs } from '../../server/graphql/schema'
import { resolvers } from '../../server/graphql/resolvers'
import type { GraphQLContext } from '../../server/context'

const schema = makeExecutableSchema({ typeDefs, resolvers })

let runtime: WorkspaceRuntime
let workspaceId: string
let projectId: string
let docId: string
let privateDocId: string

function userContext(userId: 'u1' | 'u2'): GraphQLContext {
  const user =
    userId === 'u1'
      ? {
          id: 'u1',
          username: 'alice',
          name: 'Alice',
          createdAt: '2026-01-01T00:00:00.000Z',
          role: 'member' as const,
          disabledAt: null,
        }
      : {
          id: 'u2',
          username: 'bob',
          name: 'Bob',
          createdAt: '2026-01-01T00:00:00.000Z',
          role: 'member' as const,
          disabledAt: null,
        }
  return {
    account: user,
    user,
    agent: null,
    actor: { kind: 'human', name: user.name, modelId: null },
    workspaceId,
    req: null,
    res: null,
  }
}

async function runGql(
  source: string,
  context: GraphQLContext,
  variables: Record<string, unknown> = {},
) {
  const result = await graphql({ schema, source, contextValue: context, variableValues: variables })
  return result as {
    data?: Record<string, any> | null
    errors?: Array<{ message: string; extensions?: Record<string, unknown> }>
  }
}

const diffQuery = `
  query($documentId: ID!, $fromVersion: Int!, $toVersion: Int!) {
    documentDiff(documentId: $documentId, fromVersion: $fromVersion, toVersion: $toVersion) {
      documentId fromVersion toVersion additions deletions unchanged
      lines { type oldLine newLine text }
    }
  }
`
const exportQuery = `
  query($documentId: ID!, $format: DocumentExportFormat!) {
    documentExport(documentId: $documentId, format: $format) {
      documentId format filename contentType content
    }
  }
`
const versionsQuery = `
  query($documentId: ID!) {
    documentVersions(documentId: $documentId) { version title body }
  }
`
const restoreMutation = `
  mutation($documentId: ID!, $version: Int!, $expectedVersion: Int) {
    restoreDocumentVersion(documentId: $documentId, version: $version, expectedVersion: $expectedVersion) {
      id title body version
    }
  }
`

beforeEach(async () => {
  rmSync(testHome, { recursive: true, force: true })
  mkdirSync(testHome, { recursive: true })
  const home = join(testHome, '.agentworking-plane')
  mkdirSync(home, { recursive: true })
  workspaceId = `ws-doc-${Math.random().toString(36).slice(2)}`
  runtime = await initWorkspaceData(join(testHome, 'default-ws'), {
    workspaceId,
    name: 'Doc Tools Test',
  })
  setDefaultWorkspaceRuntime(runtime)
  const users = ['u1', 'u2'].map((id) => ({
    id,
    username: id,
    name: id === 'u1' ? 'Alice' : 'Bob',
    passwordSalt: 'x',
    passwordHash: 'x',
    role: 'member',
    disabledAt: null,
    createdAt: '2026-01-01T00:00:00.000Z',
  }))
  writeFileSync(join(home, 'accounts.json'), JSON.stringify({ users }))
  writeFileSync(
    join(home, 'workspaces.json'),
    JSON.stringify({
      workspaces: [
        {
          id: workspaceId,
          name: 'Doc Tools Test',
          rootDir: runtime.rootDir,
          dataDir: runtime.dataDir,
          ownerId: 'u1',
          members: ['u1', 'u2'],
          admins: [],
          isDefault: true,
          archivedAt: null,
          createdAt: '2026-01-01T00:00:00.000Z',
        },
      ],
    }),
  )
  projectId = (await createProject({ name: 'Doc Project' })).id
  const created = await createDocument(
    { scope: 'project', projectId, title: 'Design', body: '# V1\n\nold line\nshared' },
    'u1',
  )
  docId = created.id
  const v2 = await updateDocument(
    docId,
    { title: 'Design v2', body: '# V2\n\nnew line\nshared\n<script>alert(1)</script>', expectedVersion: 1 },
    'u1',
  )
  await updateDocument(
    docId,
    { title: 'Design v3', body: '# V3\n\nlatest', expectedVersion: v2.version },
    'u1',
  )
  privateDocId = (
    await createDocument(
      { scope: 'project', projectId, title: 'Private', body: 'secret', visibility: 'private', visibleUserIds: ['u1'] },
      'u1',
    )
  ).id
})

afterAll(() => {
  rmSync(testHome, { recursive: true, force: true })
})

describe('Documents diff / restore / export (Plane P2-1a)', () => {
  it('returns version diff, restores version as a new snapshot and writes audit', async () => {
    const owner = userContext('u1')
    const diff = await runGql(diffQuery, owner, { documentId: docId, fromVersion: 1, toVersion: 2 })
    expect(diff.errors).toBeUndefined()
    expect(diff.data?.documentDiff).toMatchObject({
      documentId: docId,
      fromVersion: 1,
      toVersion: 2,
      additions: 3,
      deletions: 2,
    })
    const lines = diff.data?.documentDiff.lines as Array<{ type: string; text: string }>
    expect(lines).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ type: 'removed', text: 'old line' }),
        expect.objectContaining({ type: 'added', text: 'new line' }),
        expect.objectContaining({ type: 'added', text: '<script>alert(1)</script>' }),
      ]),
    )
    const missingVersion = await runGql(diffQuery, owner, {
      documentId: docId,
      fromVersion: 1,
      toVersion: 99,
    })
    expect(missingVersion.errors?.[0]?.message).toContain('不存在')

    const restored = await runGql(restoreMutation, owner, {
      documentId: docId,
      version: 1,
      expectedVersion: 3,
    })
    expect(restored.errors).toBeUndefined()
    expect(restored.data?.restoreDocumentVersion).toMatchObject({
      id: docId,
      title: 'Design',
      body: '# V1\n\nold line\nshared',
      version: 4,
    })
    const versions = await runGql(versionsQuery, owner, { documentId: docId })
    expect(versions.data?.documentVersions.map((v: any) => v.version)).toEqual([4, 3, 2, 1])
    const stale = await runGql(restoreMutation, owner, {
      documentId: docId,
      version: 1,
      expectedVersion: 3,
    })
    expect(stale.errors?.[0]?.message).toContain('版本冲突')

    const audit = await listAuditEvents({ workspaceId, limit: 50 })
    expect(audit.events.map((e) => e.action)).toContain('document.version_restored')
    const restoreAudit = audit.events.find((e) => e.action === 'document.version_restored')
    expect(restoreAudit?.detail).toContain('restoredFrom=v1')
    expect(restoreAudit?.detail).toContain('newVersion=v4')
  })

  it('exports Markdown / safe HTML, enforces visibility and audits export', async () => {
    const owner = userContext('u1')
    const member = userContext('u2')

    const md = await runGql(exportQuery, owner, { documentId: docId, format: 'markdown' })
    expect(md.errors).toBeUndefined()
    expect(md.data?.documentExport).toMatchObject({
      documentId: docId,
      format: 'markdown',
      filename: 'Design-v3-v3.md',
      contentType: 'text/markdown; charset=utf-8',
    })
    expect(md.data?.documentExport.content).toContain('# Design v3')
    expect(md.data?.documentExport.content).toContain('> 版本：v3')

    const html = await runGql(exportQuery, owner, { documentId: docId, format: 'html' })
    expect(html.errors).toBeUndefined()
    expect(html.data?.documentExport).toMatchObject({
      format: 'html',
      filename: 'Design-v3-v3.html',
      contentType: 'text/html; charset=utf-8',
    })
    expect(html.data?.documentExport.content).toContain('<h1>Design v3</h1>')
    // 当前版本 v3 正文不含 script；历史 v2 的 script 也应被安全转义（导出当前不含历史正文）。
    expect(html.data?.documentExport.content).not.toContain('<script>alert(1)</script>')

    // private 文档：其他成员不可 diff / 导出 / 恢复。
    const privateExport = await runGql(exportQuery, member, { documentId: privateDocId, format: 'markdown' })
    expect(privateExport.errors?.[0]?.extensions?.code).toBe('FORBIDDEN')
    const privateDiff = await runGql(diffQuery, member, {
      documentId: privateDocId,
      fromVersion: 1,
      toVersion: 1,
    })
    expect(privateDiff.errors?.[0]?.extensions?.code).toBe('FORBIDDEN')
    const privateRestore = await runGql(restoreMutation, member, {
      documentId: privateDocId,
      version: 1,
    })
    expect(privateRestore.errors?.[0]?.extensions?.code).toBe('FORBIDDEN')

    const audit = await listAuditEvents({ workspaceId, limit: 50 })
    const exportActions = audit.events.filter((e) => e.action === 'document.exported')
    expect(exportActions.length).toBe(2)
    expect(exportActions.some((e) => e.detail?.includes('format=html'))).toBe(true)
    expect(exportActions.every((e) => e.projectId === projectId)).toBe(true)
  })
})
