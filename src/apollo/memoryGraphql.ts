/**
 * 长期记忆与规则（Background / Lessons / Done / 常驻规则）GraphQL 文档。
 */
import { gql } from '@apollo/client'

const MEMORY_PROVENANCE_FIELDS = gql`
  fragment MemoryProvenanceFields on MemoryProvenance {
    sourceType
    sourceActor {
      kind
      name
      modelId
    }
    sourceTaskId
    sourceRunId
    sourceActivityId
    sourceUri
  }
`

export const MEMORY_ENTRY_FIELDS = gql`
  ${MEMORY_PROVENANCE_FIELDS}
  fragment MemoryEntryFields on MemoryEntry {
    id
    scope
    expertId
    kind
    content
    enabled
    alwaysInject
    provenance {
      ...MemoryProvenanceFields
    }
    createdBy
    createdAt
    updatedAt
    version
    canEdit
  }
`

/** 当前主体可见的长期记忆列表。 */
export const MEMORIES_QUERY = gql`
  ${MEMORY_ENTRY_FIELDS}
  query Memories($filter: MemoryFilterInput) {
    memories(filter: $filter) {
      ...MemoryEntryFields
    }
  }
`

/** 单条长期记忆。 */
export const MEMORY_QUERY = gql`
  ${MEMORY_ENTRY_FIELDS}
  query Memory($id: ID!) {
    memory(id: $id) {
      ...MemoryEntryFields
    }
  }
`

/** 创建长期记忆 / 规则。 */
export const CREATE_MEMORY_MUTATION = gql`
  ${MEMORY_ENTRY_FIELDS}
  mutation CreateMemory($input: CreateMemoryInput!) {
    createMemory(input: $input) {
      ...MemoryEntryFields
    }
  }
`

/** 受控「记住这条规则 / 教训」入口。 */
export const REMEMBER_MEMORY_MUTATION = gql`
  ${MEMORY_ENTRY_FIELDS}
  mutation RememberMemory($input: RememberMemoryInput!) {
    rememberMemory(input: $input) {
      ...MemoryEntryFields
    }
  }
`

/** 更新长期记忆（支持 expectedVersion 乐观锁）。 */
export const UPDATE_MEMORY_MUTATION = gql`
  ${MEMORY_ENTRY_FIELDS}
  mutation UpdateMemory($input: UpdateMemoryInput!) {
    updateMemory(input: $input) {
      ...MemoryEntryFields
    }
  }
`

/** 启用 / 停用长期记忆。 */
export const SET_MEMORY_ENABLED_MUTATION = gql`
  ${MEMORY_ENTRY_FIELDS}
  mutation SetMemoryEnabled($id: ID!, $enabled: Boolean!, $expectedVersion: Int) {
    setMemoryEnabled(id: $id, enabled: $enabled, expectedVersion: $expectedVersion) {
      ...MemoryEntryFields
    }
  }
`

/** 删除长期记忆。 */
export const DELETE_MEMORY_MUTATION = gql`
  mutation DeleteMemory($id: ID!) {
    deleteMemory(id: $id)
  }
`
