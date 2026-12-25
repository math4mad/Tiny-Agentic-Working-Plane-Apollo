import { gql } from '@apollo/client'

const ATTACHMENT_FIELDS = gql`
  fragment AttachmentFields on Attachment {
    id
    projectId
    filename
    mimeType
    size
    kind
    title
    summary
    url
    downloadUrl
    researchUri
    markdown
    createdAt
    uploadedBy
  }
`

/** 读取附件列表；projectId / kind 为空时不过滤。 */
export const ATTACHMENTS_QUERY = gql`
  ${ATTACHMENT_FIELDS}
  query Attachments($projectId: ID, $kind: AttachmentKind) {
    attachments(projectId: $projectId, kind: $kind) {
      ...AttachmentFields
    }
  }
`

/** 上传项目附件（GraphQL multipart request，file 变量为浏览器 File；kind 默认 general）。 */
export const UPLOAD_ATTACHMENT_MUTATION = gql`
  ${ATTACHMENT_FIELDS}
  mutation UploadAttachment($projectId: ID!, $file: Upload!, $kind: AttachmentKind) {
    uploadAttachment(projectId: $projectId, file: $file, kind: $kind) {
      ...AttachmentFields
    }
  }
`

/** 删除项目附件。 */
export const DELETE_ATTACHMENT_MUTATION = gql`
  mutation DeleteAttachment($id: ID!) {
    deleteAttachment(id: $id)
  }
`
