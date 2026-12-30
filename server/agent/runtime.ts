/**
 * 服务端 Agent Runtime（Mastra）：进程内直接运行 Agent loop，不依赖浏览器。
 *
 * - plan / research：无工具或只读工具，读取上下文 → 流式生成 → 写入 Memo。
 * - coding：工作区限域工具 + 本地 CLI 转发；写入的文件自动汇总生成 Submission。
 * - test：只读工具 + 受控 run_command / dispatch_cli_agent → 测试报告 Memo。
 * - reviewer：只读审查 → 解析「评分：X/5」 → 写入 Review（detail）。
 * - Task.team 映射：assignee 覆盖 actor.name、modelId 覆盖模型（见 team.ts）。
 * - Memory（Step D）：libSQL 存储的消息历史 + thread 级 working memory，线程键 workspaceId/taskId/role。
 * - Observability（Step D）：Mastra Observability span 持久化到 libsql；每次运行另写 agent-runs.json 记录
 *   （token / 耗时 / traceId / 记忆键 / 产出 id），可通过 GraphQL agentRuns / agentRunTrace 查看。
 * - 支持 runId 取消（cancelAgentRun → AbortSignal → 工具子进程 kill）。
 *
 * 模型密钥由 Mastra 模型路由从服务端环境变量读取；本模块不向客户端暴露任何密钥。
 */
import { createHash, randomUUID } from 'node:crypto'
import { Agent } from '@mastra/core/agent'
import type { Memo, Review, Submission } from '../../src/domain/activity'
import type { Expert } from '../../src/domain/expert'
import type { Task } from '../../src/domain/task'
import type { Project } from '../../src/domain/workspace'
import { createMemo, createReview, createSubmission } from '../activity'
import { collectMemoryEntriesForRun } from '../agentMemory'
import { getEffectiveAgentGuidance } from '../agentGuidance'
import { buildAgentGuidancePromptSection } from '../../src/domain/agentGuidance'
import { createMcpConnectorTools } from '../mcpConnectors'
import { getExpertById } from '../experts'
import { getDataDir, readTasks, workspaceInfo } from '../storage'
import {
  buildMemoryPromptSection,
  filterMemoryEntriesForTaskContext,
  resolveMemoryBudgetChars,
  searchMemoryEntries,
} from '../../src/domain/memory'
import { recordModelUsage, type ModelUsageInput } from '../usage'
import { getTask } from '../tasks'
import { getWorkspaceOrg } from '../workspaceOrg'
import { APPROVAL_REQUIRED_TOOLS, isToolApproved } from './approval'
import type { AgentRole, AgentRoleDefinition } from './config'
import {
  buildAgentContext,
  buildProjectChatContext,
  type AgentContextStats,
} from './context'
import { emitAgentRunEvent, type AgentRunEventInput } from './events'
import { applyExpertToResolvedAgent, composeAgentInstructions } from './expertRuntime'
import { resolveExpertSkillsForRun } from '../skills'
import { buildSkillPromptSection, skillVersionRefs } from '../../src/domain/skill'
import { assertAgentRunBudgetAvailable, notifyAgentBudgetAlertsSafe } from './budget'
import { buildAgentFailureDiagnostics, sanitizeAgentError } from './failure'
import { agentMemoryKeys, getWorkspaceMastra } from './mastraRuntime'
import {
  finishAgentRun,
  getAgentRunRecord,
  listAgentRunRecords,
  startAgentRun,
  type AgentRunRecord,
  type AgentRunStatus,
} from './runs'
import { resolveModelRuntimeConfig } from './modelConfig'
import { extractKeyDecisionsForRun, shouldAutoExtractKeyDecisions } from './keyDecisionExtraction'
import {
  getWorkspaceAgentPolicy,
  resolveEffectiveAgentConfig,
  type WorkspaceAgentPolicy,
} from './policy'
import { resolveAgentForTask, resolveDefaultAgent } from './team'
import { createAgentTools } from './tools'
import { buildFailureUsageInput, buildStepUsageInput, providerFromModel } from './usageCollector'

export interface RunAgentInput {
  taskId?: string | null
  projectId?: string | null
  role: AgentRole
  extraInstructions?: string | null
  /** 若本次运行由重试创建，指向被重试的原 runId。 */
  previousRunId?: string | null
  /** 可选：使用工作区专家配置运行（角色需与专家 baseRole 一致）。 */
  expertId?: string | null
  /** 可选：自动化触发来源 id（写入运行记录）。 */
  automationId?: string | null
  /** 可选：自动化能力限制（仅收窄，不放宽工作区策略）。 */
  automationApprovalPolicy?: 'inherit' | 'deny_high_risk' | null
  automationAllowedTools?: string[] | null
  automationAllowedModels?: string[] | null
  /** 若由 Agent Token 触发（GraphQL/远程 MCP），记录 Token id 用于 Agent 月度预算。 */
  initiatedByAgentId?: string | null
  /** 触发本次运行的 Human 用户 id（用于按触发人的 MCP connector 凭据策略）。 */
  triggerUserId?: string | null
}

