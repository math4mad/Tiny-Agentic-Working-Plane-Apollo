/**
 * Research（研究报告）的稳定标识与 URI。
 *
 * 同一套 URI 同时覆盖：
 * - Research 附件（`attachment.kind = research`，id 为附件 id）；
 * - 旧 `.agentworkingplane/Research` 报告（`research.json` 中的 id）。
 *
 * 格式：`workingplane://workspace/<workspaceId>/research/<researchId>`，与 Task / Proposal URI 同协议。
 */

/** 解析后的 Research URI。 */
export interface ParsedResearchUri {
  workspaceId: string
  researchId: string
}

const RESEARCH_URI_PATTERN = /^workingplane:\/\/workspace\/([^/?#]+)\/research\/([^/?#]+)$/

/** 生成 Research 稳定 URI。 */
export function researchUri(workspaceId: string, researchId: string): string {
  return `workingplane://workspace/${encodeURIComponent(workspaceId)}/research/${encodeURIComponent(researchId)}`
}

/** 解析 Research URI；非法格式返回 null。 */
export function parseResearchUri(uri: string): ParsedResearchUri | null {
  const match = RESEARCH_URI_PATTERN.exec(uri.trim())
  if (match === null) return null
  return {
    workspaceId: decodeURIComponent(match[1]),
    researchId: decodeURIComponent(match[2]),
  }
}
