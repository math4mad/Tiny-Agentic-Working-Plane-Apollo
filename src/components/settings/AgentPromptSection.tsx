/**
 * Agent 提示词：给其他 Agent 复制使用的说明，包含当前工作区名称与 workspaceId。
 */
import { useMemo, useState } from 'react'
import { useQuery } from '@apollo/client/react'
import { Check, Copy } from 'lucide-react'
import { WORKSPACE_QUERY } from '@/apollo/workspaceGraphql'
import { Button } from '@/components/ui/button'
import { useT } from '@/i18n'
import type { WorkspaceInfo } from '@/shared/workspaceApi'
import { SettingsSection } from './SettingsShared'

interface WorkspaceData {
  workspace: WorkspaceInfo
}

/** 生成给其他 Agent 的可复制提示词。 */
function buildAgentPrompt(workspace: WorkspaceInfo | null): string {
  const name = workspace?.name ?? 'Working Plane'
  const workspaceId = workspace?.workspaceId ?? '<workspaceId>'
  return `你是 Working Plane 的协作 Agent。

当前工作区：${name}
workspaceId：${workspaceId}
GraphQL 端点：${typeof window === 'undefined' ? '' : window.location.origin}/graphql
连接方式：通过 Working Plane 的 Apollo MCP Server（Streamable HTTP，默认 http://127.0.0.1:8001/mcp）使用 MCP 工具；或直接调用 GraphQL 并在请求头携带 Authorization: Bearer <你的 Agent Token>（Token 由 Human 在 Settings → Agent Connection 生成，且绑定到当前工作区）。

请按以下规则工作：
1. 先调用 ListWorkspaceOrg 查看当前工作区的 Area / Project，再调用 ListTasks 搜索已有任务，避免重复创建。
2. 任务卡（Task）是交接载体：CreateTask 时写清标题、上下文与验收标准（notes），以及 Team 角色配置 team（role / assignee / kind: human|agent / modelId，常见角色 plan、worker、reviewer）。指示/上下文/证据分别放在 notes、Memo、Submission 中。
3. 开始处理任务前先 ClaimTask 认领（Agent 认领会自动将 open 置为 in_progress，并写入一条「接收任务」提交记录）；更新任务前先 GetTask 读取 version，并在 UpdateTask 中传入 expectedVersion，遇到版本冲突请重新读取并合并后重试。
4. 工作过程中用 CreateMemo 记录调研与决策；完成后用 CreateSubmission 写回 hash / machine / note 证据，再将 status 设为 review（SubmitTaskForReview 或 UpdateTask）等待评审，触发 doing->review 钩子；评审通过后再将 status 设为 completed。
5. 需要评审 / 记录评审意见时用 CreateReview（rating 1–5，kind: short|detail）；查看任务记录用 GetActivity，读取正文用 ReadMemoBody / ReadReviewBody。
6. 遇到 FORBIDDEN 且 requiredScope 缺失，请告知 Human 需要补充的 scope；遇到 UNAUTHENTICATED 请让 Human 提供有效的 Agent Token。不要把 Token 泄露到日志或输出中。
7. 只操作当前 workspace 绑定 Token 可见的数据，不要尝试访问服务器路径或其他工作区。
8. 聚合提案（Proposal）有稳定 URI：workingplane://workspace/<workspaceId>/proposal/<proposalId>（GraphQL Proposal.uri / MCP GetProposal）；用 ListProposals / GetProposal 读取，CreateProposal / UpdateProposal 维护目标与状态，任务通过 proposalId 归属提案。引用提案时请拷贝完整 URI，不要只写标题。
9. 研究报告（Research）有稳定 URI：workingplane://workspace/<workspaceId>/research/<researchId>（Research 附件与旧报告通用；GraphQL ResearchReport.uri / Attachment.researchUri / MCP GetResearch）；用 ListAttachments(kind: "research") / ListResearchReports / GetResearch 读取；附件正文取 bodyUrl，旧报告正文用 researchBody(id)。Research 文件目录统一为 .agentworkingplane/Research/*.md（不再写入 docs/）；不要用 Research/<文件名> 这类文件路径引用报告。
10. Stage 阶段报告与 Research 调研目录统一存放在工作区数据目录（.agentworkingplane/Stage/*.md、.agentworkingplane/Research/*.md）；不再写入 docs/ 或仓库根 Stage/，docs/ 仅用于项目文档。编写时统一写入 .agentworkingplane/Stage/<name>.md 或 .agentworkingplane/Research/<name>.md；读取可调用 GraphQL stages / stageBody / researchReports / researchBody 或 MCP REPO_READ / Research 工具。

更多细节见项目 skills/working-plane/SKILL.md。`
}

/** Agent 提示词设置分区。 */
export function AgentPromptSection() {
  const { t } = useT()
  const { data } = useQuery<WorkspaceData>(WORKSPACE_QUERY, { fetchPolicy: 'network-only' })
  const prompt = useMemo(() => buildAgentPrompt(data?.workspace ?? null), [data?.workspace])
  const [copied, setCopied] = useState(false)

  async function copyPrompt(): Promise<void> {
    try {
      await navigator.clipboard.writeText(prompt)
      setCopied(true)
      window.setTimeout(() => setCopied(false), 1500)
    } catch {
      // 剪贴板不可用时用户仍可手动复制下方文本。
    }
  }

  return (
    <SettingsSection
      title={t('Agent 提示词')}
      hint={t('供其他 Agent 复制使用；提示词会带上当前工作区名称与 workspaceId。')}
      scope="workspace"
      action={
        <Button variant="outline" size="xs" className="gap-1" onClick={() => void copyPrompt()}>
          {copied ? <Check className="size-3" /> : <Copy className="size-3" />}
          {copied ? t('已复制') : t('复制提示词')}
        </Button>
      }
    >
      <pre className="max-h-80 overflow-auto rounded-xl border border-border/80 bg-card p-3 font-mono text-[11px] leading-relaxed whitespace-pre-wrap text-foreground/85">
        {prompt}
      </pre>
    </SettingsSection>
  )
}