export interface RunPlanAgentInput {
  taskId: string
  extraInstructions?: string | null
  /** 可选：使用 plan 基础角色的专家配置运行。 */
  expertId?: string | null
  initiatedByAgentId?: string | null
  triggerUserId?: string | null
}

export interface AgentRunResult {
  runId: string
  taskId: string
  role: string
  model: string
  text: string
  durationMs: number
  inputTokens: number | null
  outputTokens: number | null
  /** plan / coding / test / research 输出 Memo；reviewer 为 null。 */
  memo: Memo | null
  /** coding 角色写入文件后自动生成的 Submission；其余情况为 null。 */
  submission: Submission | null
  /** reviewer 角色生成的详细评审；其余情况为 null。 */
  review: Review | null
  /** 本次运行通过 write_file 写入的工作区相对路径。 */
  changedFiles: string[]
  /** 重试来源 runId（非重试为 null）。 */
  previousRunId: string | null
  context: AgentContextStats
}

/** 各角色追加在上下文末尾的任务指令。 */
const TASK_DIRECTIVES: Record<AgentRole, string> = {
  plan: '请基于以上上下文输出一份可执行计划（Markdown），只输出计划正文，不要重复上下文原文。',
  coding:
    '请基于以上上下文完成代码改动：使用提供的工具读取 / 写入工作区文件（路径相对工作区根目录），需要时执行受控命令或转发本地 CLI Agent。完成后用中文输出变更总结、验证结果与遗留问题。',
  test: '请基于以上上下文验证相关代码：使用提供的工具读取文件并执行必要的测试命令（或转发本地 CLI Agent），用中文输出测试报告（测试范围、执行记录、结果、问题与建议）。',
  reviewer:
    '请基于以上上下文审查当前任务交付物：用只读工具检查相关文件，第一行输出「评分：X/5」，随后按「审查范围 / 发现 / 结论」输出评审。',
  research:
    '请基于以上上下文与只读工具完成调研，按「调研问题 / 结论 / 证据与来源 / 建议 / 待验证事项」输出调研报告。',
}

interface ActiveRun {
  controller: AbortController
  taskId: string
}

const activeRuns = new Map<string, ActiveRun>()

/** 查询运行中的任务 id（用于取消前做可见性校验）。 */
export function getAgentRunTaskId(runId: string): string | null {
  return activeRuns.get(runId)?.taskId ?? null
}

/** 取消一次运行中的 Agent（AbortSignal；工具子进程会被 kill）。 */
export function requestCancelAgentRun(runId: string): boolean {
  const run = activeRuns.get(runId)
  if (!run) return false
  run.controller.abort()
  return true
}

/** 从 reviewer 输出首行解析「评分：X/5」；无法解析时回退 3 分。 */
export function parseReviewRating(text: string): number {
  const match = /(?:评分|rating)\s*[：:]\s*\**\s*([1-5])\s*(?:\/\s*5)?/i.exec(text)
  if (!match) return 3
  return Math.min(5, Math.max(1, Number.parseInt(match[1], 10)))
}

interface ToolEventEmitInput {
  type: 'tool_started' | 'tool_finished' | 'approval_requested' | 'approval_resolved'
  toolName: string
  durationMs?: number
  error?: string | null
  reason?: string | null
  exitCode?: number | null
  contentHash?: string | null
}

/** 从 run_command 工具返回文本中解析退出码（如 `退出码：0；...`）。 */
function parseCommandExitCode(result: unknown): number | null {
  if (typeof result !== 'string') return null
  const match = /退出码：(-?\d+)/.exec(result)
  if (match === null) return null
  const parsed = Number.parseInt(match[1], 10)
  return Number.isFinite(parsed) ? parsed : null
}

/** write_file 的内容哈希（不保存正文，只用于证据锚点摘要）。 */
function hashToolInputContent(toolName: string, input: unknown): string | null {
  if (toolName !== 'write_file') return null
  if (typeof input !== 'object' || input === null) return null
  const content = (input as { content?: unknown }).content
  if (typeof content !== 'string') return null
  return createHash('sha256').update(content).digest('hex')
}

/**
 * 为工具 execute 包一层事件记录：
 * - 高风险审批工具记录 approval_requested / approval_resolved（当前为策略同步判定）；
 * - 每次执行记录 tool_started / tool_finished（含耗时、脱敏错误摘要，不记录参数/结果正文）。
 */
