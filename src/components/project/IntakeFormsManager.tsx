/**
 * 外部 Intake Form 管理面板（Asana P0-6b）：
 * - 列出当前项目的外部表单、公开链接、嵌入片段与提交计数；
 * - 支持新建 / 编辑字段（含 showIf 条件显示、file 附件字段）、确认文案、品牌化与嵌入开关；
 * - 支持轮换 token（旧链接立即失效）与删除。
 */
import { useCallback, useEffect, useState } from 'react'
import { ExternalLink, Plus, RefreshCw, Trash2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useT } from '@/i18n'
import {
  createIntakeFormApi,
  deleteIntakeFormApi,
  fetchIntakeForms,
  rotateIntakeFormTokenApi,
  updateIntakeFormApi,
  type IntakeFieldType,
  type IntakeForm,
} from '@/api/intakeForms'

interface FieldDraft {
  key: string
  label: string
  type: IntakeFieldType
  required: boolean
  options: string
  showIfKey: string
  showIfOperator: 'equals' | 'not_equals' | 'includes' | 'is_checked' | 'is_not_empty'
  showIfValue: string
}

const FIELD_TYPES: IntakeFieldType[] = ['text', 'textarea', 'email', 'select', 'checkbox', 'number', 'file']
const OPERATORS: FieldDraft['showIfOperator'][] = ['equals', 'not_equals', 'includes', 'is_checked', 'is_not_empty']

function toDrafts(form: IntakeForm | null): FieldDraft[] {
  if (form === null || form.fields.length === 0) {
    return [{ key: 'details', label: '详细描述', type: 'textarea', required: false, options: '', showIfKey: '', showIfOperator: 'equals', showIfValue: '' }]
  }
  return form.fields.map((field) => ({
    key: field.key,
    label: field.label,
    type: field.type,
    required: field.required,
    options: field.options.join(', '),
    showIfKey: field.showIf?.fieldKey ?? '',
    showIfOperator: field.showIf?.operator ?? 'equals',
    showIfValue: field.showIf ? String(field.showIf.value ?? '') : '',
  }))
}

