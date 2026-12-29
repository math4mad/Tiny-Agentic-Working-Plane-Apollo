/**
 * 外部 Intake Form 存储与管理服务（Plane P1-5a）：`<workspace dataDir>/intake-forms.json`
 * `{ forms: IntakeForm[] }`。
 *
 * - 管理操作（创建 / 更新 / 删除 / 轮换 token）由 resolver 校验 Human 工作区 owner/admin；
 * - token 为 24 字节高熵随机 base64url（32 字符），轮换后旧 token 立即失效；
 * - 公开提交端点由 server/intake.ts 通过 token 查找 enabled 表单，不经过 GraphQL 鉴权。
 */
import { randomBytes, randomUUID } from 'node:crypto'
import { join } from 'node:path'
import {
  normalizeIntakeBranding,
  normalizeIntakeConfirmationMessage,
  normalizeIntakeFormDescription,
  normalizeIntakeFormFields,
  normalizeIntakeFormStored,
  normalizeIntakeProjectId,
  validateIntakeFormTitle,
  type IntakeForm,
  type IntakeFormDraft,
  type IntakeFormPatch,
} from '../src/domain/intakeForm'
import { enqueue, getDataDir, readJsonOrNull, workspaceInfo, writeTextAtomic } from './storage'
import { getWorkspaceOrg } from './workspaceOrg'

const INTAKE_FORMS_FILE = 'intake-forms.json'

interface IntakeFormsIndex {
  forms: IntakeForm[]
}

function indexPath(): string {
  return join(getDataDir(), INTAKE_FORMS_FILE)
}

async function readIndex(): Promise<IntakeFormsIndex> {
  const parsed = (await readJsonOrNull(indexPath())) as Partial<IntakeFormsIndex> | null
  if (parsed === null || typeof parsed !== 'object' || !Array.isArray(parsed.forms)) {
    return { forms: [] }
  }
  return {
    forms: parsed.forms
      .map(normalizeIntakeFormStored)
      .filter((form): form is IntakeForm => form !== null),
  }
}

async function writeIndex(index: IntakeFormsIndex): Promise<void> {
  await writeTextAtomic(indexPath(), `${JSON.stringify(index, null, 2)}\n`)
}

function generateIntakeToken(): string {
  return randomBytes(24).toString('base64url')
}

async function assertProjectExists(projectId: string): Promise<void> {
  const org = await getWorkspaceOrg()
  if (!org.projects.some((project) => project.id === projectId)) {
    throw new Error('项目不存在或无权访问')
  }
}

/** 列出 Intake Form（可按项目过滤；新 → 旧）。 */
export async function listIntakeForms(
  filter: { projectId?: string | null } = {},
): Promise<IntakeForm[]> {
  const index = await readIndex()
  const projectId =
    typeof filter.projectId === 'string' && filter.projectId.trim().length > 0
      ? filter.projectId.trim()
      : null
  return index.forms
    .filter((form) => (projectId === null ? true : form.projectId === projectId))
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt) || a.id.localeCompare(b.id))
}

/** 按 id 读取 Intake Form。 */
export async function getIntakeForm(id: string): Promise<IntakeForm | null> {
  const formId = id.trim()
  if (formId.length === 0) return null
  const index = await readIndex()
  return index.forms.find((form) => form.id === formId) ?? null
}

/** 按 token 读取 Intake Form（公开端点使用；调用方需再校验 enabled）。 */
export async function getIntakeFormByToken(token: string): Promise<IntakeForm | null> {
  const normalized = token.trim()
  if (normalized.length === 0) return null
  const index = await readIndex()
  return index.forms.find((form) => form.token === normalized) ?? null
}

/** 创建 Intake Form（校验项目 / 标题 / 字段定义）。 */
export async function createIntakeForm(
  draft: IntakeFormDraft,
  createdBy: string,
): Promise<IntakeForm> {
  const projectId = normalizeIntakeProjectId(draft.projectId)
  await assertProjectExists(projectId)
  const title = validateIntakeFormTitle(draft.title)
  const description = normalizeIntakeFormDescription(draft.description)
  const fields = normalizeIntakeFormFields(draft.fields)
  const confirmationMessage = normalizeIntakeConfirmationMessage(draft.confirmationMessage)
  const branding = normalizeIntakeBranding(draft.branding)
  const { workspaceId } = await workspaceInfo()
  const now = new Date().toISOString()
  const form: IntakeForm = {
    id: randomUUID(),
    workspaceId,
    projectId,
    token: generateIntakeToken(),
    title,
    description,
    fields,
    confirmationMessage,
    branding,
    embedEnabled: draft.embedEnabled === true,
    enabled: draft.enabled !== false,
    turnstileRequired: draft.turnstileRequired === true,
    createdAt: now,
    createdBy,
    updatedAt: now,
    version: 1,
    submitCount: 0,
    lastSubmittedAt: null,
  }
  return enqueue(async () => {
    const index = await readIndex()
    index.forms.push(form)
    await writeIndex(index)
    return form
  })
}