function instrumentToolsWithEvents<T extends Record<string, unknown>>(
  tools: T,
  emit: (event: ToolEventEmitInput) => Promise<void>,
  options: { role: string; policy: WorkspaceAgentPolicy | null },
): T {
  const wrapped: Record<string, unknown> = {}
  for (const [name, tool] of Object.entries(tools)) {
    if (typeof tool !== 'object' || tool === null) {
      wrapped[name] = tool
      continue
    }
    const originalExecute = (tool as { execute?: unknown }).execute
    if (typeof originalExecute !== 'function') {
      wrapped[name] = tool
      continue
    }
    const execute = originalExecute as (input: unknown, context: unknown) => Promise<unknown>
    wrapped[name] = {
      ...(tool as Record<string, unknown>),
      execute: async (input: unknown, context: unknown): Promise<unknown> => {
        if (APPROVAL_REQUIRED_TOOLS.has(name)) {
          const approved = isToolApproved(name, { role: options.role, policy: options.policy })
          await emit({
            type: 'approval_requested',
            toolName: name,
            reason: approved ? 'policy_check' : 'approval_required',
          })
          await emit({
            type: 'approval_resolved',
            toolName: name,
            reason: approved ? 'approved' : 'denied',
          })
        }
        const startedAt = Date.now()
        await emit({ type: 'tool_started', toolName: name })
        try {
          const result = await execute(input, context)
          const exitCode = name === 'run_command' ? parseCommandExitCode(result) : null
          const contentHash = hashToolInputContent(name, input)
          await emit({
            type: 'tool_finished',
            toolName: name,
            durationMs: Date.now() - startedAt,
            exitCode,
            contentHash,
          })
          return result
        } catch (cause) {
          const message =
            sanitizeAgentError(cause instanceof Error ? cause.message : String(cause)) ??
            '工具执行失败'
          await emit({
            type: 'tool_finished',
            toolName: name,
            durationMs: Date.now() - startedAt,
            error: message,
          })
          throw cause
        }
      },
    }
  }
  return wrapped as T
}

