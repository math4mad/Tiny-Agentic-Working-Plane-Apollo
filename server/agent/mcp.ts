/**
 * Working Plane Agent MCP Server（Mastra `MCPServer`，Streamable HTTP，挂载在 `/agent-mcp`）。
 *
 * - 工具：ask_plan_agent / ask_coding_agent / ask_test_agent / ask_reviewer_agent /
 *   ask_research_agent 以及 run_team_pipeline；
 * - 鉴权：复用 Apollo 的 Agent Token（Authorization: Bearer wp_agent_...）或 Human Cookie 会话；
 *   工作区由 Token / 请求头绑定（resolveRequestWorkspace）；
 * - 授权：Agent Token 调用角色工具需要 `TASKS_WRITE` + `ACTIVITY_WRITE`，任务可见性沿用 `canViewTask`；
 * - 写操作全部走现有领域函数（与 Apollo GraphQL 相同的 Memo / Submission / Review 存储）。
 */
import type { IncomingMessage, ServerResponse } from 'node:http'
import { MCPServer } from '@mastra/mcp'
import { createTool } from '@mastra/core/tools'
import { z } from 'zod'
import { canViewTask } from '../taskAccess'
import type { GraphQLContext } from '../context'
import { resolveContextParts } from '../context'
import { getTask } from '../tasks'
import { runWithWorkspace, type WorkspaceRuntime } from '../storage'
import { resolveRequestWorkspace } from '../workspaces'
import { isAgentRole, type AgentRole } from './config'
import { runTeamPipeline } from './pipeline'
import { runAgent, type AgentRunResult } from './runtime'

interface WorkingPlaneMcpContext {
  workspaceId: string
  runtime: WorkspaceRuntime
  isHuman: boolean
  actorName: string
  scopes: string[]
  access: Pick<GraphQLContext, 'user' | 'agent'>
}

const TRUSTED_CONTEXT_SYMBOL = Symbol.for('mastra.mcp.trustedRequestContext')

type ToolExecuteContext = {
  requestContext?: { get: (key: string) => unknown }
  mcp?: { extra?: { authInfo?: { extra?: Record<string, unknown> } } }
}

function readWorkingPlaneContext(context: unknown): WorkingPlaneMcpContext {
  const ctx = context as ToolExecuteContext | undefined
  const fromRequest = ctx?.requestContext?.get('workingPlane') as WorkingPlaneMcpContext | undefined
  if (fromRequest !== undefined && fromRequest !== null) return fromRequest
  throw new Error('UNAUTHENTICATED：MCP 请求缺少 Working Plane 身份上下文')
}

function requireRunScopes(wp: WorkingPlaneMcpContext): void {
  if (wp.isHuman) return
  for (const scope of ['TASKS_WRITE', 'ACTIVITY_WRITE'] as const) {
    if (!wp.scopes.includes(scope)) {
      throw new Error(`FORBIDDEN：Agent Token 缺少权限：${scope}`)
    }
  }
}

async function requireVisibleTaskId(wp: WorkingPlaneMcpContext, taskId: string): Promise<string> {
  const task = await getTask(taskId)
  if (task === null || !canViewTask(task, wp.access)) {
    throw new Error('FORBIDDEN：任务不存在或无权访问')
  }
  return task.id
}

function clip(text: string, limit: number): string {
  return text.length <= limit ? text : `${text.slice(0, limit)}\n…（已截断，原文 ${text.length} 字符）`
}

/** 把一次 Agent 运行结果压成 MCP 工具返回值（Markdown 文本）。 */
function formatRunResult(result: AgentRunResult): string {
  const lines = [
    `role: ${result.role}`,
    `model: ${result.model}`,
    `runId: ${result.runId}`,
    `durationMs: ${result.durationMs}`,
    `tokens: input=${result.inputTokens ?? 'n/a'} output=${result.outputTokens ?? 'n/a'}`,
  ]
  if (result.changedFiles.length > 0) lines.push(`changedFiles: ${result.changedFiles.join(', ')}`)
  if (result.memo !== null) lines.push(`memo: ${result.memo.id} | ${result.memo.title}`)
  if (result.submission !== null) lines.push(`submission: ${result.submission.id} | ${result.submission.hash}`)
  if (result.review !== null) lines.push(`review: ${result.review.id} | rating=${result.review.rating}/5`)
  lines.push('', '---', '', clip(result.text, 8_000))
  return lines.join('\n')
}

const runInputSchema = z.object({
  taskId: z.string().min(1).describe('Working Plane 任务卡 id'),
  extraInstructions: z.string().optional().describe('可选：追加给 Agent 的补充指令'),
})

function createAskRoleTool(role: AgentRole) {
  return createTool({
    id: `ask_${role}_agent`,
    description: `以 ${role} 角色运行服务端 Agent：读取工作区上下文与任务历史，写入协作记录并返回文本结果。需要 Agent Token 具备 TASKS_WRITE + ACTIVITY_WRITE。`,
    inputSchema: runInputSchema,
    execute: async (input, context) => {
      const wp = readWorkingPlaneContext(context)
      requireRunScopes(wp)
      return await runWithWorkspace(wp.runtime, async () => {
        const taskId = await requireVisibleTaskId(wp, input.taskId)
        const result = await runAgent({
          taskId,
          role,
          extraInstructions: input.extraInstructions ?? null,
        })
        return formatRunResult(result)
      })
    },
  })
}

