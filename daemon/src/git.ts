/**
 * daemon 侧 Git / worktree 操作。
 *
 * - 仓库来源：项目绑定的 repoUrl（默认分支）+ 可选 localPath；
 * - localPath 存在时作为 base repo（只读使用，不直接改其工作树）；否则 clone 到
 *   `~/.workingplane-daemon/repos/<hash>` 作为 base repo；
 * - 每个任务运行在独立 git worktree（branchName 由服务端生成）中执行；
 * - 完成后自动 add/commit（如存在未提交变更），尽力 push，并返回 branch/commit/changedFiles。
 */
import { createHash } from 'node:crypto'
import { spawn } from 'node:child_process'
import { mkdir, stat } from 'node:fs/promises'
import { homedir } from 'node:os'
import { basename, dirname, join } from 'node:path'

export interface GitResult {
  code: number | null
  stdout: string
  stderr: string
  timedOut: boolean
}

async function runGit(args: string[], cwd: string | null, timeoutMs = 30_000): Promise<GitResult> {
  return await new Promise<GitResult>((resolvePromise) => {
    let stdout = ''
    let stderr = ''
    let settled = false
    let timedOut = false
    const child = spawn('git', args, {
      cwd: cwd ?? undefined,
      env: process.env,
      stdio: ['ignore', 'pipe', 'pipe'],
      shell: false,
    })
    const timer = setTimeout(() => {
      timedOut = true
      try {
        child.kill('SIGTERM')
      } catch {
        // ignore
      }
    }, timeoutMs)
    timer.unref?.()
    child.stdout?.on('data', (chunk: Buffer) => {
      stdout += chunk.toString('utf8')
      if (stdout.length > 512_000) stdout = stdout.slice(-512_000)
    })
    child.stderr?.on('data', (chunk: Buffer) => {
      stderr += chunk.toString('utf8')
      if (stderr.length > 256_000) stderr = stderr.slice(-256_000)
    })
    child.on('error', (error) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      resolvePromise({ code: null, stdout, stderr: `${stderr}\n${error.message}`.trim(), timedOut })
    })
    child.on('close', (code) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      resolvePromise({ code, stdout, stderr, timedOut })
    })
  })
}

function sanitizeGitNote(text: string): string {
  return text
    .replace(/(\b[a-zA-Z][a-zA-Z0-9+.-]*:\/\/)([^/\s:@]+):([^/\s@]+)@/g, '$1[redacted]@')
    .replace(/Bearer\s+\S+/gi, 'Bearer [redacted]')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 600)
}

function failMessage(prefix: string, result: GitResult): string {
  const detail = sanitizeGitNote(result.stderr || result.stdout || '')
  return `${prefix}${detail ? `：${detail}` : ''}`
}

async function isDirectory(path: string): Promise<boolean> {
  try {
    return (await stat(path)).isDirectory()
  } catch {
    return false
  }
}

export interface BaseRepoInfo {
  baseDir: string
  fetchWarning: string | null
}

/** 解析/克隆 base repo（不修改其工作树）。 */
export async function ensureBaseRepo(
  repoUrl: string,
  localPath: string | null,
): Promise<BaseRepoInfo> {
  let baseDir: string
  if (localPath !== null && localPath.trim().length > 0) {
    baseDir = localPath.trim()
    if (!(await isDirectory(baseDir))) {
      throw new Error(`本地仓库路径不存在：${baseDir}`)
    }
    const check = await runGit(['rev-parse', '--is-inside-work-tree'], baseDir, 10_000)
    if (check.code !== 0 || check.stdout.trim() !== 'true') {
      throw new Error(`本地路径不是 Git 工作树：${baseDir}`)
    }
  } else {
    const repoRoot = join(homedir(), '.workingplane-daemon', 'repos')
    await mkdir(repoRoot, { recursive: true, mode: 0o700 })
    const hash = createHash('sha256').update(repoUrl).digest('hex').slice(0, 16)
    baseDir = join(repoRoot, hash)
    if (!(await isDirectory(join(baseDir, '.git'))) && !(await isDirectory(baseDir))) {
      const clone = await runGit(['clone', repoUrl, baseDir], null, 180_000)
      if (clone.code !== 0) {
        throw new Error(failMessage('git clone 失败', clone))
      }
    } else {
      const probe = await runGit(['rev-parse', '--is-inside-work-tree'], baseDir, 10_000)
      if (probe.code !== 0) {
        throw new Error(failMessage('本地缓存仓库无效', probe))
      }
    }
  }
  let fetchWarning: string | null = null
  const fetch = await runGit(['fetch', 'origin', '--prune'], baseDir, 90_000)
  if (fetch.code !== 0) {
    const detail = sanitizeGitNote(fetch.stderr || fetch.stdout)
    fetchWarning = `git fetch 失败（继续使用本地已有提交）：${detail}`
  }
  return { baseDir, fetchWarning }
}

export interface PreparedWorktree {
  worktreePath: string
  startCommit: string
  branch: string
  fetchWarning: string | null
  baseDir: string
}

