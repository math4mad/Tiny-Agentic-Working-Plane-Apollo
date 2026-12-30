/**
 * Project Branch Git 对齐检测服务：读取真实 git 状态并产出对齐计划。
 *
 * 只读检测（git rev-parse/status/worktree/show-ref/symbolic-ref）；不自动切换分支或创建 worktree，
 * 由本地 Agent / Human 按返回的 commands 执行。
 */
import { execFile } from 'node:child_process'
import { basename, dirname, join } from 'node:path'
import { promisify } from 'node:util'
import {
  planGitBranchAlignment,
  type GitBranchAlignmentPlan,
  type GitBranchWorktree,
} from '../src/domain/gitBranchAlignment'
import type { ProjectBranchInfo } from '../src/domain/projectBranch'
import { slugifyBranchName } from '../src/domain/projectBranch'
import { getRootDir } from './storage'

const execFileAsync = promisify(execFile)

async function runGit(args: string[], cwd: string): Promise<{ code: number; out: string; err: string }> {
  try {
    const { stdout, stderr } = await execFileAsync('git', args, { cwd, encoding: 'utf8', maxBuffer: 2 * 1024 * 1024 })
    return { code: 0, out: stdout, err: stderr }
  } catch (cause) {
    const error = cause as { code?: number | string; stdout?: string; stderr?: string; message?: string }
    return { code: typeof error.code === 'number' ? error.code : 1, out: error.stdout ?? '', err: error.stderr ?? error.message ?? '' }
  }
}

/** 解析 `git worktree list --porcelain` 输出。 */
export function parseGitWorktreeList(out: string): GitBranchWorktree[] {
  const worktrees: GitBranchWorktree[] = []
  let current: { path?: string; branch?: string | null; detached?: boolean } | null = null
  const flush = (): void => {
    if (current !== undefined && current !== null && typeof current.path === 'string' && current.path.length > 0) {
      worktrees.push({ path: current.path, branch: current.detached === true ? null : (current.branch ?? null) })
    }
    current = null
  }
  for (const line of out.split('\n')) {
    const trimmed = line.trim()
    if (trimmed.length === 0) { flush(); continue }
    if (trimmed.startsWith('worktree ')) { flush(); current = { path: trimmed.slice('worktree '.length) } }
    else if (current !== null && trimmed.startsWith('branch ')) current.branch = trimmed.slice('branch '.length).replace(/^refs\/heads\//, '')
    else if (current !== null && trimmed === 'detached') current.detached = true
  }
  flush()
  return worktrees
}

function defaultWorktreeBaseDir(repoRoot: string): string {
  const configured = process.env.WORKING_PLANE_WORKTREE_PARENT?.trim()
  if (configured && configured.length > 0) return configured
  return join(dirname(repoRoot), `${basename(repoRoot)}-worktrees`)
}

export interface GitBranchAlignmentResult extends GitBranchAlignmentPlan {
  isGitRepo: boolean
  repoRoot: string | null
  projectId: string
  targetBranch: string
  currentBranch: string | null
  dirty: boolean
  branchExists: boolean
  defaultBranch: string
  worktrees: GitBranchWorktree[]
  error: string | null
}

export async function detectGitBranchAlignment(
  projectBranch: ProjectBranchInfo,
  options: { rootDir?: string } = {},
): Promise<GitBranchAlignmentResult> {
  const targetBranch = projectBranch.gitBranch
  const cwd = options.rootDir ?? getRootDir()
  const empty = (error: string): GitBranchAlignmentResult => ({
    isGitRepo: false,
    repoRoot: null,
    projectId: projectBranch.projectId,
    targetBranch,
    currentBranch: null,
    dirty: false,
    branchExists: false,
    defaultBranch: 'main',
    worktrees: [],
    action: 'already_aligned',
    worktreePath: null,
    commands: [],
    reason: error,
    requiresCheckout: false,
    usesWorktree: false,
    error,
  })
  const top = await runGit(['rev-parse', '--show-toplevel'], cwd)
  if (top.code !== 0) return empty(top.err.trim() || '当前工作区不是 Git 仓库')
  const repoRoot = top.out.trim()
  const branchRun = await runGit(['rev-parse', '--abbrev-ref', 'HEAD'], repoRoot)
  const currentBranchRaw = branchRun.code === 0 ? branchRun.out.trim() : ''
  const currentBranch = currentBranchRaw.length > 0 && currentBranchRaw !== 'HEAD' ? currentBranchRaw : null
  const statusRun = await runGit(['status', '--porcelain'], repoRoot)
  const dirty = statusRun.code === 0 && statusRun.out.trim().length > 0
  const worktreeRun = await runGit(['worktree', 'list', '--porcelain'], repoRoot)
  const worktrees = worktreeRun.code === 0 ? parseGitWorktreeList(worktreeRun.out) : []
  const existsRun = await runGit(['show-ref', '--verify', '--quiet', `refs/heads/${targetBranch}`], repoRoot)
  const branchExists = existsRun.code === 0
  let defaultBranch = 'main'
  const originHead = await runGit(['symbolic-ref', 'refs/remotes/origin/HEAD'], repoRoot)
  if (originHead.code === 0) {
    const match = /refs\/remotes\/origin\/(.+)$/.exec(originHead.out.trim())
    if (match?.[1]) defaultBranch = match[1]
  } else {
    for (const candidate of ['main', 'master']) {
      const test = await runGit(['show-ref', '--verify', '--quiet', `refs/heads/${candidate}`], repoRoot)
      if (test.code === 0) { defaultBranch = candidate; break }
    }
  }
  const plan = planGitBranchAlignment({
    targetBranch,
    branchSlug: projectBranch.slug || slugifyBranchName(targetBranch),
    currentBranch,
    dirty,
    branchExists,
    defaultBranch,
    worktrees,
    worktreeBaseDir: defaultWorktreeBaseDir(repoRoot),
  })
  return {
    ...plan,
    isGitRepo: true,
    repoRoot,
    projectId: projectBranch.projectId,
    targetBranch,
    currentBranch,
    dirty,
    branchExists,
    defaultBranch,
    worktrees,
    error: null,
  }
}
