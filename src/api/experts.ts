/**
 * 专家（Assistant）客户端 API 契约：类型定义 + Apollo Client 读写函数。
 * 所有写操作由服务端再次校验权限、模型 allowlist、工具白名单与审批策略。
 */
import { apolloClient } from '@/apollo/client'
import {
  ADD_EXPERT_FROM_TEMPLATE_MUTATION,
  CHECK_EXPERT_MODEL_QUERY,
  CREATE_EXPERT_MUTATION,
  DELETE_EXPERT_MUTATION,
  EXPERTS_QUERY,
  EXPERT_TEMPLATES_QUERY,
  SET_EXPERT_ENABLED_MUTATION,
  UPDATE_EXPERT_MUTATION,
} from '@/apollo/expertsGraphql'
import type {
  Expert,
  ExpertApprovalPolicy,
  ExpertBaseRole,
  ExpertPermissions,
  ExpertTemplate,
  ExpertWorkspaceRole,
} from '@/domain/expert'

/** GraphQL 返回的专家视图：包含按当前登录主体计算的 canEdit / canUse。 */
export type ExpertView = Expert & {
  canEdit: boolean
  canUse: boolean
}

export type {
  Expert,
  ExpertApprovalPolicy,
  ExpertBaseRole,
  ExpertPermissions,
  ExpertTemplate,
  ExpertWorkspaceRole,
}

export interface ExpertInput {
  name: string
  avatar?: string | null
  description?: string | null
  job: string
  baseRole: ExpertBaseRole
  model?: string | null
  effort?: string | null
  tools?: string[]
  approvalPolicy?: ExpertApprovalPolicy
  skills?: string[]
  skillIds?: string[]
  monthlyTokenBudget?: number | null
  monthlyCostBudgetUsd?: number | null
  defaultProjectId?: string | null
  defaultWorkdir?: string | null
  permissions?: {
    editRoles?: ExpertWorkspaceRole[]
    useRoles?: ExpertWorkspaceRole[]
  }
  canCallExpertIds?: string[]
  enabled?: boolean
  templateId?: string | null
}

export interface UpdateExpertInput extends Partial<ExpertInput> {
  id: string
  expectedVersion?: number
}

export interface ExpertModelCheck {
  model: string
  available: boolean
  reason: string | null
}

interface ExpertsData {
  experts: ExpertView[]
}

interface TemplatesData {
  expertTemplates: ExpertTemplate[]
}

interface ModelCheckData {
  checkExpertModel: ExpertModelCheck
}

/** 读取当前工作区可见的专家列表。 */
export async function fetchExperts(): Promise<ExpertView[]> {
  const result = await apolloClient.query<ExpertsData>({
    query: EXPERTS_QUERY,
    fetchPolicy: 'network-only',
  })
  return result.data?.experts ?? []
}

/** 读取静态助手市场模板。 */
export async function fetchExpertTemplates(): Promise<ExpertTemplate[]> {
  const result = await apolloClient.query<TemplatesData>({
    query: EXPERT_TEMPLATES_QUERY,
    fetchPolicy: 'cache-first',
  })
  return result.data?.expertTemplates ?? []
}

/** 检查模型标识是否可用（不发起真实模型调用）。 */
export async function checkExpertModel(model: string): Promise<ExpertModelCheck> {
  const result = await apolloClient.query<ModelCheckData, { model: string }>({
    query: CHECK_EXPERT_MODEL_QUERY,
    variables: { model },
    fetchPolicy: 'network-only',
  })
  if (!result.data?.checkExpertModel) throw new Error('模型检查无返回')
  return result.data.checkExpertModel
}

/** 创建专家。 */
export async function createExpert(input: ExpertInput): Promise<ExpertView> {
  const result = await apolloClient.mutate<{ createExpert: ExpertView }, { input: ExpertInput }>({
    mutation: CREATE_EXPERT_MUTATION,
    variables: { input },
  })
  if (!result.data?.createExpert) throw new Error('创建专家无返回')
  return result.data.createExpert
}

/** 更新专家。 */
export async function updateExpert(input: UpdateExpertInput): Promise<ExpertView> {
  const result = await apolloClient.mutate<{ updateExpert: ExpertView }, { input: UpdateExpertInput }>({
    mutation: UPDATE_EXPERT_MUTATION,
    variables: { input },
  })
  if (!result.data?.updateExpert) throw new Error('更新专家无返回')
  return result.data.updateExpert
}

/** 启用 / 停用专家。 */
export async function setExpertEnabled(
  id: string,
  enabled: boolean,
  expectedVersion?: number,
): Promise<ExpertView> {
  const result = await apolloClient.mutate<
    { setExpertEnabled: ExpertView },
    { id: string; enabled: boolean; expectedVersion?: number }
  >({
    mutation: SET_EXPERT_ENABLED_MUTATION,
    variables: { id, enabled, expectedVersion },
  })
  if (!result.data?.setExpertEnabled) throw new Error('启用/停用专家无返回')
  return result.data.setExpertEnabled
}

/** 删除专家。 */
export async function deleteExpert(id: string): Promise<void> {
  const result = await apolloClient.mutate<{ deleteExpert: boolean }, { id: string }>({
    mutation: DELETE_EXPERT_MUTATION,
    variables: { id },
  })
  if (result.data?.deleteExpert !== true) throw new Error('删除专家失败')
}

/** 从静态模板一键添加专家。 */
export async function addExpertFromTemplate(
  templateId: string,
  overrides: Partial<Pick<ExpertInput, 'name' | 'avatar' | 'description' | 'model' | 'effort' | 'enabled'>> = {},
): Promise<ExpertView> {
  const result = await apolloClient.mutate<
    { addExpertFromTemplate: ExpertView },
    { input: { templateId: string } & typeof overrides }
  >({
    mutation: ADD_EXPERT_FROM_TEMPLATE_MUTATION,
    variables: { input: { templateId, ...overrides } },
  })
  if (!result.data?.addExpertFromTemplate) throw new Error('从模板添加专家无返回')
  return result.data.addExpertFromTemplate
}