const pipelineInputSchema = z.object({
  taskId: z.string().min(1).describe('Working Plane 任务卡 id'),
  roles: z
    .array(z.string())
    .optional()
    .describe('可选：角色顺序（plan/coding/test/reviewer/research）；省略时按 Task.team 或默认四级流水线'),
  extraInstructions: z.string().optional().describe('可选：追加给每个角色的补充指令'),
})

const runTeamPipelineTool = createTool({
  id: 'run_team_pipeline',
  description:
    '在同一个任务上依次运行多个角色（默认 plan → coding → test → reviewer），每一步写回 Memo / Submission / Review。需要 TASKS_WRITE + ACTIVITY_WRITE。',
  inputSchema: pipelineInputSchema,
  execute: async (input, context) => {
    const wp = readWorkingPlaneContext(context)
    requireRunScopes(wp)
    const roles: AgentRole[] = []
    for (const raw of input.roles ?? []) {
      const role = raw.trim().toLowerCase()
      if (!isAgentRole(role)) throw new Error(`BAD_USER_INPUT：未知 Agent 角色：${raw}`)
      if (!roles.includes(role)) roles.push(role)
    }
    return await runWithWorkspace(wp.runtime, async () => {
      const taskId = await requireVisibleTaskId(wp, input.taskId)
      const result = await runTeamPipeline({
        taskId,
        roles: roles.length > 0 ? roles : undefined,
        extraInstructions: input.extraInstructions ?? null,
      })
      return [
        `taskId: ${result.taskId}`,
        `roles: ${result.roles.join(' → ')}`,
        '',
        ...result.runs.map((run, index) => `## ${index + 1}. ${run.role}\n\n${formatRunResult(run)}`),
      ].join('\n')
    })
  },
})

let cachedServer: MCPServer | null = null

/** 懒加载 Agent MCP Server 单例（工具列表不随请求变化；身份通过请求级 requestContext 传递）。 */
export function getAgentMcpServer(): MCPServer {
  if (cachedServer !== null) return cachedServer
  const tools = {
    ask_plan_agent: createAskRoleTool('plan'),
    ask_coding_agent: createAskRoleTool('coding'),
    ask_test_agent: createAskRoleTool('test'),
    ask_reviewer_agent: createAskRoleTool('reviewer'),
    ask_research_agent: createAskRoleTool('research'),
    run_team_pipeline: runTeamPipelineTool,
  }
  cachedServer = new MCPServer({
    id: 'working-plane-agents',
    name: 'Working Plane Agents',
    version: '1.0.0',
    description:
      '按角色调用 Working Plane 服务端 Agent（plan / coding / test / reviewer / research）与 Team 流水线；写操作沿用 Apollo 协作记录与任务可见性。',
    tools,
    // 兼容 2025-era 客户端（initialize → tools/list → tools/call 无状态请求），便于标准 MCP 客户端接入。
    legacy: 'stateless',
  })
  return cachedServer
}

/** 处理 `/agent-mcp` 的 Streamable HTTP 请求：解析身份/工作区 → 注入请求级上下文 → 交给 Mastra MCPServer。 */
export async function handleAgentMcpRequest(
  req: IncomingMessage,
  res: ServerResponse,
  url: URL,
): Promise<void> {
  if (url.pathname !== '/agent-mcp') {
    res.statusCode = 404
    res.setHeader('content-type', 'application/json; charset=utf-8')
    res.end(JSON.stringify({ error: 'Not found（MCP 端点为 /agent-mcp）' }))
    return
  }

  const runtime = await resolveRequestWorkspace(req)
  await runWithWorkspace(runtime, async () => {
    const parts = await resolveContextParts(req)
    if (parts.user === null && parts.agent === null) {
      res.statusCode = 401
      res.setHeader('content-type', 'application/json; charset=utf-8')
      res.end(
        JSON.stringify({
          error: 'UNAUTHENTICATED：请在 Authorization: Bearer wp_agent_... 提供 Agent Token（或携带登录会话 Cookie）',
        }),
      )
      return
    }

    const rawAuth = req.headers.authorization
    const token =
      typeof rawAuth === 'string' && /^Bearer\s+/i.test(rawAuth.trim())
        ? rawAuth.trim().replace(/^Bearer\s+/i, '')
        : 'cookie-session'

    const wpContext: WorkingPlaneMcpContext = {
      workspaceId: parts.workspaceId,
      runtime,
      isHuman: parts.user !== null,
      actorName: parts.actor.name,
      scopes: parts.agent?.scopes ?? [],
      access: { user: parts.user, agent: parts.agent },
    }
    // MCP Node handler 从 req.auth 读取 AuthInfo；Mastra 通过 trusted symbol 把应用上下文注入 requestContext。
    ;(req as IncomingMessage & { auth?: Record<string, unknown> }).auth = {
      token,
      clientId: parts.agent?.id ?? parts.user?.id ?? 'working-plane',
      scopes: parts.agent?.scopes ?? [],
      expiresAt: Math.floor(Date.now() / 1000) + 3600,
      resource: new URL(`http://${req.headers.host ?? 'localhost'}/agent-mcp`),
      extra: { workspaceId: parts.workspaceId, actorName: parts.actor.name },
      [TRUSTED_CONTEXT_SYMBOL]: { workingPlane: wpContext },
    }

    try {
      await getAgentMcpServer().startHTTP({
        url,
        httpPath: '/agent-mcp',
        req,
        res,
        options: { enableDnsRebindingProtection: false },
      })
    } catch (cause) {
      if (!res.headersSent) {
        res.statusCode = 500
        res.setHeader('content-type', 'application/json; charset=utf-8')
        res.end(JSON.stringify({ error: cause instanceof Error ? cause.message : String(cause) }))
      }
    }
  })
}
