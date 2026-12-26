/**
 * 专家与助手设置分区：
 * - 专家列表 / 创建 / 编辑 / 启停 / 删除（owner/admin 按权限可编辑，member 只读）；
 * - 静态助手市场模板一键添加；
 * - 模型可用性静态检查（规则 + 工作区 allowlist，不发起真实模型调用）。
 */
import { useMemo, useState } from 'react'
import { useQuery } from '@apollo/client/react'
import { AGENT_ROLES_QUERY } from '@/apollo/agentRuntimeGraphql'
import { ME_QUERY } from '@/apollo/authGraphql'
import { EXPERTS_QUERY, EXPERT_TEMPLATES_QUERY } from '@/apollo/expertsGraphql'
import { WORKSPACE_QUERY } from '@/apollo/workspaceGraphql'
import { WORKSPACE_ORG_QUERY } from '@/apollo/workspaceOrgGraphql'
import { MY_WORKSPACES_QUERY } from '@/apollo/workspacesGraphql'
import {
  addExpertFromTemplate,
  checkExpertModel,
  createExpert,
  deleteExpert,
  setExpertEnabled,
  updateExpert,
  type ExpertModelCheck,
  type ExpertTemplate,
  type ExpertView,
} from '@/api/experts'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { useT } from '@/i18n'
import {
  EXPERT_APPROVAL_POLICIES,
  EXPERT_BASE_ROLES,
  EXPERT_TOOL_NAMES,
  type ExpertApprovalPolicy,
  type ExpertBaseRole,
  type ExpertWorkspaceRole,
} from '@/domain/expert'
import { MemoryPanel } from './MemoryPanel'
import { SettingsSection } from './SettingsShared'

interface AgentRoleInfo {
  role: string
  name: string
  description: string
  model: string
  tools: string[]
}

interface RolesData {
  agentRoles: AgentRoleInfo[]
}

interface MeData {
  me: { id: string; isInstanceAdmin: boolean } | null
}

interface WorkspaceData {
  workspace: { workspaceId: string; name: string }
}

interface MyWorkspacesData {
  myWorkspaces: Array<{ id: string; ownerId: string; admins?: string[] }>
}

interface OrgData {
  workspaceOrg: {
    projects: Array<{ id: string; name: string }>
  }
}

interface ExpertsData {
  experts: ExpertView[]
}

interface TemplatesData {
  expertTemplates: ExpertTemplate[]
}

interface FormState {
  id: string | null
  version: number
  name: string
  avatar: string
  description: string
  job: string
  baseRole: ExpertBaseRole
  model: string
  effort: string
  tools: string[]
  approvalPolicy: ExpertApprovalPolicy
  skillsText: string
  defaultProjectId: string
  defaultWorkdir: string
  editRoles: ExpertWorkspaceRole[]
  useRoles: ExpertWorkspaceRole[]
  canCallExpertIds: string[]
  enabled: boolean
}

const WORKSPACE_ROLES: ExpertWorkspaceRole[] = ['owner', 'admin', 'member']

function errorText(cause: unknown, fallback: string): string {
  const graphQLErrors = (cause as { graphQLErrors?: Array<{ message?: string }> })?.graphQLErrors
  if (Array.isArray(graphQLErrors) && typeof graphQLErrors[0]?.message === 'string') {
    return graphQLErrors[0].message
  }
  return cause instanceof Error ? cause.message : fallback
}

function isConflictError(cause: unknown): boolean {
  const graphQLErrors = (
    cause as { graphQLErrors?: Array<{ message?: string; extensions?: { code?: string } }> }
  )?.graphQLErrors
  if (
    Array.isArray(graphQLErrors) &&
    graphQLErrors.some(
      (item) =>
        item.extensions?.code === 'CONFLICT' ||
        (typeof item.message === 'string' && item.message.includes('版本冲突')),
    )
  ) {
    return true
  }
  return cause instanceof Error && cause.message.includes('版本冲突')
}

