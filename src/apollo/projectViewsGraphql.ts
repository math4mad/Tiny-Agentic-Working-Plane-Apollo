import { gql } from '@apollo/client'

const REFERENCE_FIELDS = gql`
  fragment ReferenceEntryFields on ReferenceEntry {
    id
    projectId
    content
    url
    category
    tags
    note
    status
    snapshot {
      status
      title
      finalUrl
      fetchedAt
      bytes
      hash
      error
      contentUrl
    }
    createdAt
    updatedAt
    createdBy
  }
`

/** 读取项目参考资料列表。 */
export const REFERENCE_ENTRIES_QUERY = gql`
  ${REFERENCE_FIELDS}
  query ReferenceEntries($projectId: ID) {
    referenceEntries(projectId: $projectId) {
      ...ReferenceEntryFields
    }
  }
`

/** 新建参考资料。 */
export const CREATE_REFERENCE_MUTATION = gql`
  ${REFERENCE_FIELDS}
  mutation CreateReference($input: CreateReferenceInput!) {
    createReference(input: $input) {
      ...ReferenceEntryFields
    }
  }
`

/** 更新参考资料。 */
export const UPDATE_REFERENCE_MUTATION = gql`
  ${REFERENCE_FIELDS}
  mutation UpdateReference($input: UpdateReferenceInput!) {
    updateReference(input: $input) {
      ...ReferenceEntryFields
    }
  }
`

/** 抓取参考资料网页上下文（固定站内 Markdown 快照）。 */
export const CLIP_REFERENCE_MUTATION = gql`
  ${REFERENCE_FIELDS}
  mutation ClipReference($id: ID!) {
    clipReference(id: $id) {
      ...ReferenceEntryFields
    }
  }
`

/** 删除参考资料。 */
export const DELETE_REFERENCE_MUTATION = gql`
  mutation DeleteReference($id: ID!) {
    deleteReference(id: $id)
  }
`

const RETRO_FIELDS = gql`
  fragment RetroEntryFields on RetroEntry {
    id
    projectId
    title
    phase
    kind
    background
    cause
    conclusion
    links
    createdAt
    updatedAt
    createdBy
  }
`

/** 读取项目复盘沉淀列表。 */
export const RETRO_ENTRIES_QUERY = gql`
  ${RETRO_FIELDS}
  query RetroEntries($projectId: ID) {
    retroEntries(projectId: $projectId) {
      ...RetroEntryFields
    }
  }
`

/** 新建复盘沉淀条目。 */
export const CREATE_RETRO_ENTRY_MUTATION = gql`
  ${RETRO_FIELDS}
  mutation CreateRetroEntry($input: CreateRetroEntryInput!) {
    createRetroEntry(input: $input) {
      ...RetroEntryFields
    }
  }
`

/** 更新复盘沉淀条目。 */
export const UPDATE_RETRO_ENTRY_MUTATION = gql`
  ${RETRO_FIELDS}
  mutation UpdateRetroEntry($input: UpdateRetroEntryInput!) {
    updateRetroEntry(input: $input) {
      ...RetroEntryFields
    }
  }
`

/** 删除复盘沉淀条目。 */
export const DELETE_RETRO_ENTRY_MUTATION = gql`
  mutation DeleteRetroEntry($id: ID!) {
    deleteRetroEntry(id: $id)
  }
`
