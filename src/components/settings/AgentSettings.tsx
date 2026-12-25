/**
 * Agent 连接设置：管理 Agent API Token 与权限范围（B/S 模式的 Agent 接入入口）。
 *
 * 旧 TinyJS 桌面端本地 MCP 状态面板已随桌面桥退场移除；外部 Agent 使用
 * Apollo MCP Server / GraphQL Bearer Token 接入（见 mcp/README.md）。
 */
import { AgentPromptSection } from './AgentPromptSection'
import { AgentTokensSection } from './AgentTokensSection'

/** Agent 连接分区。 */
export function AgentSettings() {
  return (
    <div className="space-y-6">
      <AgentTokensSection />
      <AgentPromptSection />
    </div>
  )
}