/** 更新 Intake Form（支持 expectedVersion 乐观锁）。 */
export async function updateIntakeForm(
  id: string,
  patch: IntakeFormPatch,
): Promise<IntakeForm> {
  const formId = id.trim()
  return enqueue(async () => {
    const index = await readIndex()
    const position = index.forms.findIndex((form) => form.id === formId)
    if (position < 0) throw new Error('Intake Form 不存在')
    const current = index.forms[position]
    if (
      patch.expectedVersion !== undefined &&
      patch.expectedVersion !== null &&
      patch.expectedVersion !== current.version
    ) {
      throw new Error(`Intake Form 版本冲突：当前版本为 ${current.version}，请刷新后重试`)
    }
    let nextProjectId = current.projectId
    if (patch.projectId !== undefined && patch.projectId !== null) {
      nextProjectId = normalizeIntakeProjectId(patch.projectId)
      await assertProjectExists(nextProjectId)
    }
    const next: IntakeForm = {
      ...current,
      projectId: nextProjectId,
      title: patch.title !== undefined && patch.title !== null ? validateIntakeFormTitle(patch.title) : current.title,
      description:
        patch.description !== undefined
          ? normalizeIntakeFormDescription(patch.description)
          : current.description,
      fields:
        patch.fields !== undefined ? normalizeIntakeFormFields(patch.fields) : current.fields,
      confirmationMessage:
        patch.confirmationMessage !== undefined
          ? normalizeIntakeConfirmationMessage(patch.confirmationMessage)
          : current.confirmationMessage,
      branding:
        patch.branding !== undefined ? normalizeIntakeBranding(patch.branding) : current.branding,
      embedEnabled:
        patch.embedEnabled !== undefined && patch.embedEnabled !== null
          ? patch.embedEnabled === true
          : current.embedEnabled,
      enabled: patch.enabled !== undefined && patch.enabled !== null ? patch.enabled === true : current.enabled,
      turnstileRequired:
        patch.turnstileRequired !== undefined && patch.turnstileRequired !== null
          ? patch.turnstileRequired === true
          : current.turnstileRequired,
      updatedAt: new Date().toISOString(),
      version: current.version + 1,
    }
    index.forms[position] = next
    await writeIndex(index)
    return next
  })
}

/** 删除 Intake Form（旧 token 立即失效）。 */
export async function deleteIntakeForm(id: string): Promise<boolean> {
  const formId = id.trim()
  return enqueue(async () => {
    const index = await readIndex()
    const next = index.forms.filter((form) => form.id !== formId)
    if (next.length === index.forms.length) throw new Error('Intake Form 不存在')
    await writeIndex({ forms: next })
    return true
  })
}

/** 轮换 token：旧 token 立即失效。 */
export async function rotateIntakeFormToken(id: string): Promise<IntakeForm> {
  const formId = id.trim()
  return enqueue(async () => {
    const index = await readIndex()
    const position = index.forms.findIndex((form) => form.id === formId)
    if (position < 0) throw new Error('Intake Form 不存在')
    const current = index.forms[position]
    const updated: IntakeForm = {
      ...current,
      token: generateIntakeToken(),
      updatedAt: new Date().toISOString(),
      version: current.version + 1,
    }
    index.forms[position] = updated
    await writeIndex(index)
    return updated
  })
}

/** 记录一次成功提交（累加 submitCount / lastSubmittedAt；不改变配置 version）。 */
export async function recordIntakeFormSubmission(id: string): Promise<IntakeForm | null> {
  const formId = id.trim()
  return enqueue(async () => {
    const index = await readIndex()
    const position = index.forms.findIndex((form) => form.id === formId)
    if (position < 0) return null
    const current = index.forms[position]
    const updated: IntakeForm = {
      ...current,
      submitCount: current.submitCount + 1,
      lastSubmittedAt: new Date().toISOString(),
    }
    index.forms[position] = updated
    await writeIndex(index)
    return updated
  })
}