function roleTools(roles: AgentRoleInfo[] | undefined, role: ExpertBaseRole): string[] {
  const found = roles?.find((item) => item.role === role)
  if (found !== undefined && found.tools.length > 0) return found.tools
  if (role === 'plan' || role === 'research') return []
  if (role === 'reviewer') return ['list_files', 'read_file', 'search_files']
  if (role === 'test') return ['list_files', 'read_file', 'search_files', 'run_command', 'dispatch_cli_agent']
  return [...EXPERT_TOOL_NAMES]
}

function emptyForm(baseRole: ExpertBaseRole, roles: AgentRoleInfo[] | undefined): FormState {
  return {
    id: null,
    version: 0,
    name: '',
    avatar: '🤖',
    description: '',
    job: '',
    baseRole,
    model: '',
    effort: '',
    tools: roleTools(roles, baseRole),
    approvalPolicy: 'inherit',
    skillsText: '',
    defaultProjectId: '',
    defaultWorkdir: '',
    editRoles: ['owner', 'admin'],
    useRoles: ['owner', 'admin', 'member'],
    canCallExpertIds: [],
    enabled: true,
  }
}

function formFromExpert(expert: ExpertView): FormState {
  return {
    id: expert.id,
    version: expert.version,
    name: expert.name,
    avatar: expert.avatar,
    description: expert.description,
    job: expert.job,
    baseRole: expert.baseRole,
    model: expert.model ?? '',
    effort: expert.effort ?? '',
    tools: [...expert.tools],
    approvalPolicy: expert.approvalPolicy,
    skillsText: expert.skills.join('\n'),
    defaultProjectId: expert.defaultProjectId ?? '',
    defaultWorkdir: expert.defaultWorkdir ?? '',
    editRoles: [...expert.permissions.editRoles],
    useRoles: [...expert.permissions.useRoles],
    canCallExpertIds: [...expert.canCallExpertIds],
    enabled: expert.enabled,
  }
}

function toggleValue<T>(list: T[], value: T, checked: boolean): T[] {
  return checked ? [...new Set([...list, value])] : list.filter((item) => item !== value)
}

