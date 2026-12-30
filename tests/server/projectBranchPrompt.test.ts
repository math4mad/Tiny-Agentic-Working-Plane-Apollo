import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { graphql } from 'graphql'
import { makeExecutableSchema } from '@graphql-tools/schema'

const testHome = vi.hoisted(() => {
  const base = process.env.TMPDIR?.replace(/\/$/, '') || '/private/var/folders/f4/z0n_1n4x4pjc_v9hddtvx14r0000gp/T/opencode'
  return `${base}/wp-branch-prompt-test-${process.pid}-${Math.random().toString(36).slice(2)}`
})
vi.mock('node:os', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:os')>()
  return { ...actual, homedir: () => testHome }
})
import { initWorkspaceData, setDefaultWorkspaceRuntime, type WorkspaceRuntime } from '../../server/storage'
import { createProject, getWorkspaceOrg } from '../../server/workspaceOrg'
import { createProjectBranch } from '../../server/projectBranches'
import { createTask, getTask } from '../../server/tasks'
import { buildAgentContext, buildProjectChatContext } from '../../server/agent/context'
import { PROJECT_BRANCH_SOURCE_OF_TRUTH_RULE, projectBranchInfoFromProject } from '../../src/domain/projectBranch'
import { buildTaskAgentPrompt } from '../../src/domain/taskPrompt'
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

beforeEach(async () => {
  rmSync(testHome, { recursive: true, force: true })
  mkdirSync(testHome, { recursive: true })
  const home = join(testHome, '.agentworking-plane')
  mkdirSync(home, { recursive: true })
  workspaceId = `ws-branch-prompt-${Math.random().toString(36).slice(2)}`
  runtime = await initWorkspaceData(join(testHome, 'default-ws'), { workspaceId, name: 'Branch Prompt Test' })
  setDefaultWorkspaceRuntime(runtime)
  writeFileSync(join(home, 'accounts.json'), JSON.stringify({ users: [makeUser()] }))
  writeFileSync(join(home, 'workspaces.json'), JSON.stringify({ workspaces: [{ id: workspaceId, name: 'Branch Prompt Test', rootDir: runtime.rootDir, dataDir: runtime.dataDir, ownerId: 'u1', members: ['u1'], admins: [], isDefault: true, archivedAt: null, createdAt: '2026-01-01T00:00:00.000Z' }] }))
  mainProjectId = (await createProject({ name: 'Main' })).id
  const branch = await createProjectBranch({ projectId: mainProjectId, name: 'feature/Asana', copyTasks: false }, 'u1')
  branchProjectId = branch.id
  branchTaskId = (await createTask({ title: 'Branch task', projectId: branchProjectId }, 'u1')).id
  mainTaskId = (await createTask({ title: 'Main task', projectId: mainProjectId }, 'u1')).id
})

afterAll(() => rmSync(testHome, { recursive: true, force: true }))

describe('Project Branch prompt sync', () => {
  it('buildTaskAgentPrompt renders Project Branch info and alignment rule only for branch', () => {
    const branchInfo = { projectId: branchProjectId, mainProjectId, branchId: branchProjectId, name: 'feature/Asana', slug: 'feature-asana', status: 'active', gitBranch: 'feature/Asana' }
    const prompt = buildTaskAgentPrompt({
      workspaceId,
      task: { id: branchTaskId, title: 'Branch task', status: 'open', priority: 'medium', notes: '', tags: [], dueDate: null, projectId: branchProjectId },
      projectName: 'feature/Asana',
      projectBranch: branchInfo,
    })
    expect(prompt).toContain('## Project Branch')
    expect(prompt).toContain('feature/Asana')
    expect(prompt).toContain(`Main Project: ${mainProjectId}`)
    expect(prompt).toContain('Git Branch: feature/Asana')
    expect(prompt).toContain(PROJECT_BRANCH_SOURCE_OF_TRUTH_RULE)

    const mainPrompt = buildTaskAgentPrompt({
      workspaceId,
      task: { id: mainTaskId, title: 'Main task', status: 'open', priority: 'medium', notes: '', tags: [], dueDate: null, projectId: mainProjectId },
      projectName: 'Main',
      projectBranch: null,
    })
    expect(mainPrompt).not.toContain('## Project Branch')
  })

  it('taskAgentPrompt and Agent contexts include projectBranch for branch tasks/projects only', async () => {
    const branchPrompt = await runGql(`query($taskId: ID!) { taskAgentPrompt(taskId: $taskId) }`, { taskId: branchTaskId })
    expect(branchPrompt.errors).toBeUndefined()
    expect(branchPrompt.data?.taskAgentPrompt).toContain('## Project Branch')
    expect(branchPrompt.data?.taskAgentPrompt).toContain('Git Branch: feature/Asana')
    expect(branchPrompt.data?.taskAgentPrompt).toContain(PROJECT_BRANCH_SOURCE_OF_TRUTH_RULE)
    const mainPrompt = await runGql(`query($taskId: ID!) { taskAgentPrompt(taskId: $taskId) }`, { taskId: mainTaskId })
    expect(mainPrompt.data?.taskAgentPrompt).not.toContain('## Project Branch')

    const org = await getWorkspaceOrg()
    const branchProject = org.projects.find((project) => project.id === branchProjectId)!
    const mainProject = org.projects.find((project) => project.id === mainProjectId)!
    expect(projectBranchInfoFromProject(branchProject)).toMatchObject({ name: 'feature/Asana', mainProjectId })
    expect(projectBranchInfoFromProject(mainProject)).toBeNull()

    const taskContext = await buildAgentContext((await getTask(branchTaskId))!)
    expect(taskContext.prompt).toContain('Project Branch: feature/Asana')
    expect(taskContext.prompt).toContain(PROJECT_BRANCH_SOURCE_OF_TRUTH_RULE)
    const projectContext = await buildProjectChatContext(branchProject)
    expect(projectContext.prompt).toContain('Project Branch: feature/Asana')
    expect(projectContext.prompt).toContain(PROJECT_BRANCH_SOURCE_OF_TRUTH_RULE)
    const mainContext = await buildProjectChatContext(mainProject)
    expect(mainContext.prompt).not.toContain('Project Branch:')
  })
})