export function IntakeFormsManager({ projectId }: { projectId: string }) {
  const { tText } = useT()
  const [forms, setForms] = useState<IntakeForm[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [editingId, setEditingId] = useState<string | null>('new')
  const [title, setTitle] = useState('')
  const [description, setDescription] = useState('')
  const [confirmationMessage, setConfirmationMessage] = useState('提交成功')
  const [accentColor, setAccentColor] = useState('')
  const [backgroundColor, setBackgroundColor] = useState('')
  const [logoText, setLogoText] = useState('')
  const [embedEnabled, setEmbedEnabled] = useState(false)
  const [enabled, setEnabled] = useState(true)
  const [fields, setFields] = useState<FieldDraft[]>(() => toDrafts(null))

  const load = useCallback(async (): Promise<void> => {
    setLoading(true)
    setError(null)
    try {
      setForms(await fetchIntakeForms(projectId))
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : tText('加载 Intake Forms 失败（仅工作区管理员）'))
    } finally {
      setLoading(false)
    }
  }, [projectId, tText])

  useEffect(() => {
    void load()
  }, [load])

  const startNew = (): void => {
    setEditingId('new')
    setTitle('')
    setDescription('')
    setConfirmationMessage('提交成功')
    setAccentColor('')
    setBackgroundColor('')
    setLogoText('')
    setEmbedEnabled(false)
    setEnabled(true)
    setFields(toDrafts(null))
  }

  const startEdit = (form: IntakeForm): void => {
    setEditingId(form.id)
    setTitle(form.title)
    setDescription(form.description)
    setConfirmationMessage(form.confirmationMessage)
    setAccentColor(form.branding.accentColor ?? '')
    setBackgroundColor(form.branding.backgroundColor ?? '')
    setLogoText(form.branding.logoText ?? '')
    setEmbedEnabled(form.embedEnabled)
    setEnabled(form.enabled)
    setFields(toDrafts(form))
  }

  const updateField = (index: number, patch: Partial<FieldDraft>): void => {
    setFields((current) => current.map((field, i) => (i === index ? { ...field, ...patch } : field)))
  }

  const save = async (): Promise<void> => {
    if (title.trim().length === 0) {
      setError(tText('表单标题不能为空'))
      return
    }
    setBusy(true)
    setError(null)
    try {
      const inputFields = fields.map((field) => ({
        key: field.key.trim(),
        label: field.label.trim(),
        type: field.type,
        required: field.required,
        options: field.options.split(',').map((item) => item.trim()).filter((item) => item.length > 0),
        showIf:
          field.showIfKey.trim().length === 0
            ? null
            : {
                fieldKey: field.showIfKey.trim(),
                operator: field.showIfOperator,
                value:
                  field.showIfOperator === 'is_checked'
                    ? field.showIfValue.trim().toLowerCase() === 'true'
                    : field.showIfOperator === 'is_not_empty'
                      ? null
                      : field.showIfValue,
              },
      }))
      const payload = {
        projectId,
        title: title.trim(),
        description: description.trim(),
        fields: inputFields,
        confirmationMessage: confirmationMessage.trim(),
        branding: {
          accentColor: accentColor.trim() || null,
          backgroundColor: backgroundColor.trim() || null,
          logoText: logoText.trim() || null,
        },
        embedEnabled,
        enabled,
      }
      if (editingId === 'new' || editingId === null) {
        await createIntakeFormApi(payload)
      } else {
        const existing = forms.find((item) => item.id === editingId)
        await updateIntakeFormApi({ ...payload, id: editingId, expectedVersion: existing?.version })
      }
      setEditingId(null)
      await load()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : tText('保存 Intake Form 失败'))
    } finally {
      setBusy(false)
    }
  }

  const remove = async (id: string): Promise<void> => {
    setBusy(true)
    try {
      await deleteIntakeFormApi(id)
      await load()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : tText('删除 Intake Form 失败'))
    } finally {
      setBusy(false)
    }
  }

  const rotate = async (id: string): Promise<void> => {
    setBusy(true)
    try {
      await rotateIntakeFormTokenApi(id)
      await load()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : tText('轮换 token 失败'))
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className="mt-4 flex min-w-0 flex-col rounded-2xl border border-border/70 bg-card/85 p-4 shadow-xs">
      <div className="flex flex-wrap items-center gap-2">
        <div>
          <h2 className="text-[14px] font-semibold">{tText('外部 Intake Forms')}</h2>
          <p className="mt-0.5 text-[11.5px] text-muted-foreground">
            {tText('公开收集入口：条件字段、附件上传、品牌化、嵌入片段与确认文案。')}
          </p>
        </div>
        <div className="ml-auto flex items-center gap-1.5">
          <Button variant="outline" size="xs" className="gap-1" onClick={() => void load()}>
            <RefreshCw className="size-3" />
            {tText('刷新')}
          </Button>
          <Button size="xs" className="gap-1" onClick={startNew}>
            <Plus className="size-3" />
            {tText('新建 Intake Form')}
          </Button>
        </div>
      </div>

      {error !== null && (
        <div className="mt-2 rounded-lg border border-destructive/25 bg-destructive/5 px-3 py-1.5 text-xs text-destructive">
          {error}
        </div>
      )}

      {loading ? (
        <p className="py-3 text-[12px] text-muted-foreground">{tText('正在加载 Intake Forms…')}</p>
      ) : (
        <div className="mt-3 flex flex-col gap-2">
          {forms.length === 0 ? (
            <p className="rounded-xl border border-dashed border-border/70 px-3 py-4 text-center text-[11.5px] text-muted-foreground">
              {tText('还没有外部 Intake Form。')}
            </p>
          ) : (
            forms.map((form) => (
              <article key={form.id} className="rounded-xl border border-border/70 bg-background/40 p-2.5 text-[11.5px]">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-semibold">{form.title}</span>
                  <span className="rounded-md border border-border/70 px-1.5 py-px text-[10px] text-muted-foreground">
                    {form.enabled ? tText('启用') : tText('停用')} · {form.submitCount} {tText('提交')}
                  </span>
                  <span className="ml-auto flex items-center gap-1">
                    <Button variant="ghost" size="xs" className="h-6" onClick={() => startEdit(form)}>
                      {tText('编辑')}
                    </Button>
                    <Button variant="ghost" size="xs" className="h-6" disabled={busy} onClick={() => void rotate(form.id)}>
                      {tText('轮换 token')}
                    </Button>
                    <Button
                      variant="ghost"
                      size="xs"
                      className="h-6 text-destructive"
                      disabled={busy}
                      onClick={() => void remove(form.id)}
                    >
                      <Trash2 className="size-3" />
                    </Button>
                  </span>
                </div>
                <p className="mt-1 break-all text-[10.5px] text-muted-foreground">
                  {tText('公开链接')}：<a className="underline" href={`/intake/${form.token}`} target="_blank" rel="noreferrer">/intake/{form.token} <ExternalLink className="inline size-2.5" /></a>
                </p>
                {form.embedEnabled && form.embedSnippet.length > 0 && (
                  <textarea
                    readOnly
                    aria-label={tText('嵌入片段')}
                    value={form.embedSnippet}
                    className="mt-1.5 h-12 w-full rounded-md border border-border/70 bg-card p-1.5 font-mono text-[10px]"
                  />
                )}
              </article>
            ))
          )}
        </div>
      )}

      {editingId !== null && (
        <div className="mt-3 rounded-xl border border-primary/25 bg-primary/5 p-3 text-[11.5px]">
          <div className="flex items-center justify-between">
            <h3 className="text-[12.5px] font-semibold">
              {editingId === 'new' ? tText('新建 Intake Form') : tText('编辑 Intake Form')}
            </h3>
            <Button variant="ghost" size="xs" onClick={() => setEditingId(null)}>
              {tText('取消')}
            </Button>
          </div>
          <div className="mt-2 grid gap-2 sm:grid-cols-2">
            <label className="flex flex-col gap-1">
              {tText('标题')}
              <input value={title} onChange={(event) => setTitle(event.target.value)} className="h-7 rounded-md border border-border/70 bg-card px-2" />
            </label>
            <label className="flex flex-col gap-1">
              {tText('说明')}
              <input value={description} onChange={(event) => setDescription(event.target.value)} className="h-7 rounded-md border border-border/70 bg-card px-2" />
            </label>
            <label className="flex flex-col gap-1">
              {tText('确认文案')}
              <input value={confirmationMessage} onChange={(event) => setConfirmationMessage(event.target.value)} className="h-7 rounded-md border border-border/70 bg-card px-2" />
            </label>
            <div className="flex items-end gap-2">
              <label className="flex items-center gap-1">
                <input type="checkbox" checked={embedEnabled} onChange={(event) => setEmbedEnabled(event.target.checked)} />
                {tText('允许嵌入')}
              </label>
              <label className="flex items-center gap-1">
                <input type="checkbox" checked={enabled} onChange={(event) => setEnabled(event.target.checked)} />
                {tText('启用')}
              </label>
            </div>
            <label className="flex flex-col gap-1">
              {tText('强调色（#RRGGBB）')}
              <input value={accentColor} onChange={(event) => setAccentColor(event.target.value)} placeholder="#111827" className="h-7 rounded-md border border-border/70 bg-card px-2 font-mono" />
            </label>
            <label className="flex flex-col gap-1">
              {tText('背景色（#RRGGBB）')}
              <input value={backgroundColor} onChange={(event) => setBackgroundColor(event.target.value)} placeholder="#f6f7f9" className="h-7 rounded-md border border-border/70 bg-card px-2 font-mono" />
            </label>
            <label className="flex flex-col gap-1">
              {tText('Logo 文案')}
              <input value={logoText} onChange={(event) => setLogoText(event.target.value)} className="h-7 rounded-md border border-border/70 bg-card px-2" />
            </label>
          </div>

          <div className="mt-3 flex flex-col gap-2">
            <div className="flex items-center justify-between">
              <span className="font-medium">{tText('字段')}</span>
              <Button
                variant="outline"
                size="xs"
                onClick={() =>
                  setFields((current) => [
                    ...current,
                    {
                      key: `field_${current.length + 1}`,
                      label: '新字段',
                      type: 'text',
                      required: false,
                      options: '',
                      showIfKey: '',
                      showIfOperator: 'equals',
                      showIfValue: '',
                    },
                  ])
                }
              >
                {tText('添加字段')}
              </Button>
            </div>
            {fields.map((field, index) => (
              <div key={index} className="grid gap-1.5 rounded-lg border border-border/60 bg-card/70 p-2 sm:grid-cols-6">
                <input aria-label="key" value={field.key} onChange={(event) => updateField(index, { key: event.target.value })} placeholder="key" className="h-6 rounded border border-border/70 bg-card px-1.5 text-[10.5px]" />
                <input aria-label="label" value={field.label} onChange={(event) => updateField(index, { label: event.target.value })} placeholder="label" className="h-6 rounded border border-border/70 bg-card px-1.5 text-[10.5px]" />
                <select aria-label="type" value={field.type} onChange={(event) => updateField(index, { type: event.target.value as IntakeFieldType })} className="h-6 rounded border border-border/70 bg-card px-1 text-[10.5px]">
                  {FIELD_TYPES.map((type) => (
                    <option key={type} value={type}>{type}</option>
                  ))}
                </select>
                <input aria-label="options" value={field.options} onChange={(event) => updateField(index, { options: event.target.value })} placeholder="选项(逗号分隔)" className="h-6 rounded border border-border/70 bg-card px-1.5 text-[10.5px]" />
                <label className="flex items-center gap-1 text-[10.5px]">
                  <input type="checkbox" checked={field.required} onChange={(event) => updateField(index, { required: event.target.checked })} />
                  {tText('必填')}
                </label>
                <div className="flex items-center gap-1 sm:col-span-6">
                  <span className="text-[10px] text-muted-foreground">{tText('显示条件')}</span>
                  <input aria-label="showIfKey" value={field.showIfKey} onChange={(event) => updateField(index, { showIfKey: event.target.value })} placeholder="fieldKey" className="h-6 w-24 rounded border border-border/70 bg-card px-1.5 text-[10.5px]" />
                  <select aria-label="showIfOperator" value={field.showIfOperator} onChange={(event) => updateField(index, { showIfOperator: event.target.value as FieldDraft['showIfOperator'] })} className="h-6 rounded border border-border/70 bg-card px-1 text-[10.5px]">
                    {OPERATORS.map((op) => (
                      <option key={op} value={op}>{op}</option>
                    ))}
                  </select>
                  <input aria-label="showIfValue" value={field.showIfValue} onChange={(event) => updateField(index, { showIfValue: event.target.value })} placeholder="value" className="h-6 w-28 rounded border border-border/70 bg-card px-1.5 text-[10.5px]" />
                  <Button variant="ghost" size="xs" className="ml-auto h-6 text-destructive" onClick={() => setFields((current) => current.filter((_, i) => i !== index))}>
                    {tText('移除')}
                  </Button>
                </div>
              </div>
            ))}
          </div>

          <div className="mt-3 flex items-center gap-2">
            <Button size="xs" disabled={busy} onClick={() => void save()}>
              {busy ? tText('保存中…') : tText('保存表单')}
            </Button>
            <span className="text-[10px] text-muted-foreground/70">
              {tText('附件字段需要 multipart 或 JSON base64 提交')}
            </span>
          </div>
        </div>
      )}
    </section>
  )
}
