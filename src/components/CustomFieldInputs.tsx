/**
 * 项目自定义字段动态表单（TaskFormDialog / TaskDetail 共用）。
 *
 * 根据项目字段定义与当前 TaskType 过滤适用字段，按类型渲染输入控件；
 * 客户端仅做必填星号提示，最终校验仍由服务端完成。
 */
import type { CustomFieldValue, CustomFieldValues, ProjectCustomField } from '@/domain/customField'
import { customFieldAppliesToType } from '@/domain/customField'
import { useT } from '@/i18n'
import { cn } from '@/lib/utils'

const INPUT_CLASS =
  'h-8 w-full rounded-lg border border-border/70 bg-background/60 px-2 text-[12px] text-foreground focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/40 focus-visible:outline-none'

export interface CustomFieldInputsProps {
  fields: readonly ProjectCustomField[]
  typeId: string | null
  values: CustomFieldValues
  onChange: (next: CustomFieldValues) => void
  users?: Array<{ id: string; username: string; name: string }>
  compact?: boolean
  className?: string
}

function isEmptyValue(value: CustomFieldValue | undefined): boolean {
  if (value === undefined || value === null) return true
  if (typeof value === 'string') return value.trim().length === 0
  if (Array.isArray(value)) return value.length === 0
  return false
}

export function CustomFieldInputs({
  fields,
  typeId,
  values,
  onChange,
  users = [],
  compact = false,
  className,
}: CustomFieldInputsProps) {
  const { tText } = useT()
  const applicable = fields.filter((field) => customFieldAppliesToType(field, typeId))
  if (applicable.length === 0) return null

  const setValue = (id: string, value: CustomFieldValue): void => {
    const next: CustomFieldValues = { ...values }
    if (isEmptyValue(value)) delete next[id]
    else next[id] = value
    onChange(next)
  }

  const valueOf = (field: ProjectCustomField): CustomFieldValue => {
    const raw = values[field.id]
    return raw !== undefined ? raw : (field.defaultValue ?? null)
  }

  return (
    <div
      className={cn(
        'grid grid-cols-1 gap-2.5',
        compact ? 'sm:grid-cols-2' : 'sm:grid-cols-2 lg:grid-cols-3',
        className,
      )}
    >
      {applicable.map((field) => {
        const value = valueOf(field)
        const label = (
          <span className="flex items-center gap-1 text-[10.5px] font-medium text-muted-foreground">
            {field.name}
            {field.required && <span className="text-destructive">*</span>}
          </span>
        )
        if (field.type === 'boolean') {
          return (
            <label key={field.id} className="flex flex-col gap-1">
              {label}
              <span className="flex h-8 items-center gap-2 rounded-lg border border-border/70 bg-background/60 px-2 text-[12px]">
                <input
                  type="checkbox"
                  className="size-3.5 accent-primary"
                  checked={value === true}
                  onChange={(event) => setValue(field.id, event.target.checked)}
                />
                <span className="text-muted-foreground">
                  {value === true ? tText('是') : tText('否')}
                </span>
              </span>
            </label>
          )
        }
        if (field.type === 'select') {
          return (
            <label key={field.id} className="flex flex-col gap-1">
              {label}
              <select
                className={INPUT_CLASS}
                value={typeof value === 'string' ? value : ''}
                onChange={(event) => setValue(field.id, event.target.value || null)}
                aria-label={field.name}
              >
                <option value="">{tText('未选择')}</option>
                {field.options.map((option) => (
                  <option key={option} value={option}>
                    {option}
                  </option>
                ))}
              </select>
            </label>
          )
        }
        if (field.type === 'multi_select') {
          const selected = Array.isArray(value) ? value : []
          return (
            <div key={field.id} className="flex flex-col gap-1">
              {label}
              <div className="flex min-h-8 flex-wrap items-center gap-2 rounded-lg border border-border/70 bg-background/60 px-2 py-1.5">
                {field.options.map((option) => {
                  const checked = selected.includes(option)
                  return (
                    <label key={option} className="inline-flex items-center gap-1 text-[11.5px]">
                      <input
                        type="checkbox"
                        className="size-3.5 accent-primary"
                        checked={checked}
                        onChange={() => {
                          const next = checked
                            ? selected.filter((item) => item !== option)
                            : [...selected, option]
                          setValue(field.id, next)
                        }}
                      />
                      {option}
                    </label>
                  )
                })}
              </div>
            </div>
          )
        }
        if (field.type === 'member') {
          return (
            <label key={field.id} className="flex flex-col gap-1">
              {label}
              <select
                className={INPUT_CLASS}
                value={typeof value === 'string' ? value : ''}
                onChange={(event) => setValue(field.id, event.target.value || null)}
                aria-label={field.name}
              >
                <option value="">{tText('未选择')}</option>
                {users.map((user) => (
                  <option key={user.id} value={user.id}>
                    {user.name || user.username}
                  </option>
                ))}
              </select>
            </label>
          )
        }
        if (field.type === 'date') {
          return (
            <label key={field.id} className="flex flex-col gap-1">
              {label}
              <input
                type="date"
                className={INPUT_CLASS}
                value={typeof value === 'string' ? value : ''}
                onChange={(event) => setValue(field.id, event.target.value || null)}
                aria-label={field.name}
              />
            </label>
          )
        }
        if (field.type === 'number') {
          return (
            <label key={field.id} className="flex flex-col gap-1">
              {label}
              <input
                type="number"
                className={INPUT_CLASS}
                value={typeof value === 'number' ? String(value) : ''}
                onChange={(event) =>
                  setValue(
                    field.id,
                    event.target.value === '' ? null : Number(event.target.value),
                  )
                }
                aria-label={field.name}
              />
            </label>
          )
        }
        if (field.type === 'url') {
          return (
            <label key={field.id} className="flex flex-col gap-1">
              {label}
              <input
                type="url"
                className={INPUT_CLASS}
                value={typeof value === 'string' ? value : ''}
                placeholder="https://"
                onChange={(event) => setValue(field.id, event.target.value || null)}
                aria-label={field.name}
              />
            </label>
          )
        }
        return (
          <label key={field.id} className="flex flex-col gap-1">
            {label}
            <input
              type="text"
              className={INPUT_CLASS}
              value={typeof value === 'string' ? value : ''}
              onChange={(event) => setValue(field.id, event.target.value || null)}
              aria-label={field.name}
            />
          </label>
        )
      })}
    </div>
  )
}
