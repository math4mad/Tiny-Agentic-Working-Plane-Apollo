/**
 * 上下文链接 / 引用 / 反链 GraphQL 文档。
 */
import { gql } from '@apollo/client'

export const LINK_ENTITY_FIELDS = gql`
  fragment LinkEntityFields on LinkEntity {
    uri
    kind
    id
    title
    summary
    exists
    dangling
    webPath
  }
`

export const ENTITY_LINK_FIELDS = gql`
  ${LINK_ENTITY_FIELDS}
  fragment EntityLinkFields on EntityLink {
    id
    fromUri
    toUri
    linkType
    origin
    excerpt
    source {
      ...LinkEntityFields
    }
    target {
      ...LinkEntityFields
    }
  }
`

export const ENTITY_LINKS_QUERY = gql`
  ${ENTITY_LINK_FIELDS}
  query EntityLinks($uri: String, $kind: String, $id: ID, $linkType: EntityLinkType) {
    entityLinks(uri: $uri, kind: $kind, id: $id, linkType: $linkType) {
      ...EntityLinkFields
    }
  }
`

export const ENTITY_BACKLINKS_QUERY = gql`
  ${ENTITY_LINK_FIELDS}
  query EntityBacklinks($uri: String, $kind: String, $id: ID, $linkType: EntityLinkType) {
    entityBacklinks(uri: $uri, kind: $kind, id: $id, linkType: $linkType) {
      ...EntityLinkFields
    }
  }
`

export const RESOLVE_ENTITY_QUERY = gql`
  ${LINK_ENTITY_FIELDS}
  query ResolveEntity($uri: String!) {
    resolveEntity(uri: $uri) {
      ...LinkEntityFields
    }
  }
`