/** 运行指定角色的 Agent：装配上下文 → 工具循环 + 流式生成 → 写回 Memo / Submission / Review → 记录运行轨迹。 */
export async function runAgent(input: RunAgentInput): Promise<AgentRunResult> {
  let task: Task | null = null
  let project: Project | null = null
  const hasTask = input.taskId !== undefined && input.taskId !== null && input.taskId.length > 0
  if (hasTask && input.taskId !== undefined && input.taskId !== null) {
    task = await getTask(input.taskId)
    if (task === null) throw new Error('任务不存在或无权访问')
  } else if (
    input.projectId !== undefined &&
    input.projectId !== null &&
    input.projectId.length > 0
  ) {
    const org = await getWorkspaceOrg()
    project = org.projects.find((item) => item.id === input.projectId) ?? null
    if (project === null) throw new Error('项目不存在或无权访问')
  } else {
    throw new Error('缺少任务或项目')
  }

  const contextTaskId = task !== null ? task.id : `project:${project?.id ?? ''}`
  const baseRole = task !== null ? resolveAgentForTask(task, input.role) : resolveDefaultAgent(input.role)
  let expert: Expert | null = null
  if (input.expertId !== undefined && input.expertId !== null && input.expertId.length > 0) {
    expert = await getExpertById(input.expertId)
    if (expert === null) throw new Error('专家不存在或已被删除')
    if (!expert.enabled) throw new Error('专家已停用，无法用于新的运行')
    if (expert.baseRole !== input.role) {
      throw new Error(`专家「${expert.name}」的基础角色为 ${expert.baseRole}，不能以 ${input.role} 运行`)
    }
  }
  const expertAgent = applyExpertToResolvedAgent(baseRole, expert)
  // 工作区 Agent 策略（模型 allowlist / 角色开关 / 步数上限 / 审批）叠加到模板解析结果上。
  const workspacePolicy = await getWorkspaceAgentPolicy()
  const effectiveConfig = resolveEffectiveAgentConfig(expertAgent, workspacePolicy)
  const role = effectiveConfig.definition
  const { workspaceId } = await workspaceInfo()
  // 长期记忆：只注入启用项；alwaysInject / rule 始终注入，Background / Lessons / Done 按任务关键词检索命中并受预算裁剪。
  const memoryTasks = await readTasks()
  const allMemoryEntries = await collectMemoryEntriesForRun({ expertId: expert?.id ?? null })
  const visibleMemoryEntries = filterMemoryEntriesForTaskContext(
    allMemoryEntries,
    memoryTasks,
    task?.id ?? null,
  )
  const memoryQuery =
    task !== null
      ? [task.title, task.notes, input.extraInstructions ?? ''].join('\n')
      : [project?.name ?? '', project?.description ?? '', project?.overview ?? '', input.extraInstructions ?? ''].join('\n')
  const matchedMemoryEntries = searchMemoryEntries(
    visibleMemoryEntries.filter((entry) => !entry.alwaysInject && entry.kind !== 'rule'),
    memoryQuery,
    { limit: 5 },
  )
  const memorySection = buildMemoryPromptSection(visibleMemoryEntries, {
    matched: matchedMemoryEntries,
    budgetChars: resolveMemoryBudgetChars(process.env.WORKING_PLANE_AGENT_MEMORY_MAX_CHARS),
  })
  // Skills（P1-3a）：仅注入 Expert 绑定、已启用且适用于当前项目的 Skills。
  const projectContextId = task?.projectId ?? project?.id ?? null
  const resolvedSkills = await resolveExpertSkillsForRun(expert, projectContextId)
  const skillsSection = buildSkillPromptSection(resolvedSkills)
  // Agent guidance（P1-5）：项目覆盖工作区；注入顺序 基础角色（含 Expert Job）→ Skills → guidance → memory。
  const effectiveGuidance = await getEffectiveAgentGuidance(projectContextId)
  const guidanceSection = buildAgentGuidancePromptSection(effectiveGuidance)
  // Automation 能力限制（P1-3）：allowedModels 仅收窄。
  if (
    input.automationAllowedModels !== undefined &&
    input.automationAllowedModels !== null &&
    input.automationAllowedModels.length > 0 &&
    !input.automationAllowedModels.includes(role.model)
  ) {
    throw new Error(`自动化能力限制：模型 ${role.model} 不在 allowedModels 白名单中`)
  }
  const effectiveInstructions = composeAgentInstructions({
    base: role.instructions,
    skillsSection,
    guidanceSection,
    memorySection: memorySection.text,
  })
  const { resourceId, threadId } = agentMemoryKeys(workspaceId, contextTaskId, role.role)
  const runId = randomUUID()
  // 月度预算保护：Expert / Agent Token 已超限时暂停新运行，并通知工作区 owner/admin。
  await assertAgentRunBudgetAvailable({
    expert,
    agentId: input.initiatedByAgentId ?? null,
    task,
    project,
    runId,
  })
  const startedAtMs = Date.now()
  const startedAt = new Date(startedAtMs).toISOString()
  const controller = new AbortController()
  activeRuns.set(runId, { controller, taskId: contextTaskId })

  let text = ''
  let inputTokens: number | null = null
  let outputTokens: number | null = null
  let traceId: string | null = null
  let spanId: string | null = null
  let agentKey: string | null = null
  let workspaceMastra: ReturnType<typeof getWorkspaceMastra> | null = null
  const changedFiles = new Map<string, string>()

  // 用量账本上下文：taskId 仅存真实任务 id（项目直接对话为 null），projectId 独立记录。
  const usageContext = {
    workspaceId,
    projectId: task?.projectId ?? project?.id ?? null,
    taskId: task?.id ?? null,
    runId,
    role: role.role,
    actorName: role.actorName,
    expertId: expert?.id ?? null,
    agentId: input.initiatedByAgentId ?? null,
    provider: providerFromModel(role.model),
    model: role.model,
  }
  let activeStreamStartMs: number | null = null
  let stepSequence = 0
  let lastStepFailed = false
  const persistUsage = async (input: ModelUsageInput): Promise<void> => {
    try {
      await recordModelUsage(input)
    } catch (cause) {
      // 账本写入失败只记录诊断日志，不影响主运行结果。
      console.warn(
        `[agent] 用量账本写入失败（run ${runId.slice(0, 8)}）:`,
        cause instanceof Error ? cause.message : String(cause),
      )
    }
  }
  const emitEventSafely = async (input: AgentRunEventInput): Promise<void> => {
    try {
      await emitAgentRunEvent(input)
    } catch (cause) {
      console.warn(
        `[agent] 运行事件发布失败（run ${runId.slice(0, 8)}）:`,
        cause instanceof Error ? cause.message : String(cause),
      )
    }
  }
  const handleUsageStep = async (step: unknown): Promise<void> => {
    const built = buildStepUsageInput(step, usageContext, Date.now())
    await persistUsage(built)
    if (built.status === 'failed') lastStepFailed = true
    stepSequence += 1
    await emitEventSafely({
      runId,
      taskId: contextTaskId,
      role: role.role,
      type: 'step_finished',
      model: role.model,
      inputTokens: built.inputTokens,
      outputTokens: built.outputTokens,
      durationMs: built.durationMs,
      stepIndex: stepSequence,
      reason: built.status,
      error: built.errorSummary,
    })
  }

  await startAgentRun({
    runId,
    taskId: contextTaskId,
    projectId: task?.projectId ?? project?.id ?? null,
    workspaceId,
    role: role.role,
    actorName: role.actorName,
    model: role.model,
    status: 'running',
    lifecycleState: 'running',
    transitions: [],
    startedAt,
    endedAt: null,
    durationMs: null,
    inputTokens: null,
    outputTokens: null,
    totalTokens: null,
    traceId: null,
    spanId: null,
    resourceId,
    threadId,
    changedFiles: [],
    error: null,
    failureCategory: null,
    errorSummary: null,
    memoId: null,
    submissionId: null,
    reviewId: null,
    previousRunId: input.previousRunId ?? null,
    expertId: expert?.id ?? null,
    expertName: expert?.name ?? null,
    orphanedAt: null,
    roleTemplateVersion: effectiveConfig.roleTemplateVersion,
    modelSource: effectiveConfig.modelSource,
    policySnapshot: effectiveConfig.policySnapshot as unknown as Record<string, unknown>,
    automationId: input.automationId ?? null,
    guidanceSource: effectiveGuidance.source,
    guidanceVersion: effectiveGuidance.version,
    mcpConnectorIds: null,
    skillIds: resolvedSkills.map((skill) => skill.id),
    skillVersions: skillVersionRefs(resolvedSkills),
  })

  await emitAgentRunEvent({
    runId,
    taskId: contextTaskId,
    role: role.role,
    type: 'started',
    model: role.model,
  })

  try {
    const context =
      task !== null
        ? await buildAgentContext(task, {
            extraInstructions: input.extraInstructions,
            taskDirective: TASK_DIRECTIVES[role.role],
          })
        : await buildProjectChatContext(project as Project, {
            extraInstructions: input.extraInstructions,
            taskDirective: TASK_DIRECTIVES[role.role],
          })

    const allTools = createAgentTools({
      taskId: contextTaskId,
      taskTitle: task?.title ?? project?.name ?? 'Project chat',
      runId,
      signal: controller.signal,
      role: role.role,
      policy: effectiveConfig.policy,
      memoryEntries: visibleMemoryEntries,
      expertId: expert?.id ?? null,
      onFileWrite: (relativePath, content) => {
        changedFiles.set(relativePath, content)
      },
    })
    const selectedTools: Record<string, (typeof allTools)[keyof typeof allTools]> = {}
    // 无任务卡的直接对话不启用会写回任务协作记录 / 审批的工具，避免产生无归属数据。
    if (task !== null) {
      const toolAllowlist =
        input.automationAllowedTools !== undefined &&
        input.automationAllowedTools !== null &&
        input.automationAllowedTools.length > 0
          ? new Set(input.automationAllowedTools)
          : null
      const denyHighRisk = input.automationApprovalPolicy === 'deny_high_risk'
      for (const name of role.tools) {
        if (toolAllowlist !== null && !toolAllowlist.has(name)) continue
        if (denyHighRisk && APPROVAL_REQUIRED_TOOLS.has(name)) {
          continue
        }
        const tool = allTools[name as keyof typeof allTools]
        if (tool !== undefined) selectedTools[name] = tool
      }
    }
    // 外部 MCP connectors（P1-5）：管理员白名单 + 只读 / 审批策略过滤；失败不阻断主运行。
    const connectorRuntime = await createMcpConnectorTools({
      role: role.role,
      actorName: role.actorName,
      expertId: expert?.id ?? null,
      triggerUserId: input.triggerUserId ?? null,
    }).catch((cause) => ({
      tools: {} as Record<string, unknown>,
      connectorIds: [] as string[],
      errors: [{ connectorId: '*', error: cause instanceof Error ? cause.message : String(cause) }],
    }))
    for (const [name, tool] of Object.entries(connectorRuntime.tools)) {
      ;(selectedTools as Record<string, unknown>)[name] = tool
    }

    const instrumentedTools = instrumentToolsWithEvents(
      selectedTools,
      async (event) => {
        await emitEventSafely({
          runId,
          taskId: contextTaskId,
          role: role.role,
          type: event.type,
          model: role.model,
          toolName: event.toolName,
          durationMs: event.durationMs ?? null,
          exitCode: event.exitCode ?? null,
          contentHash: event.contentHash ?? null,
          error: event.error ?? null,
          reason: event.reason ?? null,
        })
      },
      { role: role.role, policy: effectiveConfig.policy },
    )

    workspaceMastra = getWorkspaceMastra(getDataDir())
    const agent = new Agent({
      id: role.name,
      name: role.actorName,
      instructions: effectiveInstructions,
      model: resolveModelRuntimeConfig(role.model),
      memory: workspaceMastra.memory,
      tools: Object.keys(instrumentedTools).length > 0 ? instrumentedTools : undefined,
    })
    // 每次运行的 Agent 闭包绑定本次任务的工具 / 信号；注册到工作区 Mastra 实例以共享 storage / memory / observability。
    agentKey = `${role.role}:${runId}`
    workspaceMastra.mastra.addAgent(agent, agentKey)
    const runtimeAgent = workspaceMastra.mastra.getAgent(agentKey)

    activeStreamStartMs = Date.now()
    const stream = await runtimeAgent.stream(context.prompt, {
      abortSignal: controller.signal,
      memory: { resource: resourceId, thread: threadId },
      maxSteps: role.maxSteps,
      onStepFinish: async (step: unknown) => {
        await handleUsageStep(step)
      },
    })
    traceId = typeof stream.traceId === 'string' ? stream.traceId : null
    spanId = typeof stream.spanId === 'string' ? stream.spanId : null

    // 把模型的小块 token 合并成约 100 字符的 delta 再发布，避免每条订阅消息只有几个字符。
    let pendingDelta = ''
    const flushDelta = async (): Promise<void> => {
      if (pendingDelta.length === 0) return
      const delta = pendingDelta
      pendingDelta = ''
      await emitAgentRunEvent({
        runId,
        taskId: contextTaskId,
        role: role.role,
        type: 'delta',
        model: role.model,
        delta,
        durationMs: Date.now() - startedAtMs,
      })
    }

    for await (const chunk of stream.textStream) {
      if (controller.signal.aborted) throw new Error('Agent 运行已取消')
      if (typeof chunk !== 'string' || chunk.length === 0) continue
      text += chunk
      pendingDelta += chunk
      if (pendingDelta.length >= 100) await flushDelta()
    }
    activeStreamStartMs = null
    await flushDelta()

    if (controller.signal.aborted) throw new Error('Agent 运行已取消')

    const usage = await stream.usage
    inputTokens = typeof usage?.inputTokens === 'number' ? usage.inputTokens : null
    outputTokens = typeof usage?.outputTokens === 'number' ? usage.outputTokens : null

    // 模型在工具循环中耗尽步数（只输出 tool-call / reasoning，没有正文）时，
    // 禁用工具并发起一次「收尾生成」，只使用当前任务的上下文（不重放记忆历史），
    // 避免 reviewer / research 等只读角色返回「未返回任何内容」。
    if (text.trim().length === 0) {
      console.warn(
        `[agent] ${role.role} ${runId.slice(0, 8)} returned empty text after tool loop (maxSteps=${role.maxSteps}); retrying with toolChoice=none`,
      )
      const fallbackPrompt = [
        context.prompt,
        '',
        '【收尾指令】上一轮工具调用已达到步数上限，且没有输出任何正文。',
        '请不要再调用任何工具，直接基于以上上下文与已提供的协作记录输出完整的最终结果。',
        TASK_DIRECTIVES[role.role],
      ].join('\n')
      activeStreamStartMs = Date.now()
      const fallbackStream = await runtimeAgent.stream(fallbackPrompt, {
        abortSignal: controller.signal,
        maxSteps: 1,
        toolChoice: 'none',
        onStepFinish: async (step: unknown) => {
          await handleUsageStep(step)
        },
      })
      for await (const chunk of fallbackStream.textStream) {
        if (controller.signal.aborted) throw new Error('Agent 运行已取消')
        if (typeof chunk !== 'string' || chunk.length === 0) continue
        text += chunk
        pendingDelta += chunk
        if (pendingDelta.length >= 100) await flushDelta()
      }
      activeStreamStartMs = null
      await flushDelta()
      if (controller.signal.aborted) throw new Error('Agent 运行已取消')
      const fallbackUsage = await fallbackStream.usage
      if (typeof fallbackUsage?.inputTokens === 'number') {
        inputTokens = (inputTokens ?? 0) + fallbackUsage.inputTokens
      }
      if (typeof fallbackUsage?.outputTokens === 'number') {
        outputTokens = (outputTokens ?? 0) + fallbackUsage.outputTokens
      }
    }

    const totalTokens =
      inputTokens !== null && outputTokens !== null ? inputTokens + outputTokens : null

    const body = text.trim()
    if (body.length === 0) throw new Error(`${role.role} Agent 未返回任何内容`)

    const agentActor = { kind: 'agent' as const, name: role.actorName, modelId: role.model }
    let memo: Memo | null = null
    let review: Review | null = null
    let submission: Submission | null = null

    // 只有关联了真实任务卡时才写回 Memo / Review / Submission；项目直接对话为临时回复。
    if (task !== null) {
      if (role.outputKind === 'review') {
        review = await createReview({
          taskId: task.id,
          body,
          kind: 'detail',
          rating: parseReviewRating(body),
          actor: agentActor,
        })
      } else {
        memo = await createMemo({
          taskId: task.id,
          title: `${role.titlePrefix}${task.title}（${role.actorName}）`,
          body,
          actor: agentActor,
        })
      }
    }

    const sortedChanges = [...changedFiles.entries()].sort(([a], [b]) => a.localeCompare(b))
    if (task !== null && role.role === 'coding' && sortedChanges.length > 0) {
      const combined = sortedChanges.map(([path, content]) => `--- ${path}\n${content}`).join('\n')
      const digest = createHash('sha256').update(combined).digest('hex')
      const fileList = sortedChanges.map(([path]) => path).join(', ')
      submission = await createSubmission({
        taskId: task.id,
        hash: `sha256:${digest}`,
        machine: `server-agent / ${role.actorName} / workspace ${workspaceId}`,
        note: `由 ${role.actorName} 修改 ${sortedChanges.length} 个文件：${fileList}\n\n${body.slice(0, 1000)}`,
        actor: agentActor,
      })
    }
    const durationMs = Date.now() - startedAtMs
    const endedAt = new Date().toISOString()

    await finishAgentRun(
      runId,
      {
        status: 'completed',
        endedAt,
        durationMs,
        inputTokens,
        outputTokens,
        totalTokens,
        traceId,
        spanId,
        changedFiles: sortedChanges.map(([path]) => path),
        error: null,
        failureCategory: null,
        errorSummary: null,
        memoId: memo?.id ?? null,
        submissionId: submission?.id ?? null,
        reviewId: review?.id ?? null,
        mcpConnectorIds: connectorRuntime.connectorIds,
      },
      { reason: 'completed' },
    )
    // 让 Mastra Observability 的 span 批次立即落库（失败不影响运行结果）。
    try {
      await workspaceMastra.mastra.observability.flush()
    } catch {
      // ignore
    }

    await emitAgentRunEvent({
      runId,
      taskId: contextTaskId,
      role: role.role,
      type: 'completed',
      model: role.model,
      inputTokens,
      outputTokens,
      durationMs,
    })
    // KDEC-2：默认后处理提取关键决策证据（不阻断运行；测试环境与显式 off 时跳过）。
    if (task !== null && shouldAutoExtractKeyDecisions()) {
      void extractKeyDecisionsForRun(runId).catch((cause) => {
        console.warn(
          `[kdec] 关键决策证据提取失败（run ${runId.slice(0, 8)}）:`,
          cause instanceof Error ? cause.message : String(cause),
        )
      })
    }
    await notifyAgentBudgetAlertsSafe({
      expert,
      agentId: input.initiatedByAgentId ?? null,
      task,
      project,
      runId,
    })

    return {
      runId,
      taskId: contextTaskId,
      role: role.role,
      model: role.model,
      text: body,
      durationMs,
      inputTokens,
      outputTokens,
      memo,
      submission,
      review,
      previousRunId: input.previousRunId ?? null,
      changedFiles: sortedChanges.map(([path]) => path),
      context: context.stats,
    }
  } catch (cause) {
    const message = cause instanceof Error ? cause.message : String(cause)
    const aborted = controller.signal.aborted || /abort|cancel|取消/i.test(message)
    const failureStatus: 'cancelled' | 'failed' = aborted ? 'cancelled' : 'failed'
    const status: AgentRunStatus = failureStatus
    const baseDiagnostics = buildAgentFailureDiagnostics(cause, { aborted })
    // 模型 step 已返回 finishReason=error 时，后续空输出/收尾失败应归类为 model_error 而非 empty_response。
    const diagnostics =
      baseDiagnostics.category === 'empty_response' && lastStepFailed
        ? { ...baseDiagnostics, category: 'model_error' as const }
        : baseDiagnostics
    const durationMs = Date.now() - startedAtMs
    // 仅当异常/取消发生在一次模型流活跃期间（或兜底流期间）时记录一条无 token 的失败/取消调用；
    // 若失败发生在上下文装配等模型调用之前，不伪造账本记录。
    if (activeStreamStartMs !== null) {
      const failedStreamStartMs = activeStreamStartMs
      activeStreamStartMs = null
      await persistUsage(
        buildFailureUsageInput(usageContext, {
          status: failureStatus,
          startedAtMs: failedStreamStartMs,
          finishedAtMs: Date.now(),
          error: message,
        }),
      )
    }
    try {
      await finishAgentRun(
        runId,
        {
          status,
          endedAt: new Date().toISOString(),
          durationMs,
          inputTokens,
          outputTokens,
          totalTokens:
            inputTokens !== null && outputTokens !== null ? inputTokens + outputTokens : null,
          traceId,
          spanId,
          changedFiles: [...changedFiles.keys()].sort(),
          error: diagnostics.errorSummary,
          failureCategory: diagnostics.category,
          errorSummary: diagnostics.errorSummary,
          memoId: null,
          submissionId: null,
          reviewId: null,
        },
        { reason: diagnostics.category },
      )
      if (workspaceMastra !== null) await workspaceMastra.mastra.observability.flush()
    } catch {
      // 记录失败不覆盖原始异常
    }
    await emitAgentRunEvent({
      runId,
      taskId: contextTaskId,
      role: role.role,
      type: aborted ? 'cancelled' : 'failed',
      model: role.model,
      error: aborted ? null : diagnostics.errorSummary,
      reason: diagnostics.category,
      inputTokens,
      outputTokens,
      durationMs,
    })
    await notifyAgentBudgetAlertsSafe({
      expert,
      agentId: input.initiatedByAgentId ?? null,
      task,
      project,
      runId,
    })
    if (aborted) throw new Error('Agent 运行已取消')
    throw cause
  } finally {
    if (workspaceMastra !== null && agentKey !== null) {
      try {
        workspaceMastra.mastra.removeAgent(agentKey)
      } catch {
        // ignore
      }
    }
    activeRuns.delete(runId)
  }
}

