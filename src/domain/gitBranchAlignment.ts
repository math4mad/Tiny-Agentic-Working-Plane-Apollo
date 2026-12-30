/**
 * Asana/Project Branch：Git 分支对齐约定与决策纯函数。
 *
 * 原则：Project Branch 是事实源，git branch/worktree 是执行态投影。
 * 优先级：已有 worktree → 进入；否则 checkout（不存在从默认分支创建）；
 * 当前工作区 dirty 时避免 checkout，改用 worktree 从已有分支或默认分支创建。
 */
export type GitBranchAlignmentAction =
  | 'already_aligned'
  | 'enter_worktree'
  | 'checkout'
  | 'create_branch'
  | 'create_worktree'

export interface GitBranchWorktree {
  path: string
  branch: string | null
  current?: boolean
}

export interface GitBranchAlignmentInput {
  targetBranch: string
  branchSlug: string
  currentBranch: string | null
  dirty: boolean
  branchExists: boolean
  defaultBranch: string
  worktrees: readonly GitBranchWorktree[]
  /** worktree 父目录（约定：`<repo-parent>/<repo-name>-worktrees`）。 */
  worktreeBaseDir: string
}

export interface GitBranchAlignmentPlan {
  action: GitBranchAlignmentAction
  targetBranch: string
  worktreePath: string | null
  commands: string[]
  reason: string
  requiresCheckout: boolean
  usesWorktree: boolean
  dirty: boolean
  currentBranch: string | null
}

function quotePath(value: string): string {
  return /\s/.test(value) ? `"${value.replace(/"/g, '\\"')}"` : value
}

function joinPath(base: string, name: string): string {
  const trimmed = base.replace(/\/+$/, '')
  return `${trimmed}/${name}`
}

export function planGitBranchAlignment(input: GitBranchAlignmentInput): GitBranchAlignmentPlan {
  const target = input.targetBranch.trim()
  if (target.length === 0) throw new Error('目标分支不能为空')
  const base = {
    targetBranch: target,
    currentBranch: input.currentBranch,
    dirty: input.dirty,
  }
  if (input.currentBranch === target) {
    return {
      ...base,
      action: 'already_aligned',
      worktreePath: null,
      commands: [],
      reason: '当前 git 工作区已在目标 Project Branch 对应分支上',
      requiresCheckout: false,
      usesWorktree: false,
    }
  }
  const existingWorktree = input.worktrees.find((item) => item.branch === target)
  if (existingWorktree !== undefined) {
    const command = `cd ${quotePath(existingWorktree.path)}`
    return {
      ...base,
      action: 'enter_worktree',
      worktreePath: existingWorktree.path,
      commands: [command],
      reason: '目标分支已有 worktree，优先进入其目录',
      requiresCheckout: false,
      usesWorktree: true,
    }
  }
  const worktreePath = joinPath(input.worktreeBaseDir, input.branchSlug)
  const defaultBranch = input.defaultBranch.trim().length > 0 ? input.defaultBranch.trim() : 'main'
  if (input.branchExists) {
    if (!input.dirty) {
      return {
        ...base,
        action: 'checkout',
        worktreePath: null,
        commands: [`git checkout ${target}`],
        reason: '目标分支已存在且当前工作区干净，直接 checkout',
        requiresCheckout: true,
        usesWorktree: false,
      }
    }
    return {
      ...base,
      action: 'create_worktree',
      worktreePath,
      commands: [`git worktree add ${quotePath(worktreePath)} ${target}`],
      reason: '目标分支已存在但当前工作区有未提交修改，避免强行 checkout，改用独立 worktree',
      requiresCheckout: false,
      usesWorktree: true,
    }
  }
  if (!input.dirty) {
    return {
      ...base,
      action: 'create_branch',
      worktreePath: null,
      commands: [`git checkout -b ${target} ${defaultBranch}`],
      reason: `目标分支不存在，当前工作区干净：从默认分支 ${defaultBranch} 创建并切换`,
      requiresCheckout: true,
      usesWorktree: false,
    }
  }
  return {
    ...base,
    action: 'create_worktree',
    worktreePath,
    commands: [`git worktree add -b ${target} ${quotePath(worktreePath)} ${defaultBranch}`],
    reason: `目标分支不存在且当前工作区有未提交修改：从默认分支 ${defaultBranch} 创建独立 worktree`,
    requiresCheckout: false,
    usesWorktree: true,
  }
}

export interface GitBranchAlignmentPromptInput {
  isGitRepo: boolean
  action: string
  targetBranch: string
  currentBranch: string | null
  dirty: boolean
  branchExists: boolean
  defaultBranch: string
  worktreePath: string | null
  commands: readonly string[]
  reason: string
  error?: string | null
}

/** 生成 Agent prompt 的 Git 分支对齐段落行。 */
export function gitBranchAlignmentPromptLines(input: GitBranchAlignmentPromptInput): string[] {
  const lines = [
    '- Git Alignment Action: ' + input.action,
    `- Target Git Branch: ${input.targetBranch}`,
    `- Current Git Branch: ${input.currentBranch ?? '(detached/none)'}`,
    `- Working Tree Dirty: ${input.dirty ? 'yes' : 'no'}`,
    `- Branch Exists Locally: ${input.branchExists ? 'yes' : 'no'}`,
    `- Default Branch: ${input.defaultBranch}`,
  ]
  if (input.worktreePath !== null) lines.push(`- Worktree Path: ${input.worktreePath}`)
  if (input.commands.length > 0) lines.push(`- Suggested Commands: ${input.commands.map((cmd) => `\`${cmd}\``).join(' ; ')}`)
  lines.push(`- Reason: ${input.reason}`)
  if (input.isGitRepo === false && input.error) lines.push(`- Git Error: ${input.error}`)
  return lines
}
