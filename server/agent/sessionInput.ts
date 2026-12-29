/**
 * Agent Needs Input 会话交互（Plane 吸纳 P1-3b）：
 * - requestAgentInput：将运行中的 run 置为 waiting_input，并写入 elicitation 事件（含 prompt）；
 * - submitAgentInput：在 waiting_input 状态下记录用户回复（waiting_resumed 事件），
 *   取消旧等待运行并以回复作为额外指令启动续跑（新 run 通过 previousRunId 关联旧 run）。
 *
 * 不伪造模型执行：真正续跑复用 runAgent，仍需通过权限 / 预算 / 专家校验。
 */
import { getAgentRunRecord, transitionAgentRunState, type AgentRunRecord } from './runs'
import { emitAgentRunEvent } from './events'
import { isAgentRole, type AgentRole } from './config'
import { runAgent, type AgentRunResult } from './runtime'

function validatePrompt(raw: string, label: string): string {
  const text = raw.trim()
  if (text.length === 0) throw new Error(`${label}不能为空`)
  if (text.length > 2000) throw new Error(`${label}不能超过 2000 个字符`)
  return text
}

/** 将一次运行标记为 waiting_input（Needs Input）并写入 elicitation 事件。 */
export async function requestAgentInput(
  runId: string,
  prompt: string,
): Promise<AgentRunRecord> {
  const text = validatePrompt(prompt, 'Needs Input 提示')
  const record = await getAgentRunRecord(runId)
  if (record === null) throw new Error('运行记录不存在')
  if (record.lifecycleState === 'waiting_input') {
    // 幂等：已经等待输入时只补发提示事件（仍保留 seq/afterSeq 顺序）。
    await emitAgentRunEvent({
      runId: record.runId,
      taskId: record.taskId,
      role: record.role,
      type: 'waiting_input',
      activityType: 'elicitation',
      model: record.model,
      lifecycleState: 'waiting_input',
      reason: 'needs_input',
      message: text,
    })
    return record
  }
  if (record.lifecycleState !== 'running') {
    throw new Error(`当前运行状态为 ${record.lifecycleState}，只有运行中的 Agent 可以请求输入`)
  }
  const updated = await transitionAgentRunState(record.runId, 'waiting_input', {
    reason: 'needs_input',
    actor: 'user',
    detail: text.slice(0, 300),
  })
  await emitAgentRunEvent({
    runId: updated.runId,
    taskId: updated.taskId,
    role: updated.role,
    type: 'waiting_input',
    activityType: 'elicitation',
    model: updated.model,
    lifecycleState: 'waiting_input',
    reason: 'needs_input',
    message: text,
  })
  return updated
}

export interface SubmitAgentInputOptions {
  /** 可选：覆盖续跑使用的专家（无专家时跟随原运行）。 */
  expertId?: string | null
  /** 若由 Agent Token 触发续跑，记录 Token id（用于 Agent 月度预算）。 */
  initiatedByAgentId?: string | null
  /** 触发续跑的 Human 用户 id（用于按触发人的 MCP 凭据策略）。 */
  triggerUserId?: string | null
  /** 测试注入：替换续跑使用的 runAgent。 */
  runner?: typeof runAgent
}

/**
 * 提交 Needs Input 回复并续跑：
 * - 旧等待运行写入 waiting_resumed 事件后标记为 cancelled（reason=needs_input_answered）；
 * - 以回复作为额外指令启动新 run，previousRunId 指向旧 run，返回新 run 结果。
 */
export async function submitAgentInput(
  runId: string,
  input: string,
  options: SubmitAgentInputOptions = {},
): Promise<AgentRunResult> {
  const text = validatePrompt(input, '回复内容')
  const source = await getAgentRunRecord(runId)
  if (source === null) throw new Error('运行记录不存在')
  if (source.lifecycleState !== 'waiting_input') {
    throw new Error(`运行当前状态为 ${source.lifecycleState}，不在等待输入状态（Needs Input）`)
  }
  const role = source.role.trim().toLowerCase()
  if (!isAgentRole(role)) {
    throw new Error(`原运行角色不合法，无法续跑：${source.role}`)
  }
  await emitAgentRunEvent({
    runId: source.runId,
    taskId: source.taskId,
    role: source.role,
    type: 'waiting_resumed',
    activityType: 'response',
    model: source.model,
    lifecycleState: 'waiting_input',
    reason: 'user_input',
    message: text,
  })
  await transitionAgentRunState(source.runId, 'cancelled', {
    reason: 'needs_input_answered',
    actor: 'user',
    detail: `用户回复后启动续跑（${text.slice(0, 120)}）`,
  })
  const isProjectRun = source.taskId.startsWith('project:')
  const taskId = isProjectRun ? null : source.taskId
  const projectId = isProjectRun ? source.taskId.slice('project:'.length) : null
  const expertId = options.expertId !== undefined ? options.expertId : (source.expertId ?? null)
  const runner = options.runner ?? runAgent
  return runner({
    taskId,
    projectId,
    role: role as AgentRole,
    extraInstructions: `[Needs Input 回复]\n${text}`,
    previousRunId: source.runId,
    expertId,
    initiatedByAgentId: options.initiatedByAgentId ?? null,
    triggerUserId: options.triggerUserId ?? null,
  })
}