/** 兼容 Step A 的 plan 角色入口。 */
export async function runPlanAgent(input: RunPlanAgentInput): Promise<AgentRunResult> {
  return runAgent({
    taskId: input.taskId,
    role: 'plan',
    extraInstructions: input.extraInstructions,
    expertId: input.expertId ?? null,
    initiatedByAgentId: input.initiatedByAgentId ?? null,
    triggerUserId: input.triggerUserId ?? null,
  })
}

/** 一条 trace 中的 span 摘要。 */
export interface AgentTraceSpanInfo {
  spanId: string
  parentSpanId: string | null
  name: string
  spanType: string
  startedAt: string
  endedAt: string | null
  durationMs: number | null
  model: string | null
  provider: string | null
}

/** Trace 查询上限：默认 200，可由 WORKING_PLANE_AGENT_TRACE_MAX_SPANS 配置，夹取 1..1000。 */
export function getAgentRunTraceSpanLimit(raw?: number | null): number {
  const env = Number.parseInt(process.env.WORKING_PLANE_AGENT_TRACE_MAX_SPANS ?? '', 10)
  const fallback = Number.isFinite(env) && env > 0 ? env : 200
  const requested =
    raw !== undefined && raw !== null && Number.isFinite(raw) ? Math.trunc(raw) : fallback
  return Math.min(1000, Math.max(1, requested))
}

