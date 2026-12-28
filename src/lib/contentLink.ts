/**
 * 站内固定内容（`/content`）的客户端访问与「复制上下文」工具。
 *
 * - 链接按当前浏览器页面 origin 动态拼接（本地 4000 / 8000 / 反向代理域名均可）；
 * - 复制上下文优先读取服务端 `/content/<kind>/<id>` 返回的固定 Markdown（含动态链接与完整上下文），
 *   失败时回退到调用方提供的本地 Markdown。
 */
import {
  contentAbsoluteUrl,
  contentPath,
  type ContentKind,
} from '@/domain/content'
import { copyToClipboard } from '@/lib/taskLink'

/** 当前页面 origin（SSR / 非浏览器环境返回 null）。 */
export function currentOrigin(): string | null {
  return typeof window === 'undefined' ? null : window.location.origin
}

/** 动态站内内容 URL。 */
export function contentUrlFor(kind: ContentKind, id: string, origin?: string | null): string {
  return contentAbsoluteUrl(origin ?? currentOrigin(), kind, id)
}

/** 读取 `/content/<kind>/<id>` 的固定 Markdown；失败返回 null。 */
export async function fetchContentMarkdown(kind: ContentKind, id: string): Promise<string | null> {
  try {
    const response = await fetch(contentPath(kind, id), {
      method: 'GET',
      credentials: 'include',
      headers: { Accept: 'text/markdown' },
    })
    if (!response.ok) return null
    return await response.text()
  } catch {
    return null
  }
}

/** 复制实体上下文 Markdown（优先站内固定内容，失败时回退 fallback）。 */
export async function copyContentContext(
  kind: ContentKind,
  id: string,
  fallback?: string,
): Promise<boolean> {
  const markdown = await fetchContentMarkdown(kind, id)
  if (markdown !== null && markdown.trim().length > 0) {
    return copyToClipboard(markdown)
  }
  return fallback !== undefined && fallback.length > 0 ? copyToClipboard(fallback) : false
}
