import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { join } from 'node:path'
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { graphql } from 'graphql'
import { makeExecutableSchema } from '@graphql-tools/schema'

const testHome = vi.hoisted(() => {
  const base = process.env.TMPDIR?.replace(/\/$/, '') || '/private/var/folders/f4/z0n_1n4x4pjc_v9hddtvx14r0000gp/T/opencode'
  return `${base}/wp-git-align-test-${process.pid}-${Math.random().toString(36).slice(2)}`
})
vi.mock('node:os', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:os')>()
  return { ...actual, homedir: () => testHome }
})
import { initWorkspaceData, setDefaultWorkspaceRuntime, type WorkspaceRuntime } from '../../server/storage'
import { createProject } from '../../server/workspaceOrg'
import { createProjectBranch } from '../../server/projectBranches'
import { detectGitBranchAlignment } from '../../server/gitBranchAlignment'
import { planGitBranchAlignment } from '../../src/domain/gitBranchAlignment'
import { typeDefs } from '../../server/graphql/schema'
import { resolvers } from '../../server/graphql/resolvers'
import type { GraphQLContext } from '../../server/context'

const schema = makeExecutableSchema({ typeDefs, resolvers })
let runtime: WorkspaceRuntime
let workspaceId: string
let repoDir: string
let mainProjectId: string
let branchProjectId: string

function git(cwd: string, ...args: string[]): string {
  return execFileSync('git', args, { cwd, encoding: 'utf8' })
}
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
  repoDir = join(testHome, 'repo')
  mkdirSync(repoDir, { recursive: true })
  git(repoDir, 'init', '-b', 'main')
  git(repoDir, 'config', 'user.email', 'test@example.com')
  git(repoDir, 'config', 'user.name', 'Test')
  writeFileSync(join(repoDir, '.gitignore'), '.agentworkingplane\n')
  writeFileSync(join(repoDir, 'README.md'), '# test\n')
  git(repoDir, 'add', '.gitignore', 'README.md')
  git(repoDir, 'commit', '-m', 'initial')
  git(repoDir, 'branch', 'feature/Asana')
  workspaceId = `ws-git-align-${Math.random().toString(36).slice(2)}`
  runtime = await initWorkspaceData(repoDir, { workspaceId, name: 'Git Align Test' })
  setDefaultWorkspaceRuntime(runtime)
  writeFileSync(join(home, 'accounts.json'), JSON.stringify({ users: [makeUser()] }))
  writeFileSync(join(home, 'workspaces.json'), JSON.stringify({ workspaces: [{ id: workspaceId, name: 'Git Align Test', rootDir: repoDir, dataDir: runtime.dataDir, ownerId: 'u1', members: ['u1'], admins: [], isDefault: true, archivedAt: null, createdAt: '2026-01-01T00:00:00.000Z' }] }))
  mainProjectId = (await createProject({ name: 'Main' })).id
  branchProjectId = (await createProjectBranch({ projectId: mainProjectId, name: 'feature/Asana', copyTasks: false }, 'u1')).id
})

afterAll(() => rmSync(testHome, { recursive: true, force: true }))

const BASE_INPUT = {
  targetBranch: 'feature/Asana',
  branchSlug: 'feature-asana',
  currentBranch: 'main',
  dirty: false,
  branchExists: true,
  defaultBranch: 'main',
  worktrees: [],
  worktreeBaseDir: '/repo-worktrees',
}

describe('Project Branch git worktree alignment', () => {
  it('plans worktree > checkout > create branch with dirty safety', () => {
    expect(planGitBranchAlignment(BASE_INPUT).action).toBe('checkout')
    expect(planGitBranchAlignment({ ...BASE_INPUT, currentBranch: 'feature/Asana' }).action).toBe('already_aligned')
    const enter = planGitBranchAlignment({ ...BASE_INPUT, worktrees: [{ path: '/wt/feature-asana', branch: 'feature/Asana' }] })
    expect(enter).toMatchObject({ action: 'enter_worktree', worktreePath: '/wt/feature-asana', usesWorktree: true })
    expect(planGitBranchAlignment({ ...BASE_INPUT, dirty: true })).toMatchObject({ action: 'create_worktree', worktreePath: '/repo-worktrees/feature-asana' })
    expect(planGitBranchAlignment({ ...BASE_INPUT, branchExists: false }).action).toBe('create_branch')
    expect(planGitBranchAlignment({ ...BASE_INPUT, branchExists: false }).commands).toEqual(['git checkout -b feature/Asana main'])
    const dirtyNew = planGitBranchAlignment({ ...BASE_INPUT, branchExists: false, dirty: true })
    expect(dirtyNew.action).toBe('create_worktree')
    expect(dirtyNew.commands[0]).toContain('git worktree add -b feature/Asana')
  })

  it('detects real git state and exposes GraphQL projectBranchAlignment', async () => {
    const branchInfo = { projectId: branchProjectId, mainProjectId, branchId: branchProjectId, name: 'feature/Asana', slug: 'feature-asana', status: 'active', gitBranch: 'feature/Asana' }
    const clean = await detectGitBranchAlignment(branchInfo, { rootDir: repoDir })
    expect(clean).toMatchObject({ isGitRepo: true, currentBranch: 'main', dirty: false, branchExists: true, action: 'checkout' })
    expect(clean.commands).toEqual(['git checkout feature/Asana'])

    // 已有 worktree 时优先进入该目录。
    const worktreeDir = join(testHome, 'repo-worktrees', 'feature-asana')
    mkdirSync(join(testHome, 'repo-worktrees'), { recursive: true })
    git(repoDir, 'worktree', 'add', worktreeDir, 'feature/Asana')
    const withWorktree = await detectGitBranchAlignment(branchInfo, { rootDir: repoDir })
    expect(withWorktree.action).toBe('enter_worktree')
    expect(withWorktree.worktreePath).toContain('repo-worktrees/feature-asana')

    const query = `query($projectId: ID!) { projectBranchAlignment(projectId: $projectId) { isGitRepo projectId targetBranch currentBranch dirty branchExists defaultBranch action worktreePath commands reason worktrees { path branch } } }`
    const result = await runGql(query, { projectId: branchProjectId })
    expect(result.errors).toBeUndefined()
    expect(result.data?.projectBranchAlignment).toMatchObject({
      isGitRepo: true,
      targetBranch: 'feature/Asana',
      currentBranch: 'main',
      action: 'enter_worktree',
      worktreePath: withWorktree.worktreePath,
    })
    const mainResult = await runGql(query, { projectId: mainProjectId })
    expect(mainResult.errors?.[0]?.message).toContain('不是 Project Branch')
  })
})
