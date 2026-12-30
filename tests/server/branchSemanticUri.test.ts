import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { graphql } from 'graphql'
import { makeExecutableSchema } from '@graphql-tools/schema'

const testHome = vi.hoisted(() => {
  const base = process.env.TMPDIR?.replace(/\/$/, '') || '/private/var/folders/f4/z0n_1n4x4pjc_v9hddtvx14r0000gp/T/opencode'
  return `${base}/wp-branch-uri-test-${process.pid}-${Math.random().toString(36).slice(2)}`
})
vi.mock('node:os', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:os')>()
  return { ...actual, homedir: () => testHome }
})
import { initWorkspaceData, setDefaultWorkspaceRuntime, type WorkspaceRuntime } from '../../server/storage'
import { createProject } from '../../server/workspaceOrg'
import { createProjectBranch } from '../../server/projectBranches'
import { createTask } from '../../server/tasks'
import { rebuildLinksIndex } from '../../server/contextLinks'
import {
  activityEntityUri,
  branchProjectUri,
  branchTaskUri,
  normalizeWorkingPlaneUri,
  parseWorkingPlaneUri,
  projectTaskUri,
  taskEntityUri,
} from '../../src/domain/workingPlaneUri'
import { typeDefs } from '../../server/graphql/schema'
import { resolvers } from '../../server/graphql/resolvers'
import type { GraphQLContext } from '../../server/context'

const schema = makeExecutableSchema({ typeDefs, resolvers })
let runtime: WorkspaceRuntime
let workspaceId: string
let mainProjectId: string
let branchProjectId: string
let branchTaskId: string
let mainTaskId: string
let memoId: string

function makeUser() {
  return { id: 'u1', username: 'alice', name: 'Alice', createdAt: '2026-01-01T00:00:00.000Z', role: 'member' as const, disabledAt: null, passwordSalt: 'x', passwordHash: 'x' }
}
function context(): GraphQLContext {
  const user = makeUser()
  return { account: user, user, agent: null, actor: { kind: 'human', name: user.name, modelId: null }, workspaceId, req: null, res: null }
}
async function runGql(source: string, variables: Record<string, unknown> = {}) {
  return (await graphql({ schema, source, contextValue: context(), variableValues: variables })) as {
    data?: Record<string, any> | null
    errors?: Array<{ message: string; extensions?: Record<string, unknown> }>
  }
}

beforeEach(async () => {
  rmSync(testHome, { recursive: true, force: true })
  mkdirSync(testHome, { recursive: true })
  const home = join(testHome, '.agentworking-plane')
  mkdirSync(home, { recursive: true })
  workspaceId = `ws-branch-uri-${Math.random().toString(36).slice(2)}`
  runtime = await initWorkspaceData(join(testHome, 'default-ws'), { workspaceId, name: 'Branch URI Test' })
  setDefaultWorkspaceRuntime(runtime)
  writeFileSync(join(home, 'accounts.json'), JSON.stringify({ users: [makeUser()] }))
  writeFileSync(join(home, 'workspaces.json'), JSON.stringify({ workspaces: [{ id: workspaceId, name: 'Branch URI Test', rootDir: runtime.rootDir, dataDir: runtime.dataDir, ownerId: 'u1', members: ['u1'], admins: [], isDefault: true, archivedAt: null, createdAt: '2026-01-01T00:00:00.000Z' }] }))
  mainProjectId = (await createProject({ name: 'Main' })).id
  branchProjectId = (await createProjectBranch({ projectId: mainProjectId, name: 'feature/Asana', copyTasks: false }, 'u1')).id
  branchTaskId = (await createTask({ title: 'Branch task', projectId: branchProjectId }, 'u1')).id
  mainTaskId = (await createTask({ title: 'Main task', projectId: mainProjectId }, 'u1')).id
  const memo = await runGql(`mutation($input: MemoCreateInput!) { createMemo(input: $input) { id } }`, { input: { taskId: branchTaskId, title: 'M', body: 'memo body' } })
  memoId = memo.data?.createMemo.id
})

afterAll(() => rmSync(testHome, { recursive: true, force: true }))

