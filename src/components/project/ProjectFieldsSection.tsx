/**
 * Overview「任务类型 / 自定义字段 / 估算」配置区（Plane P1-2b）：
 * - 切换项目级 Estimate 估算系统（none / points / categories / time，默认关闭）；
 * - 创建 / 删除 TaskType（可设默认类型）；
 * - 创建 / 删除 ProjectCustomField（类型 / 选项 / 必填 / 默认值 / 适用类型）。
 */
import { useCallback, useEffect, useState } from 'react'
import { ListTree, Plus, RefreshCw, Trash2 } from 'lucide-react'
import {
  createProjectCustomField,
  createTaskType,
  deleteProjectCustomField,
  deleteTaskType,
  fetchProjectCustomFields,
  fetchProjectTaskTypes,
  updateTaskType,
} from '@/api/customFields'
import { updateProjectEstimateSystem } from '@/api/workspaceOrg'
import { Button } from '@/components/ui/button'
import { useT } from '@/i18n'
import {
  CUSTOM_FIELD_TYPES,
  type CustomFieldType,
  type CustomFieldValue,
  type ProjectCustomField,
  type TaskType,
} from '@/domain/customField'
import {
  ESTIMATE_SYSTEMS,
  type EstimateSystem,
} from '@/domain/estimate'
import type { Project } from '@/domain/workspace'
import { cn } from '@/lib/utils'
import { useAppDispatch } from '@/store/hooks'
import { workspaceActions } from '@/store/workspaceSlice'

const ESTIMATE_LABELS: Record<EstimateSystem, string> = {
  none: '关闭',
  points: '点数（points）',
  categories: '分类（categories）',
  time: '工时（time）',
}

const FIELD_TYPE_LABELS: Record<CustomFieldType, string> = {
  text: '文本',
  number: '数字',
  date: '日期',
  select: '单选',
  multi_select: '多选',
  boolean: '布尔',
  member: '成员',
  url: '链接',
}

function parseDefaultValue(type: CustomFieldType, raw: string): CustomFieldValue {
  const trimmed = raw.trim()
  if (trimmed.length === 0) return null
  if (type === 'number') {
    const parsed = Number(trimmed)
    return Number.isFinite(parsed) ? parsed : null
  }
  if (type === 'boolean') return trimmed === 'true' || trimmed === '是' || trimmed === '1'
  if (type === 'multi_select') {
    return trimmed
      .split(/[,，]/)
      .map((item) => item.trim())
      .filter((item) => item.length > 0)
  }
  return trimmed
}