async function resolveStartRef(baseDir: string, defaultBranch: string): Promise<string> {
  const candidates = [
    `refs/remotes/origin/${defaultBranch}^{commit}`,
    `refs/heads/${defaultBranch}^{commit}`,
    `HEAD^{commit}`,
  ]
  for (const ref of candidates) {
    const result = await runGit(['rev-parse', '--verify', '--quiet', ref], baseDir, 10_000)
    if (result.code === 0 && result.stdout.trim().length > 0) return result.stdout.trim()
  }
  throw new Error(`无法在仓库中解析基线分支：${defaultBranch}`)
}

/** 创建独立 worktree（分支由服务端生成）。 */
export async function prepareWorktree(input: {
  repoUrl: string
  localPath: string | null
  defaultBranch: string
  branchName: string
  runId: string
}): Promise<PreparedWorktree> {
  const { baseDir, fetchWarning } = await ensureBaseRepo(input.repoUrl, input.localPath)
  const startCommit = await resolveStartRef(baseDir, input.defaultBranch)
  const parent = join(dirname(baseDir), `${basename(baseDir)}-worktrees`)
  await mkdir(parent, { recursive: true, mode: 0o700 })
  const slug =
    input.branchName
      .replace(/[^a-zA-Z0-9._-]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 80) || `run-${input.runId.slice(0, 8)}`
  let branchName = input.branchName
  let worktreePath = join(parent, slug)
  const branchExists = await runGit(
    ['show-ref', '--verify', '--quiet', `refs/heads/${branchName}`],
    baseDir,
    10_000,
  )
  if (branchExists.code === 0) {
    branchName = `${branchName}-${input.runId.slice(0, 8)}`
  }
  try {
    await stat(worktreePath)
    worktreePath = `${worktreePath}-${input.runId.slice(0, 8)}`
  } catch {
    // path 不存在：可用
  }
  const add = await runGit(
    ['worktree', 'add', '-b', branchName, worktreePath, startCommit],
    baseDir,
    60_000,
  )
  if (add.code !== 0) {
    throw new Error(failMessage('创建 git worktree 失败', add))
  }
  return { worktreePath, startCommit, branch: branchName, fetchWarning, baseDir }
}

export interface FinalizedWorktree {
  branch: string
  commitHash: string | null
  changedFiles: string[]
  pushed: boolean
  gitNote: string | null
  worktreePath: string
}

/** 汇总 worktree 变更、自动 commit 并尽力 push。 */
export async function finalizeWorktree(input: {
  worktreePath: string
  branch: string
  startCommit: string
  taskTitle: string
  runId: string
  push?: boolean
}): Promise<FinalizedWorktree> {
  const notes: string[] = []
  const status = await runGit(['status', '--porcelain'], input.worktreePath, 30_000)
  const hasUncommitted = status.code === 0 && status.stdout.trim().length > 0
  if (hasUncommitted) {
    const add = await runGit(['add', '-A'], input.worktreePath, 30_000)
    if (add.code !== 0) {
      notes.push(`git add 失败：${sanitizeGitNote(add.stderr || add.stdout)}`)
    } else {
      const message = `wp: ${input.taskTitle}`.slice(0, 200)
      let commit = await runGit(['commit', '-m', message], input.worktreePath, 60_000)
      if (commit.code !== 0 && /identity|user\.name|user\.email|Author identity/i.test(commit.stderr)) {
        commit = await runGit(
          [
            '-c',
            'user.name=Working Plane Daemon',
            '-c',
            'user.email=daemon@workingplane.local',
            'commit',
            '-m',
            message,
          ],
          input.worktreePath,
          60_000,
        )
      }
      if (commit.code !== 0) {
        notes.push(`git commit 失败：${sanitizeGitNote(commit.stderr || commit.stdout)}`)
      }
    }
  }
  const head = await runGit(['rev-parse', 'HEAD'], input.worktreePath, 10_000)
  const headCommit = head.code === 0 ? head.stdout.trim() : input.startCommit
  const commitHash = headCommit.length > 0 && headCommit !== input.startCommit ? headCommit : null
  const diffNames =
    commitHash !== null
      ? await runGit(['diff', '--name-only', `${input.startCommit}..HEAD`], input.worktreePath, 30_000)
      : await runGit(['diff', '--name-only', input.startCommit], input.worktreePath, 30_000)
  const untracked =
    commitHash === null
      ? await runGit(['ls-files', '--others', '--exclude-standard'], input.worktreePath, 30_000)
      : null
  const changedFiles = [
    ...new Set(
      `${diffNames.stdout}\n${untracked?.stdout ?? ''}`
        .split('\n')
        .map((line) => line.trim())
        .filter((line) => line.length > 0),
    ),
  ].slice(0, 500)

  let pushed = false
  if (input.push !== false && commitHash !== null) {
    const push = await runGit(['push', '-u', 'origin', input.branch], input.worktreePath, 90_000)
    if (push.code === 0) {
      pushed = true
    } else {
      notes.push(`git push 失败（可稍后手动推送）：${sanitizeGitNote(push.stderr || push.stdout)}`)
    }
  }
  return {
    branch: input.branch,
    commitHash,
    changedFiles,
    pushed,
    gitNote: notes.length > 0 ? notes.join('；').slice(0, 1200) : null,
    worktreePath: input.worktreePath,
  }
}
