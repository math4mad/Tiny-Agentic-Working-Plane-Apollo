/**
 * Proposal 的可拷贝链接：Markdown 链接、workingplane:// URI 与浏览器页面 URL。
 *
 * - 稳定 URI：`workingplane://workspace/<workspaceId>/proposal/<proposalId>`（见 domain/proposal.ts）
 * - 页面 URL：`/projects/<projectId>?tab=proposals&proposal=<proposalId>`，打开后定位到提案卡片
 */
import { proposalUri, type Proposal } from '@/domain/proposal'

/** 生成 Markdown 链接：`[标题](workingplane://workspace/<workspaceId>/proposal/<id>)`。 */
export function proposalMarkdownLink(
  proposal: Pick<Proposal, 'id' | 'title'>,
  workspaceId: string,
): string {
  return `[${proposal.title}](${proposalUri(workspaceId, proposal.id)})`
}

/** 浏览器内的提案页面路径（相对路径，适合路由跳转或拼接 origin）。 */
export function proposalWebPath(projectId: string, proposalId: string): string {
  const params = new URLSearchParams({ tab: 'proposals', proposal: proposalId })
  return `/projects/${encodeURIComponent(projectId)}?${params.toString()}`
}

/** 浏览器可打开的完整提案 URL（默认使用当前站点 origin）。 */
export function proposalWebUrl(
  projectId: string,
  proposalId: string,
  origin?: string,
): string {
  const base = origin ?? (typeof window === 'undefined' ? '' : window.location.origin)
  return `${base}${proposalWebPath(projectId, proposalId)}`
}