export function ProjectFieldsSection({ project }: { project: Project }) {
  const { tText } = useT()
  const dispatch = useAppDispatch()
  const [taskTypes, setTaskTypes] = useState<TaskType[]>([])
  const [customFields, setCustomFields] = useState<ProjectCustomField[]>([])
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [typeName, setTypeName] = useState('')
  const [typeDefault, setTypeDefault] = useState(false)
  const [fieldName, setFieldName] = useState('')
  const [fieldType, setFieldType] = useState<CustomFieldType>('text')
  const [fieldOptions, setFieldOptions] = useState('')
  const [fieldRequired, setFieldRequired] = useState(false)
  const [fieldDefault, setFieldDefault] = useState('')
  const [fieldApplyTypeIds, setFieldApplyTypeIds] = useState<string[]>([])

  const load = useCallback(async (): Promise<void> => {
    setLoading(true)
    setError(null)
    try {
      const [types, fields] = await Promise.all([
        fetchProjectTaskTypes(project.id),
        fetchProjectCustomFields(project.id),
      ])
      setTaskTypes(types)
      setCustomFields(fields)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : tText('加载任务字段配置失败'))
    } finally {
      setLoading(false)
    }
  }, [project.id, tText])

  useEffect(() => {
    void load()
  }, [load])

  const changeEstimateSystem = async (next: EstimateSystem): Promise<void> => {
    setBusy(true)
    setError(null)
    try {
      const updated = await updateProjectEstimateSystem(project.id, next)
      dispatch(workspaceActions.projectUpdated(updated))
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : tText('保存估算系统失败'))
    } finally {
      setBusy(false)
    }
  }

  const addTaskType = async (): Promise<void> => {
    const name = typeName.trim()
    if (name.length === 0) {
      setError(tText('任务类型名称不能为空'))
      return
    }
    setBusy(true)
    setError(null)
    try {
      await createTaskType({
        projectId: project.id,
        name,
        isDefault: typeDefault,
      })
      setTaskTypes(await fetchProjectTaskTypes(project.id))
      setTypeName('')
      setTypeDefault(false)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : tText('创建任务类型失败'))
    } finally {
      setBusy(false)
    }
  }

  const makeDefaultType = async (type: TaskType): Promise<void> => {
    setBusy(true)
    setError(null)
    try {
      await updateTaskType({
        id: type.id,
        isDefault: true,
        expectedVersion: type.version,
      })
      setTaskTypes(await fetchProjectTaskTypes(project.id))
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : tText('更新任务类型失败'))
    } finally {
      setBusy(false)
    }
  }

  const removeTaskType = async (type: TaskType): Promise<void> => {
    setBusy(true)
    setError(null)
    try {
      await deleteTaskType(type.id)
      setTaskTypes((current) => current.filter((item) => item.id !== type.id))
      setFieldApplyTypeIds((current) => current.filter((id) => id !== type.id))
      void load()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : tText('删除任务类型失败'))
    } finally {
      setBusy(false)
    }
  }

  const toggleApplyType = (id: string): void => {
    setFieldApplyTypeIds((current) =>
      current.includes(id) ? current.filter((item) => item !== id) : [...current, id],
    )
  }

  const addCustomField = async (): Promise<void> => {
    const name = fieldName.trim()
    if (name.length === 0) {
      setError(tText('自定义字段名称不能为空'))
      return
    }
    setBusy(true)
    setError(null)
    try {
      const options =
        fieldType === 'select' || fieldType === 'multi_select'
          ? fieldOptions
              .split(/[,，]/)
              .map((item) => item.trim())
              .filter((item) => item.length > 0)
          : []
      const created = await createProjectCustomField({
        projectId: project.id,
        name,
        type: fieldType,
        options,
        required: fieldRequired,
        defaultValue: parseDefaultValue(fieldType, fieldDefault),
        appliesToTypeIds: fieldApplyTypeIds,
      })
      setCustomFields((current) => [...current, created])
      setFieldName('')
      setFieldType('text')
      setFieldOptions('')
      setFieldRequired(false)
      setFieldDefault('')
      setFieldApplyTypeIds([])
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : tText('创建自定义字段失败'))
    } finally {
      setBusy(false)
    }
  }

  const removeCustomField = async (field: ProjectCustomField): Promise<void> => {
    setBusy(true)
    setError(null)
    try {
      await deleteProjectCustomField(field.id)
      setCustomFields((current) => current.filter((item) => item.id !== field.id))
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : tText('删除自定义字段失败'))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="flex min-w-0 flex-col rounded-2xl border border-border/70 bg-card/85 p-4 shadow-xs">
      <div className="flex items-start justify-between gap-2">
        <div>
          <h2 className="flex items-center gap-1.5 text-[14px] font-semibold">
            <ListTree className="size-3.5 text-muted-foreground" />
            {tText('任务类型、自定义字段与估算')}
          </h2>
          <p className="mt-0.5 text-[11.5px] text-muted-foreground">
            {tText('轻量配置项目任务字段；核心 Task Card 字段保持不变，估算默认关闭。')}
          </p>
        </div>
        <Button
          variant="ghost"
          size="icon-sm"
          className="size-6 text-muted-foreground"
          disabled={loading}
          onClick={() => void load()}
          aria-label={tText('刷新字段配置')}
        >
          <RefreshCw className={cn('size-3', loading && 'animate-spin')} />
        </Button>
      </div>

      {error && (
        <p className="mt-2 rounded-lg border border-destructive/30 bg-destructive/5 px-2.5 py-1.5 text-[11.5px] text-destructive">
          {error}
        </p>
      )}

      <div className="mt-3 flex flex-wrap items-center gap-2 rounded-xl border border-border/60 bg-muted/15 p-2.5">
        <span className="text-[11.5px] font-medium text-muted-foreground">
          {tText('Estimate 估算系统')}
        </span>
        <select
          className="h-7 rounded-lg border border-border/70 bg-card px-2 text-[11.5px] outline-none focus-visible:border-ring"
          value={project.estimateSystem}
          disabled={busy}
          onChange={(event) => void changeEstimateSystem(event.target.value as EstimateSystem)}
          aria-label={tText('Estimate 估算系统')}
        >
          {ESTIMATE_SYSTEMS.map((system) => (
            <option key={system} value={system}>
              {tText(ESTIMATE_LABELS[system])}
            </option>
          ))}
        </select>
        <span className="text-[10.5px] text-muted-foreground/80">
          {tText('关闭时任务不接受非空估算；开启后任务表单/详情显示估算输入。')}
        </span>
      </div>

      <div className="mt-3 grid grid-cols-1 gap-3 lg:grid-cols-2">
        <div className="flex min-w-0 flex-col gap-2 rounded-xl border border-border/60 bg-muted/15 p-2.5">
          <span className="text-[11.5px] font-semibold">{tText('任务类型')}</span>
          <div className="flex flex-wrap items-center gap-1.5">
            <input
              className="h-7 min-w-0 flex-1 rounded-lg border border-border/70 bg-card px-2 text-[11.5px] outline-none focus-visible:border-ring"
              value={typeName}
              onChange={(event) => setTypeName(event.target.value)}
              placeholder={tText('新任务类型名称')}
              aria-label={tText('新任务类型名称')}
            />
            <label className="inline-flex items-center gap-1 text-[11px] text-muted-foreground">
              <input
                type="checkbox"
                className="size-3 accent-primary"
                checked={typeDefault}
                onChange={(event) => setTypeDefault(event.target.checked)}
              />
              {tText('默认')}
            </label>
            <Button size="xs" className="h-7 gap-1" disabled={busy} onClick={() => void addTaskType()}>
              <Plus className="size-3" />
              {tText('添加')}
            </Button>
          </div>
          <div className="flex flex-wrap gap-1.5">
            {taskTypes.length === 0 && (
              <span className="text-[11px] text-muted-foreground">
                {tText('还没有任务类型。')}
              </span>
            )}
            {taskTypes.map((type) => (
              <span
                key={type.id}
                className="inline-flex items-center gap-1 rounded-full border border-border/70 bg-card px-2 py-0.5 text-[11px]"
              >
                {type.name}
                {type.isDefault && (
                  <span className="text-[10px] text-primary">{tText('默认')}</span>
                )}
                {!type.isDefault && (
                  <button
                    type="button"
                    className="text-[10px] text-muted-foreground hover:text-primary"
                    disabled={busy}
                    onClick={() => void makeDefaultType(type)}
                  >
                    {tText('设为默认')}
                  </button>
                )}
                <button
                  type="button"
                  className="text-muted-foreground hover:text-destructive"
                  disabled={busy}
                  onClick={() => void removeTaskType(type)}
                  aria-label={`${tText('删除')} ${type.name}`}
                >
                  <Trash2 className="size-3" />
                </button>
              </span>
            ))}
          </div>
        </div>

        <div className="flex min-w-0 flex-col gap-2 rounded-xl border border-border/60 bg-muted/15 p-2.5">
          <span className="text-[11.5px] font-semibold">{tText('自定义字段')}</span>
          <div className="flex flex-wrap items-center gap-1.5">
            <input
              className="h-7 min-w-0 flex-1 rounded-lg border border-border/70 bg-card px-2 text-[11.5px] outline-none focus-visible:border-ring"
              value={fieldName}
              onChange={(event) => setFieldName(event.target.value)}
              placeholder={tText('新自定义字段名称')}
              aria-label={tText('新自定义字段名称')}
            />
            <select
              className="h-7 rounded-lg border border-border/70 bg-card px-2 text-[11.5px] outline-none focus-visible:border-ring"
              value={fieldType}
              onChange={(event) => setFieldType(event.target.value as CustomFieldType)}
              aria-label={tText('自定义字段类型')}
            >
              {CUSTOM_FIELD_TYPES.map((type) => (
                <option key={type} value={type}>
                  {tText(FIELD_TYPE_LABELS[type])}
                </option>
              ))}
            </select>
            <label className="inline-flex items-center gap-1 text-[11px] text-muted-foreground">
              <input
                type="checkbox"
                className="size-3 accent-primary"
                checked={fieldRequired}
                onChange={(event) => setFieldRequired(event.target.checked)}
              />
              {tText('必填')}
            </label>
          </div>
          {(fieldType === 'select' || fieldType === 'multi_select') && (
            <input
              className="h-7 rounded-lg border border-border/70 bg-card px-2 text-[11.5px] outline-none focus-visible:border-ring"
              value={fieldOptions}
              onChange={(event) => setFieldOptions(event.target.value)}
              placeholder={tText('选项，用逗号分隔（如 High, Medium, Low）')}
              aria-label={tText('自定义字段选项')}
            />
          )}
          <div className="flex flex-wrap items-center gap-1.5">
            <input
              className="h-7 min-w-0 flex-1 rounded-lg border border-border/70 bg-card px-2 text-[11.5px] outline-none focus-visible:border-ring"
              value={fieldDefault}
              onChange={(event) => setFieldDefault(event.target.value)}
              placeholder={tText('默认值（可选；多选/选项用逗号分隔）')}
              aria-label={tText('自定义字段默认值')}
            />
            <Button
              size="xs"
              className="h-7 gap-1"
              disabled={busy}
              onClick={() => void addCustomField()}
            >
              <Plus className="size-3" />
              {tText('添加')}
            </Button>
          </div>
          {taskTypes.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5 text-[10.5px] text-muted-foreground">
              <span>{tText('适用类型')}：</span>
              <button
                type="button"
                className={cn(
                  'rounded-full border px-1.5 py-px transition-colors',
                  fieldApplyTypeIds.length === 0
                    ? 'border-primary/40 bg-primary/10 text-primary'
                    : 'border-border/70 bg-card hover:text-foreground',
                )}
                onClick={() => setFieldApplyTypeIds([])}
              >
                {tText('全部类型')}
              </button>
              {taskTypes.map((type) => (
                <button
                  key={type.id}
                  type="button"
                  className={cn(
                    'rounded-full border px-1.5 py-px transition-colors',
                    fieldApplyTypeIds.includes(type.id)
                      ? 'border-primary/40 bg-primary/10 text-primary'
                      : 'border-border/70 bg-card hover:text-foreground',
                  )}
                  onClick={() => toggleApplyType(type.id)}
                >
                  {type.name}
                </button>
              ))}
            </div>
          )}
          <div className="flex flex-col gap-1">
            {customFields.length === 0 && (
              <span className="text-[11px] text-muted-foreground">
                {tText('还没有自定义字段。')}
              </span>
            )}
            {customFields.map((field) => (
              <div
                key={field.id}
                className="flex items-center gap-1.5 rounded-lg border border-border/60 bg-card px-2 py-1 text-[11px]"
              >
                <span className="min-w-0 flex-1 truncate">
                  {field.name}
                  <span className="ml-1 text-muted-foreground">
                    · {tText(FIELD_TYPE_LABELS[field.type])}
                    {field.required ? ` · ${tText('必填')}` : ''}
                    {field.options.length > 0 ? ` · ${field.options.join('/')}` : ''}
                  </span>
                </span>
                <button
                  type="button"
                  className="shrink-0 text-muted-foreground hover:text-destructive"
                  disabled={busy}
                  onClick={() => void removeCustomField(field)}
                  aria-label={`${tText('删除')} ${field.name}`}
                  title={tText('删除')}
                >
                  <Trash2 className="size-3" />
                </button>
              </div>
            ))}
          </div>
        </div>
      </div>
      <div className="mt-2 text-[10.5px] text-muted-foreground/75">
        {tText('任务类型与自定义字段保存在当前工作区数据目录，任务表单、详情、列表与看板会自动同步展示。')}
      </div>
    </div>
  )
}
