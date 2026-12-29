/**
 * 外部 Intake Form 管理客户端 API（Asana P0-6 管理端）。
 */
import { apolloClient } from '@/apollo/client'
import {
  CREATE_INTAKE_FORM_MUTATION,
  DELETE_INTAKE_FORM_MUTATION,
  INTAKE_FORMS_QUERY,
  ROTATE_INTAKE_FORM_TOKEN_MUTATION,
  UPDATE_INTAKE_FORM_MUTATION,
} from '@/apollo/intakeFormsGraphql'

export type IntakeFieldType = 'text' | 'textarea' | 'email' | 'select' | 'checkbox' | 'number' | 'file'

export interface IntakeFieldShowIf {
  fieldKey: string
  operator: 'equals' | 'not_equals' | 'includes' | 'is_checked' | 'is_not_empty'
  value: string | boolean | null
}

export interface IntakeFormField {
  key: string
  label: string
  type: IntakeFieldType
  required: boolean
  placeholder: string | null
  options: string[]
  maxLength: number
  showIf: IntakeFieldShowIf | null
}

export interface IntakeForm {
  id: string
  workspaceId: string
  projectId: string
  token: string
  title: string
  description: string
  fields: IntakeFormField[]
  confirmationMessage: string
  branding: { accentColor: string | null; backgroundColor: string | null; logoText: string | null }
  embedEnabled: boolean
  embedSnippet: string
  enabled: boolean
  turnstileRequired: boolean
  createdAt: string
  createdBy: string
  updatedAt: string
  version: number
  submitCount: number
  lastSubmittedAt: string | null
}

export interface IntakeFormDraftInput {
  projectId: string
  title: string
  description?: string | null
  fields?: Array<{
    key: string
    label: string
    type: IntakeFieldType
    required: boolean
    placeholder?: string | null
    options?: string[]
    maxLength?: number
    showIf?: IntakeFieldShowIf | null
  }>
  confirmationMessage?: string | null
  branding?: { accentColor: string | null; backgroundColor: string | null; logoText: string | null } | null
  embedEnabled?: boolean | null
  enabled?: boolean | null
  turnstileRequired?: boolean | null
}

export async function fetchIntakeForms(projectId: string): Promise<IntakeForm[]> {
  const result = await apolloClient.query<{ intakeForms: IntakeForm[] }, { projectId: string }>({
    query: INTAKE_FORMS_QUERY,
    variables: { projectId },
    fetchPolicy: 'network-only',
  })
  return result.data?.intakeForms ?? []
}

export async function createIntakeFormApi(input: IntakeFormDraftInput): Promise<IntakeForm> {
  const result = await apolloClient.mutate<{ createIntakeForm: IntakeForm }, { input: IntakeFormDraftInput }>({
    mutation: CREATE_INTAKE_FORM_MUTATION,
    variables: { input },
  })
  const form = result.data?.createIntakeForm
  if (!form) throw new Error('创建 Intake Form 失败：服务端未返回结果')
  return form
}

export async function updateIntakeFormApi(
  input: IntakeFormDraftInput & { id: string; expectedVersion?: number },
): Promise<IntakeForm> {
  const result = await apolloClient.mutate<{ updateIntakeForm: IntakeForm }, { input: typeof input }>({
    mutation: UPDATE_INTAKE_FORM_MUTATION,
    variables: { input },
  })
  const form = result.data?.updateIntakeForm
  if (!form) throw new Error('更新 Intake Form 失败：服务端未返回结果')
  return form
}

export async function deleteIntakeFormApi(id: string): Promise<void> {
  await apolloClient.mutate<{ deleteIntakeForm: boolean }, { id: string }>({
    mutation: DELETE_INTAKE_FORM_MUTATION,
    variables: { id },
  })
}

export async function rotateIntakeFormTokenApi(id: string): Promise<IntakeForm> {
  const result = await apolloClient.mutate<{ rotateIntakeFormToken: IntakeForm }, { id: string }>({
    mutation: ROTATE_INTAKE_FORM_TOKEN_MUTATION,
    variables: { id },
  })
  const form = result.data?.rotateIntakeFormToken
  if (!form) throw new Error('轮换 token 失败：服务端未返回结果')
  return form
}