/** Trace 截断纯函数（便于测试）：按 limit 截取并返回总数/截断标记。 */
export function sliceTraceSpans<T>(
  spans: readonly T[],
  limit: number,
): { spans: T[]; totalSpans: number; truncated: boolean } {
  const bounded = Math.min(1000, Math.max(1, Math.trunc(limit)))
  const sliced = spans.slice(0, bounded)
  return { spans: sliced, totalSpans: spans.length, truncated: spans.length > sliced.length }
}

/** 查询一次运行的 Mastra Observability trace（span 树，带上限截断与总数元信息）。 */
export async function getAgentRunTrace(
  runId: string,
  options: { limit?: number | null } = {},
): Promise<{
  runId: string
  traceId: string | null
  spans: AgentTraceSpanInfo[]
  totalSpans: number
  truncated: boolean
  limit: number
} | null> {
  const limit = getAgentRunTraceSpanLimit(options.limit)
  const record = await getAgentRunRecord(runId)
  if (record === null) return null
  if (record.traceId === null) {
    return { runId, traceId: null, spans: [], totalSpans: 0, truncated: false, limit }
  }
  const workspaceMastra = getWorkspaceMastra(getDataDir())
  try {
    await workspaceMastra.mastra.observability.flush()
  } catch {
    // ignore flush errors
  }
  const store = await workspaceMastra.storage.getStore('observability')
  if (!store) {
    return { runId, traceId: record.traceId, spans: [], totalSpans: 0, truncated: false, limit }
  }
  const trace = await store.getTrace({ traceId: record.traceId })
  const toIso = (value: unknown): string | null => {
    if (value instanceof Date) return value.toISOString()
    if (typeof value === 'string' && value.length > 0) return value
    return null
  }
  const rawSpans = trace?.spans ?? []
  const sliced = sliceTraceSpans(rawSpans, limit)
  const totalSpans = sliced.totalSpans
  const spans: AgentTraceSpanInfo[] = sliced.spans.map((raw) => {
    const span = raw as unknown as Record<string, unknown>
    const started = toIso(span.startedAt) ?? record.startedAt
    const ended = toIso(span.endedAt)
    const rawDuration = span.durationMs
    let durationMs: number | null = typeof rawDuration === 'number' ? rawDuration : null
    if (durationMs === null && span.startedAt instanceof Date && span.endedAt instanceof Date) {
      durationMs = span.endedAt.getTime() - span.startedAt.getTime()
    }
    return {
      spanId: typeof span.spanId === 'string' ? span.spanId : '',
      parentSpanId: typeof span.parentSpanId === 'string' ? span.parentSpanId : null,
      name: typeof span.name === 'string' ? span.name : '',
      spanType: typeof span.spanType === 'string' ? span.spanType : '',
      startedAt: started,
      endedAt: ended,
      durationMs,
      model: typeof span.model === 'string' ? span.model : null,
      provider: typeof span.provider === 'string' ? span.provider : null,
    }
  })
  return {
    runId,
    traceId: record.traceId,
    spans,
    totalSpans,
    truncated: sliced.truncated,
    limit,
  }
}

export { listAgentRunRecords, type AgentRunRecord }
export type { AgentRole, AgentRoleDefinition }
