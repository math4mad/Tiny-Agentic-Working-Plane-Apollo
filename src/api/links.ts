/**
 * 上下文链接 / 反链客户端 API 契约。
 */
import { apolloClient } from '@/apollo/client'
import {
  ENTITY_BACKLINKS_QUERY,
  ENTITY_LINKS_QUERY,
  RESOLVE_ENTITY_QUERY,
} from '@/apollo/linksGraphql'

export type EntityLinkType =
  | 'source'
  | 'derived'
  | 'relates'
  | 'blocks'
  | 'mentions'
  | 'attached_to'

export interface LinkEntityView {
  uri: string
  kind: string
  id: string
  title: string | null
  summary: string | null
  exists: boolean
  dangling: boolean
  webPath: string | null
}

export interface EntityLinkView {
  id: string
  fromUri: string
  toUri: string
  linkType: EntityLinkType
  origin: 'content' | 'field'
  excerpt: string | null
  source: LinkEntityView
  target: LinkEntityView
}

interface EntityLinksData {
  entityLinks?: EntityLinkView[]
  entityBacklinks?: EntityLinkView[]
}

/** 查询实体出链 / 反链（按 linkType 可选过滤）。 */
export async function fetchEntityLinks(
  uri: string,
  direction: 'outgoing' | 'incoming' = 'outgoing',
  linkType?: EntityLinkType | null,
): Promise<EntityLinkView[]> {
  const result = await apolloClient.query<EntityLinksData>({
    query: direction === 'outgoing' ? ENTITY_LINKS_QUERY : ENTITY_BACKLINKS_QUERY,
    variables: { uri, linkType: linkType ?? undefined },
    fetchPolicy: 'network-only',
  })
  if (direction === 'outgoing') return result.data?.entityLinks ?? []
  return result.data?.entityBacklinks ?? []
}

/** 解析稳定 URI 为可见实体摘要；不可见 / 不存在返回 null。 */
export async function resolveEntityUri(uri: string): Promise<LinkEntityView | null> {
  const result = await apolloClient.query<{ resolveEntity: LinkEntityView | null }>({
    query: RESOLVE_ENTITY_QUERY,
    variables: { uri },
    fetchPolicy: 'network-only',
  })
  return result.data?.resolveEntity ?? null
}