export function ExpertsSettings() {
  const { t } = useT()
  const { data: meData } = useQuery<MeData>(ME_QUERY, { fetchPolicy: 'cache-first' })
  const { data: workspaceData } = useQuery<WorkspaceData>(WORKSPACE_QUERY, {
    fetchPolicy: 'cache-first',
  })
  const { data: workspacesData } = useQuery<MyWorkspacesData>(MY_WORKSPACES_QUERY, {
    fetchPolicy: 'cache-first',
  })
  const { data: rolesData } = useQuery<RolesData>(AGENT_ROLES_QUERY, {
    fetchPolicy: 'cache-first',
  })
  const { data: orgData } = useQuery<OrgData>(WORKSPACE_ORG_QUERY, {
    fetchPolicy: 'cache-first',
  })
  const expertsQuery = useQuery<ExpertsData>(EXPERTS_QUERY, { fetchPolicy: 'network-only' })
  const templatesQuery = useQuery<TemplatesData>(EXPERT_TEMPLATES_QUERY, {
    fetchPolicy: 'cache-first',
  })

  const currentWorkspaceId = workspaceData?.workspace?.workspaceId ?? null
  const currentRecord =
    workspacesData?.myWorkspaces.find((item) => item.id === currentWorkspaceId) ?? null
  const myId = meData?.me?.id ?? null
  const isWorkspaceOwner = currentRecord !== null && currentRecord.ownerId === myId
  const isWorkspaceAdmin =
    currentRecord !== null && myId !== null && (currentRecord.admins ?? []).includes(myId)
  const canCreate = isWorkspaceOwner || isWorkspaceAdmin

  const experts = expertsQuery.data?.experts ?? []
  const templates = templatesQuery.data?.expertTemplates ?? []
  const projects = orgData?.workspaceOrg.projects ?? []
  const roles = rolesData?.agentRoles
  const baseRoleOptions = useMemo(
    () =>
      (roles ?? [])
        .map((item) => item.role)
        .filter((role): role is ExpertBaseRole =>
          (EXPERT_BASE_ROLES as readonly string[]).includes(role),
        ),
    [roles],
  )
  const effectiveBaseRoles =
    baseRoleOptions.length > 0 ? baseRoleOptions : [...EXPERT_BASE_ROLES]

  const [form, setForm] = useState<FormState | null>(null)
  const [notesExpertId, setNotesExpertId] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [addingTemplateId, setAddingTemplateId] = useState<string | null>(null)
  const [checkModelInput, setCheckModelInput] = useState('')
  const [checkResult, setCheckResult] = useState<ExpertModelCheck | null>(null)
  const [checkingModel, setCheckingModel] = useState(false)
  const [formCheckResult, setFormCheckResult] = useState<ExpertModelCheck | null>(null)
  const [checkingFormModel, setCheckingFormModel] = useState(false)

  async function refreshAll(): Promise<void> {
    await expertsQuery.refetch()
  }

  function openCreate(): void {
    setError(null)
    setNotice(null)
    setFormCheckResult(null)
    setForm(emptyForm(effectiveBaseRoles[0] ?? 'coding', roles))
  }

  function openEdit(expert: ExpertView): void {
    setError(null)
    setNotice(null)
    setFormCheckResult(null)
    setForm(formFromExpert(expert))
  }

  function updateForm(patch: Partial<FormState>): void {
    if (patch.model !== undefined) setFormCheckResult(null)
    setForm((current) => (current === null ? null : { ...current, ...patch }))
  }

  function changeBaseRole(next: ExpertBaseRole): void {
    setForm((current) => {
      if (current === null) return null
      const available = roleTools(roles, next)
      const retained = current.tools.filter((tool) => available.includes(tool))
      return {
        ...current,
        baseRole: next,
        tools: retained.length > 0 || available.length === 0 ? retained : available,
      }
    })
  }

  async function handleCheckModel(): Promise<void> {
    setCheckingModel(true)
    setCheckResult(null)
    try {
      setCheckResult(await checkExpertModel(checkModelInput.trim()))
    } catch (cause) {
      setError(errorText(cause, t('操作失败')))
    } finally {
      setCheckingModel(false)
    }
  }

  async function handleFormCheckModel(): Promise<void> {
    if (form === null) return
    setCheckingFormModel(true)
    setFormCheckResult(null)
    try {
      setFormCheckResult(await checkExpertModel(form.model.trim()))
    } catch (cause) {
      setError(errorText(cause, t('操作失败')))
    } finally {
      setCheckingFormModel(false)
    }
  }

  async function handleSave(): Promise<void> {
    if (form === null) return
    if (form.name.trim().length === 0 || form.job.trim().length === 0) {
      setError(t('名称和职责 Job 不能为空。'))
      return
    }
    setBusy(true)
    setError(null)
    setNotice(null)
    const skills = form.skillsText
      .split('\n')
      .map((item) => item.trim())
      .filter((item) => item.length > 0)
    const payload = {
      name: form.name.trim(),
      avatar: form.avatar.trim() || '🤖',
      description: form.description.trim(),
      job: form.job.trim(),
      baseRole: form.baseRole,
      model: form.model.trim().length > 0 ? form.model.trim() : null,
      effort: form.effort.trim().length > 0 ? form.effort.trim() : null,
      tools: form.tools,
      approvalPolicy: form.approvalPolicy,
      skills,
      defaultProjectId:
        form.defaultProjectId.trim().length > 0 ? form.defaultProjectId.trim() : null,
      defaultWorkdir: form.defaultWorkdir.trim().length > 0 ? form.defaultWorkdir.trim() : null,
      permissions: { editRoles: form.editRoles, useRoles: form.useRoles },
      canCallExpertIds: form.canCallExpertIds,
      enabled: form.enabled,
    }
    try {
      if (form.id === null) {
        await createExpert(payload)
        setNotice(t('专家已创建'))
      } else {
        await updateExpert({ id: form.id, expectedVersion: form.version, ...payload })
        setNotice(t('专家已更新'))
      }
      setForm(null)
      await refreshAll()
    } catch (cause) {
      if (isConflictError(cause)) {
        setError(t('版本冲突：已刷新最新数据，请确认后重试'))
        await refreshAll()
      } else {
        setError(errorText(cause, t('保存失败')))
      }
    } finally {
      setBusy(false)
    }
  }

  async function handleToggleEnabled(expert: ExpertView): Promise<void> {
    setBusy(true)
    setError(null)
    setNotice(null)
    try {
      await setExpertEnabled(expert.id, !expert.enabled, expert.version)
      setNotice(t(expert.enabled ? '专家已停用' : '专家已启用'))
      await refreshAll()
    } catch (cause) {
      if (isConflictError(cause)) {
        setError(t('版本冲突：已刷新最新数据，请确认后重试'))
        await refreshAll()
      } else {
        setError(errorText(cause, t('操作失败')))
      }
    } finally {
      setBusy(false)
    }
  }

  async function handleDelete(expert: ExpertView): Promise<void> {
    const confirmed = window.confirm(
      t('确认删除专家「{{name}}」？其他专家配置中对它的调用引用也会被清理。', {
        name: expert.name,
      }),
    )
    if (!confirmed) return
    setBusy(true)
    setError(null)
    setNotice(null)
    try {
      await deleteExpert(expert.id)
      if (form?.id === expert.id) setForm(null)
      setNotice(t('专家已删除'))
      await refreshAll()
    } catch (cause) {
      setError(errorText(cause, t('操作失败')))
    } finally {
      setBusy(false)
    }
  }

  async function handleAddTemplate(template: ExpertTemplate): Promise<void> {
    setAddingTemplateId(template.id)
    setBusy(true)
    setError(null)
    setNotice(null)
    try {
      const created = await addExpertFromTemplate(template.id)
      setNotice(t('已从模板添加专家：{{name}}', { name: created.name }))
      await refreshAll()
    } catch (cause) {
      setError(errorText(cause, t('操作失败')))
    } finally {
      setBusy(false)
      setAddingTemplateId(null)
    }
  }

  const availableTools = form === null ? [] : roleTools(roles, form.baseRole)
  const otherExperts = form === null ? [] : experts.filter((item) => item.id !== form.id)

  return (
    <div className="space-y-6">
      {(error !== null || notice !== null) && (
        <p className={error !== null ? 'text-[11px] text-destructive' : 'text-[11px] text-emerald-600'}>
          {error ?? notice}
        </p>
      )}

      <SettingsSection
        title={t('专家配置')}
        hint={
          canCreate
            ? t('专家配置只能收窄基础角色的工具与审批边界，不会保存任何密钥。')
            : t('当前账号为只读：只有工作区所有者或管理员可以创建或编辑专家。')
        }
        scope="workspace"
        action={
          canCreate ? (
            <Button variant="outline" size="xs" disabled={busy} onClick={openCreate}>
              {t('创建专家')}
            </Button>
          ) : undefined
        }
      >
        {form !== null && (
          <div className="flex flex-col gap-3 rounded-xl border border-border/80 bg-card p-3">
            <div className="flex items-center justify-between gap-2">
              <h4 className="text-[12px] font-semibold">
                {form.id === null ? t('新建专家') : t('编辑专家')}
              </h4>
              <span className="font-mono text-[10px] text-muted-foreground">
                {form.id === null ? '' : `v${form.version}`}
              </span>
            </div>

            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              <label className="flex flex-col gap-1 text-[11px] text-muted-foreground">
                {t('名称')}
                <Input
                  value={form.name}
                  disabled={busy}
                  onChange={(event) => updateForm({ name: event.target.value })}
                  className="h-7 text-[11px]"
                />
              </label>
              <label className="flex flex-col gap-1 text-[11px] text-muted-foreground">
                {t('头像')}
                <Input
                  value={form.avatar}
                  disabled={busy}
                  onChange={(event) => updateForm({ avatar: event.target.value })}
                  placeholder="🤖"
                  className="h-7 text-[11px]"
                />
              </label>
            </div>

            <label className="flex flex-col gap-1 text-[11px] text-muted-foreground">
              {t('简介')}
              <Input
                value={form.description}
                disabled={busy}
                onChange={(event) => updateForm({ description: event.target.value })}
                className="h-7 text-[11px]"
              />
            </label>

            <label className="flex flex-col gap-1 text-[11px] text-muted-foreground">
              {t('职责 Job（叠加在基础角色安全规则之后）')}
              <textarea
                value={form.job}
                disabled={busy}
                rows={4}
                onChange={(event) => updateForm({ job: event.target.value })}
                className="rounded-md border border-input bg-transparent px-2 py-1.5 text-[11px] disabled:opacity-60"
              />
            </label>

            <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
              <label className="flex flex-col gap-1 text-[11px] text-muted-foreground">
                {t('基础角色')}
                <select
                  value={form.baseRole}
                  disabled={busy}
                  onChange={(event) => changeBaseRole(event.target.value as ExpertBaseRole)}
                  className="h-7 rounded-md border border-input bg-transparent px-2 text-[11px]"
                >
                  {effectiveBaseRoles.map((role) => (
                    <option key={role} value={role}>
                      {role}
                    </option>
                  ))}
                </select>
              </label>
              <label className="flex flex-col gap-1 text-[11px] text-muted-foreground">
                {t('审批策略')}
                <select
                  value={form.approvalPolicy}
                  disabled={busy}
                  onChange={(event) =>
                    updateForm({ approvalPolicy: event.target.value as ExpertApprovalPolicy })
                  }
                  className="h-7 rounded-md border border-input bg-transparent px-2 text-[11px]"
                >
                  {EXPERT_APPROVAL_POLICIES.map((policy) => (
                    <option key={policy} value={policy}>
                      {policy === 'inherit' ? t('沿用审批') : t('禁止高风险工具')}
                    </option>
                  ))}
                </select>
              </label>
              <label className="flex flex-col gap-1 text-[11px] text-muted-foreground">
                {t('推理强度（可选）')}
                <Input
                  value={form.effort}
                  disabled={busy}
                  onChange={(event) => updateForm({ effort: event.target.value })}
                  placeholder="high / medium / low"
                  className="h-7 text-[11px]"
                />
              </label>
            </div>

            <div className="flex flex-col gap-1 text-[11px] text-muted-foreground">
              <span>{t('模型（留空跟随默认 / 工作区策略）')}</span>
              <div className="flex flex-wrap items-center gap-1.5">
                <Input
                  value={form.model}
                  disabled={busy}
                  onChange={(event) => updateForm({ model: event.target.value })}
                  placeholder="opencode-go/deepseek-v4.1-flash"
                  className="h-7 min-w-56 flex-1 font-mono text-[11px]"
                />
                <Button
                  variant="outline"
                  size="xs"
                  disabled={busy || checkingFormModel}
                  onClick={() => void handleFormCheckModel()}
                >
                  {checkingFormModel ? t('检查中…') : t('检查模型')}
                </Button>
              </div>
              {formCheckResult !== null && (
                <span
                  className={
                    formCheckResult.available
                      ? 'text-[10.5px] text-emerald-600'
                      : 'text-[10.5px] text-destructive'
                  }
                >
                  {formCheckResult.available
                    ? `${t('模型可用')}：${formCheckResult.model}`
                    : `${t('模型不可用')}：${formCheckResult.reason ?? formCheckResult.model}`}
                </span>
              )}
            </div>

            <div className="flex flex-col gap-1.5">
              <span className="text-[11px] text-muted-foreground">
                {t('工具白名单（只能收窄基础角色工具）')}
              </span>
              {availableTools.length === 0 ? (
                <span className="text-[10.5px] text-muted-foreground/70">
                  {t('该基础角色默认不启用任何工具。')}
                </span>
              ) : (
                <div className="flex flex-wrap gap-3">
                  {availableTools.map((tool) => (
                    <label
                      key={tool}
                      className="flex cursor-pointer items-center gap-1 font-mono text-[10.5px]"
                    >
                      <input
                        type="checkbox"
                        checked={form.tools.includes(tool)}
                        disabled={busy}
                        onChange={(event) =>
                          updateForm({ tools: toggleValue(form.tools, tool, event.target.checked) })
                        }
                        className="size-3 accent-primary"
                      />
                      {tool}
                    </label>
                  ))}
                </div>
              )}
            </div>

            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              <label className="flex flex-col gap-1 text-[11px] text-muted-foreground">
                {t('技能/提示片段')}
                <span className="text-[10px] text-muted-foreground/70">
                  {t('每行一个技能 / 提示片段')}
                </span>
                <textarea
                  value={form.skillsText}
                  disabled={busy}
                  rows={3}
                  onChange={(event) => updateForm({ skillsText: event.target.value })}
                  className="rounded-md border border-input bg-transparent px-2 py-1.5 text-[11px] disabled:opacity-60"
                />
              </label>
              <div className="flex flex-col gap-2">
                <label className="flex flex-col gap-1 text-[11px] text-muted-foreground">
                  {t('默认项目')}
                  <select
                    value={form.defaultProjectId}
                    disabled={busy}
                    onChange={(event) => updateForm({ defaultProjectId: event.target.value })}
                    className="h-7 rounded-md border border-input bg-transparent px-2 text-[11px]"
                  >
                    <option value="">{t('不指定')}</option>
                    {projects.map((project) => (
                      <option key={project.id} value={project.id}>
                        {project.name}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="flex flex-col gap-1 text-[11px] text-muted-foreground">
                  {t('默认工作区（已注册工作区目录）')}
                  <Input
                    value={form.defaultWorkdir}
                    disabled={busy}
                    onChange={(event) => updateForm({ defaultWorkdir: event.target.value })}
                    className="h-7 font-mono text-[11px]"
                  />
                </label>
              </div>
            </div>

            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              <div className="flex flex-col gap-1 text-[11px] text-muted-foreground">
                {t('可编辑角色（至少包含 owner 或 admin）')}
                <div className="flex flex-wrap gap-3">
                  {WORKSPACE_ROLES.map((role) => (
                    <label key={role} className="flex cursor-pointer items-center gap-1 font-mono text-[10.5px]">
                      <input
                        type="checkbox"
                        checked={form.editRoles.includes(role)}
                        disabled={busy}
                        onChange={(event) =>
                          updateForm({
                            editRoles: toggleValue(form.editRoles, role, event.target.checked),
                          })
                        }
                        className="size-3 accent-primary"
                      />
                      {role}
                    </label>
                  ))}
                </div>
              </div>
              <div className="flex flex-col gap-1 text-[11px] text-muted-foreground">
                {t('可使用角色')}
                <div className="flex flex-wrap gap-3">
                  {WORKSPACE_ROLES.map((role) => (
                    <label key={role} className="flex cursor-pointer items-center gap-1 font-mono text-[10.5px]">
                      <input
                        type="checkbox"
                        checked={form.useRoles.includes(role)}
                        disabled={busy}
                        onChange={(event) =>
                          updateForm({
                            useRoles: toggleValue(form.useRoles, role, event.target.checked),
                          })
                        }
                        className="size-3 accent-primary"
                      />
                      {role}
                    </label>
                  ))}
                </div>
              </div>
            </div>

            <div className="flex flex-col gap-1 text-[11px] text-muted-foreground">
              {t('允许调用的其他专家')}
              {otherExperts.length === 0 ? (
                <span className="text-[10.5px] text-muted-foreground/70">
                  {t('暂无其他专家。')}
                </span>
              ) : (
                <div className="flex flex-wrap gap-3">
                  {otherExperts.map((expert) => (
                    <label
                      key={expert.id}
                      className="flex cursor-pointer items-center gap-1 text-[10.5px]"
                    >
                      <input
                        type="checkbox"
                        checked={form.canCallExpertIds.includes(expert.id)}
                        disabled={busy}
                        onChange={(event) =>
                          updateForm({
                            canCallExpertIds: toggleValue(
                              form.canCallExpertIds,
                              expert.id,
                              event.target.checked,
                            ),
                          })
                        }
                        className="size-3 accent-primary"
                      />
                      {expert.avatar} {expert.name}
                    </label>
                  ))}
                </div>
              )}
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border/60 pt-2">
              <label className="flex cursor-pointer items-center gap-1.5 text-[11px]">
                <input
                  type="checkbox"
                  checked={form.enabled}
                  disabled={busy}
                  onChange={(event) => updateForm({ enabled: event.target.checked })}
                  className="size-3.5 accent-primary"
                />
                {t('启用该专家')}
              </label>
              <div className="flex items-center gap-2">
                <Button variant="ghost" size="xs" disabled={busy} onClick={() => setForm(null)}>
                  {t('取消')}
                </Button>
                <Button size="xs" disabled={busy} onClick={() => void handleSave()}>
                  {t('保存')}
                </Button>
              </div>
            </div>
          </div>
        )}

        {expertsQuery.loading && experts.length === 0 ? (
          <p className="text-[11.5px] text-muted-foreground">{t('读取中')}…</p>
        ) : experts.length === 0 ? (
          <p className="rounded-lg border border-dashed border-border px-2.5 py-2 text-[11px] text-muted-foreground">
            {t('暂无专家。')}
          </p>
        ) : (
          <ul className="flex flex-col gap-2">
            {experts.map((expert) => {
              const callNames = expert.canCallExpertIds
                .map((id) => experts.find((item) => item.id === id)?.name ?? id)
                .join(', ')
              return (
                <li
                  key={expert.id}
                  className="flex flex-col gap-2 rounded-xl border border-border/80 bg-card p-3"
                >
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="flex min-w-0 items-start gap-2">
                      <span className="text-[20px] leading-none">{expert.avatar}</span>
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="text-[12.5px] font-semibold">{expert.name}</span>
                          <span
                            className={
                              expert.enabled
                                ? 'rounded-full border border-emerald-500/40 px-1.5 py-px text-[9.5px] text-emerald-600'
                                : 'rounded-full border border-border px-1.5 py-px text-[9.5px] text-muted-foreground'
                            }
                          >
                            {expert.enabled ? t('已启用') : t('已停用')}
                          </span>
                          <span className="rounded-full border border-border/80 px-1.5 py-px font-mono text-[9.5px] text-muted-foreground">
                            {expert.baseRole}
                          </span>
                          {expert.templateId !== null && (
                            <span className="rounded-full border border-border/80 px-1.5 py-px text-[9.5px] text-muted-foreground">
                              {t('模板')}：{expert.templateId}
                            </span>
                          )}
                          {!expert.canEdit && (
                            <span className="rounded-full border border-border/80 px-1.5 py-px text-[9.5px] text-muted-foreground">
                              {t('只读')}
                            </span>
                          )}
                        </div>
                        {expert.description.length > 0 && (
                          <p className="mt-1 text-[11px] text-muted-foreground">{expert.description}</p>
                        )}
                      </div>
                    </div>
                    {!canCreate && (
                      <div className="flex flex-wrap items-center gap-1">
                        <Button
                          variant="outline"
                          size="xs"
                          onClick={() =>
                            setNotesExpertId((current) => (current === expert.id ? null : expert.id))
                          }
                        >
                          {t('笔记')}
                        </Button>
                      </div>
                    )}
                    {canCreate && (
                      <div className="flex flex-wrap items-center gap-1">
                        <Button
                          variant="outline"
                          size="xs"
                          disabled={busy || !expert.canEdit}
                          onClick={() => openEdit(expert)}
                        >
                          {t('编辑')}
                        </Button>
                        <Button
                          variant="outline"
                          size="xs"
                          onClick={() =>
                            setNotesExpertId((current) => (current === expert.id ? null : expert.id))
                          }
                        >
                          {t('笔记')}
                        </Button>
                        <Button
                          variant="outline"
                          size="xs"
                          disabled={busy || !expert.canEdit}
                          onClick={() => void handleToggleEnabled(expert)}
                        >
                          {expert.enabled ? t('停用') : t('启用')}
                        </Button>
                        <Button
                          variant="outline"
                          size="xs"
                          disabled={busy || !expert.canEdit}
                          onClick={() => void handleDelete(expert)}
                        >
                          {t('删除')}
                        </Button>
                      </div>
                    )}
                  </div>
                  {notesExpertId === expert.id && (
                    <MemoryPanel
                      mode="expert"
                      fixedExpertId={expert.id}
                      experts={experts}
                      canManageWorkspace={canCreate}
                      onClose={() => setNotesExpertId(null)}
                    />
                  )}
                  <div className="grid grid-cols-1 gap-1 text-[10.5px] text-muted-foreground sm:grid-cols-2">
                    <div>
                      <span className="text-foreground/70">{t('模型')}：</span>
                      <span className="font-mono">{expert.model ?? t('默认模型')}</span>
                      {expert.effort !== null && (
                        <span className="ml-1.5 font-mono">effort={expert.effort}</span>
                      )}
                      <span className="ml-1.5">
                        {t('审批策略')}：
                        {expert.approvalPolicy === 'inherit'
                          ? t('沿用审批')
                          : t('禁止高风险工具')}
                      </span>
                    </div>
                    <div>
                      <span className="text-foreground/70">{t('工具')}：</span>
                      <span className="font-mono">{expert.tools.join(', ') || '—'}</span>
                    </div>
                    <div>
                      <span className="text-foreground/70">{t('技能/提示片段')}：</span>
                      {expert.skills.length > 0 ? expert.skills.join('；') : '—'}
                    </div>
                    <div>
                      <span className="text-foreground/70">{t('权限')}：</span>
                      {t('可编辑')} {expert.permissions.editRoles.join('/')} · {t('可使用')}{' '}
                      {expert.permissions.useRoles.join('/')}
                      {callNames.length > 0 && (
                        <>
                          {' · '}
                          {t('可调用专家')}：{callNames}
                        </>
                      )}
                    </div>
                  </div>
                </li>
              )
            })}
          </ul>
        )}
      </SettingsSection>

      <SettingsSection
        title={t('助手市场模板')}
        hint={t('静态内置模板，无需联网；一键添加后仍可在专家配置中修改。')}
        scope="workspace"
      >
        {templatesQuery.loading && templates.length === 0 ? (
          <p className="text-[11.5px] text-muted-foreground">{t('读取中')}…</p>
        ) : (
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            {templates.map((template) => (
              <div
                key={template.id}
                className="flex flex-col gap-1.5 rounded-xl border border-border/80 bg-card p-3"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="flex min-w-0 items-start gap-2">
                    <span className="text-[18px] leading-none">{template.icon}</span>
                    <div className="min-w-0">
                      <p className="text-[12px] font-semibold">{template.name}</p>
                      <p className="text-[10px] text-muted-foreground">
                        {template.category} ·{' '}
                        <span className="font-mono">{template.baseRole}</span>
                      </p>
                    </div>
                  </div>
                  <Button
                    variant="outline"
                    size="xs"
                    disabled={!canCreate || busy}
                    onClick={() => void handleAddTemplate(template)}
                  >
                    {addingTemplateId === template.id ? t('正在添加…') : t('一键添加')}
                  </Button>
                </div>
                <p className="text-[10.5px] text-muted-foreground">{template.description}</p>
                <div className="flex flex-wrap gap-1">
                  {template.tags.map((tag) => (
                    <span
                      key={tag}
                      className="rounded-full border border-border/70 px-1.5 py-px text-[9.5px] text-muted-foreground"
                    >
                      {tag}
                    </span>
                  ))}
                </div>
              </div>
            ))}
          </div>
        )}
      </SettingsSection>

      <SettingsSection
        title={t('模型可用性检查')}
        hint={t('静态检查模型标识格式与工作区模型 allowlist，不发起真实模型调用。')}
        scope="workspace"
        action={
          <Button
            variant="outline"
            size="xs"
            disabled={checkingModel || checkModelInput.trim().length === 0}
            onClick={() => void handleCheckModel()}
          >
            {checkingModel ? t('检查中…') : t('检查模型')}
          </Button>
        }
      >
        <div className="flex flex-col gap-2 rounded-xl border border-border/80 bg-card p-3">
          <Input
            value={checkModelInput}
            onChange={(event) => setCheckModelInput(event.target.value)}
            placeholder={t('输入模型标识（provider/model）')}
            className="h-7 font-mono text-[11px]"
          />
          {checkResult === null ? (
            <p className="text-[10.5px] text-muted-foreground">{t('输入模型标识后再检查。')}</p>
          ) : (
            <p
              className={
                checkResult.available
                  ? 'text-[10.5px] text-emerald-600'
                  : 'text-[10.5px] text-destructive'
              }
            >
              {checkResult.available
                ? `${t('模型可用')}：${checkResult.model}`
                : `${t('模型不可用')}：${checkResult.reason ?? checkResult.model}`}
            </p>
          )}
        </div>
      </SettingsSection>
    </div>
  )
}
