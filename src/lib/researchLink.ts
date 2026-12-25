/**
 * Research 的可拷贝链接：Markdown 链接、workingplane:// URI 与浏览器页面 URL。
 *
 * - 稳定 URI：`workingplane://workspace/<workspaceId>/research/<researchId>`（见 domain/research.ts）
 * - 页面 URL：`/projects/<projectId>?tab=research&research=<researchId>`，打开后定位并打开该报告
 */
import { researchUri } from '@/domain/research'

/** 生成 Markdown 链接：`[标题](workingplane://workspace/<workspaceId>/research/<id>)`。 */
export function researchMarkdownLink(
  research: { id: string; title: string },
  workspaceId: string,
): string {
  return `[${research.title}](${researchUri(workspaceId, research.id)})`
}

/** 浏览器内的研究报告页面路径（相对路径）。 */
export function researchWebPath(projectId: string, researchId: string): string {
  const params = new URLSearchParams({ tab: 'research', research: researchId })
  return `/projects/${encodeURIComponent(projectId)}?${params.toString()}`
}

/** 浏览器可打开的完整研究报告 URL（默认使用当前站点 origin）。 */
export function researchWebUrl(
  projectId: string,
  researchId: string,
  origin?: string,
): string {
  const base = origin ?? (typeof window === 'undefined' ? '' : window.location.origin)
  return `${base}${researchWebPath(projectId, researchId)}`
}
