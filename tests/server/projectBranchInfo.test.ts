import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { graphql } from 'graphql'
import { makeExecutableSchema } from '@graphql-tools/schema'

const testHome = vi.hoisted(() => {
  const base = process.env.TMPDIR?.replace(/\/$/, '') || '/private/var/folders/f4/z0n_1n4x4pjc_v9hddtvx14r0000gp/T/opencode'
  return `${base}/wp-branch-info-test-${process.pid}-${Math.random().toString(36).slice(2)}`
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
import { activityEntityUri, branchTaskUri, projectUri, taskEntityUri } from '../../src/domain/workingPlaneUri'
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

const BRANCH_FIELDS = `projectBranch { projectId mainProjectId branchId name slug status gitBranch }`
const RESOLVE_QUERY = `query($uri: String!) { resolveEntity(uri: $uri) { uri kind id title webPath ${BRANCH_FIELDS} } }`

beforeEach(async () => {
  rmSync(testHome, { recursive: true, force: true })
  mkdirSync(testHome, { recursive: true })
  const home = join(testHome, '.agentworking-plane')
  mkdirSync(home, { recursive: true })
  workspaceId = `ws-branch-info-${Math.random().toString(36).slice(2)}`
  runtime = await initWorkspaceData(join(testHome, 'default-ws'), { workspaceId, name: 'Branch Info Test' })
  setDefaultWorkspaceRuntime(runtime)
  writeFileSync(join(home, 'accounts.json'), JSON.stringify({ users: [makeUser()] }))
  writeFileSync(join(home, 'workspaces.json'), JSON.stringify({ workspaces: [{ id: workspaceId, name: 'Branch Info Test', rootDir: runtime.rootDir, dataDir: runtime.dataDir, ownerId: 'u1', members: ['u1'], admins: [], isDefault: true, archivedAt: null, createdAt: '2026-01-01T00:00:00.000Z' }] }))
  mainProjectId = (await createProject({ name: 'Main' })).id
  const branch = await createProjectBranch({ projectId: mainProjectId, name: 'feature/Asana', copyTasks: false }, 'u1')
  branchProjectId = branch.id
  branchTaskId = (await createTask({ title: 'Branch task', projectId: branchProjectId }, 'u1')).id
  mainTaskId = (await createTask({ title: 'Main task', projectId: mainProjectId }, 'u1')).id
})

afterAll(() => rmSync(testHome, { recursive: true, force: true }))

describe('ResolveEntity / LinkEntity projectBranch field', () => {
  it('returns projectBranch for branch tasks/projects/activities and null for main entities', async () => {
    const expected = {
      projectId: branchProjectId,
      mainProjectId,
      branchId: branchProjectId,
      name: 'feature/Asana',
      slug: 'feature-asana',
      status: 'active',
      gitBranch: 'feature/Asana',
    }

    const branchTask = await runGql(RESOLVE_QUERY, { uri: taskEntityUri(workspaceId, branchTaskId) })
    expect(branchTask.errors).toBeUndefined()
    expect(branchTask.data?.resolveEntity.projectBranch).toEqual(expected)

    const branchProject = await runGql(RESOLVE_QUERY, { uri: projectUri(workspaceId, branchProjectId) })
    expect(branchProject.data?.resolveEntity.projectBranch).toEqual(expected)

    const memo = await runGql(
      `mutation($input: MemoCreateInput!) { createMemo(input: $input) { id } }`,
      { input: { taskId: branchTaskId, title: 'Memo', body: 'note' } },
    )
    const memoId = memo.data?.createMemo.id
    const activityUri = activityEntityUri(workspaceId, branchTaskId, 'memo', memoId)
    const activity = await runGql(RESOLVE_QUERY, { uri: activityUri })
    expect(activity.data?.resolveEntity.projectBranch).toEqual(expected)

    const mainTask = await runGql(RESOLVE_QUERY, { uri: taskEntityUri(workspaceId, mainTaskId) })
    expect(mainTask.data?.resolveEntity.projectBranch).toBeNull()
    const mainProject = await runGql(RESOLVE_QUERY, { uri: projectUri(workspaceId, mainProjectId) })
    expect(mainProject.data?.resolveEntity.projectBranch).toBeNull()
  })

  it('includes projectBranch on entityLinks source/target entities', async () => {
    await rebuildLinksIndex()
    const links = await runGql(
      `query($uri: String!) { entityLinks(uri: $uri) { source { uri kind ${BRANCH_FIELDS} } target { uri kind ${BRANCH_FIELDS} } } }`,
      { uri: branchTaskUri(workspaceId, mainProjectId, branchProjectId, branchTaskId) },
    )
    expect(links.errors).toBeUndefined()
    const projectLink = links.data?.entityLinks.find((link: any) => link.target.kind === 'project')
    expect(projectLink.source.projectBranch.projectId).toBe(branchProjectId)
    expect(projectLink.target.projectBranch.projectId).toBe(branchProjectId)
    expect(projectLink.target.projectBranch.mainProjectId).toBe(mainProjectId)
  })
})