describe('Project Branch semantic URI', () => {
  it('parses/formats branch project, task and activity URIs with legacy compatibility', () => {
    const ws = 'ws-test'
    const bp = branchProjectUri(ws, 'main1', 'branch1')
    expect(bp).toBe('workingplane://workspace/ws-test/project/main1/branch/branch1')
    expect(parseWorkingPlaneUri(bp)).toEqual({ workspaceId: ws, kind: 'project', id: 'branch1', mainProjectId: 'main1', branchId: 'branch1' })
    expect(normalizeWorkingPlaneUri(bp)).toBe(bp)

    const bt = branchTaskUri(ws, 'main1', 'branch1', 'task1')
    expect(bt).toBe('workingplane://workspace/ws-test/project/main1/branch/branch1/task/task1')
    expect(parseWorkingPlaneUri(bt)).toMatchObject({ kind: 'task', id: 'task1', mainProjectId: 'main1', branchId: 'branch1' })
    expect(normalizeWorkingPlaneUri(bt)).toBe(bt)

    const ba = activityEntityUri(ws, 'task1', 'memo', 'memo1', { mainProjectId: 'main1', branchId: 'branch1' })
    expect(ba).toBe('workingplane://workspace/ws-test/project/main1/branch/branch1/task/task1/memo/memo1')
    expect(parseWorkingPlaneUri(ba)).toMatchObject({ kind: 'activity', taskId: 'task1', activityKind: 'memo', id: 'memo1', mainProjectId: 'main1', branchId: 'branch1' })

    const mt = projectTaskUri(ws, 'main1', 'task2')
    expect(parseWorkingPlaneUri(mt)).toMatchObject({ kind: 'task', id: 'task2', mainProjectId: 'main1' })
    expect(normalizeWorkingPlaneUri(mt)).toBe(mt)

    const legacy = taskEntityUri(ws, 'task2')
    expect(parseWorkingPlaneUri(legacy)).toEqual({ workspaceId: ws, kind: 'task', id: 'task2' })
    expect(normalizeWorkingPlaneUri(legacy)).toBe(legacy)
    // legacy 分支项目 id 路径仍可解析（兼容旧链接）。
    expect(parseWorkingPlaneUri(`workingplane://workspace/${ws}/project/branch1`)).toEqual({ workspaceId: ws, kind: 'project', id: 'branch1' })
    expect(parseWorkingPlaneUri(`workingplane://workspace/${ws}/project/main1/branch/branch1/unknown/x`)).toBeNull()
  })

  it('GraphQL Project/Task uri, resolveEntity and contextLinks use semantic branch URIs', async () => {
    const expectedBranchProject = branchProjectUri(workspaceId, mainProjectId, branchProjectId)
    const expectedBranchTask = branchTaskUri(workspaceId, mainProjectId, branchProjectId, branchTaskId)
    const expectedActivity = activityEntityUri(workspaceId, branchTaskId, 'memo', memoId, { mainProjectId, branchId: branchProjectId })

    const orgResult = await runGql(`{ workspaceOrg { projects { id uri } } }`)
    const projects = orgResult.data?.workspaceOrg.projects as Array<{ id: string; uri: string }>
    expect(projects.find((p) => p.id === branchProjectId)?.uri).toBe(expectedBranchProject)
    expect(projects.find((p) => p.id === mainProjectId)?.uri).toBe(`workingplane://workspace/${workspaceId}/project/${mainProjectId}`)

    const taskResult = await runGql(`query($id: ID!) { task(id: $id) { id uri } }`, { id: branchTaskId })
    expect(taskResult.data?.task.uri).toBe(expectedBranchTask)
    const mainTask = await runGql(`query($id: ID!) { task(id: $id) { id uri } }`, { id: mainTaskId })
    expect(mainTask.data?.task.uri).toBe(taskEntityUri(workspaceId, mainTaskId))

    const resolved = await runGql(
      `query($uri: String!) { resolveEntity(uri: $uri) { uri kind id title webPath projectBranch { name gitBranch mainProjectId branchId } } }`,
      { uri: expectedBranchTask },
    )
    expect(resolved.errors).toBeUndefined()
    expect(resolved.data?.resolveEntity).toMatchObject({
      uri: expectedBranchTask,
      kind: 'task',
      id: branchTaskId,
      title: 'Branch task',
      projectBranch: { name: 'feature/Asana', gitBranch: 'feature/Asana', mainProjectId, branchId: branchProjectId },
    })
    expect(resolved.data?.resolveEntity.webPath).toContain(`/projects/${branchProjectId}`)

    const resolvedActivity = await runGql(`query($uri: String!) { resolveEntity(uri: $uri) { kind id projectBranch { branchId } } }`, { uri: expectedActivity })
    expect(resolvedActivity.data?.resolveEntity).toMatchObject({ kind: 'activity', id: memoId, projectBranch: { branchId: branchProjectId } })

    // legacy URI still resolves with projectBranch.
    const legacyResolved = await runGql(`query($uri: String!) { resolveEntity(uri: $uri) { id projectBranch { branchId } } }`, { uri: taskEntityUri(workspaceId, branchTaskId) })
    expect(legacyResolved.data?.resolveEntity).toMatchObject({ id: branchTaskId, projectBranch: { branchId: branchProjectId } })

    await rebuildLinksIndex()
    const links = await runGql(
      `query($uri: String!) { entityLinks(uri: $uri) { source { uri kind } target { uri kind } } }`,
      { uri: expectedBranchTask },
    )
    const taskToProject = links.data?.entityLinks.find((link: any) => link.target.kind === 'project')
    expect(taskToProject.source.uri).toBe(expectedBranchTask)
    expect(taskToProject.target.uri).toBe(expectedBranchProject)
  })
})
