/**
 * 工作区设置 → 垃圾箱：配置已删除任务卡的保留天数（1–365 天，默认 30）。
 * 保留时间变更对垃圾箱中已存在的任务立即生效（到期时间动态计算）。
 */
import { useCallback, useEffect, useState } from 'react'
import { Clock3, Trash2 } from 'lucide-react'
import { fetchTrashSettings, updateTrashSettings } from '@/api/trash'
import { Button } from '@/components/ui/button'
import {
  MAX_TRASH_RETENTION_DAYS,
  MIN_TRASH_RETENTION_DAYS,
  DEFAULT_TRASH_RETENTION_DAYS,
} from '@/domain/trash'
import { useT } from '@/i18n'
import { SettingsSection } from './SettingsShared'

const PRESETS = [7, 30, 90] as const

export function TrashSettingsSection() {
  const { tText } = useT()
  const [days, setDays] = useState<number>(DEFAULT_TRASH_RETENTION_DAYS)
  const [input, setInput] = useState<string>(String(DEFAULT_TRASH_RETENTION_DAYS))
  const [updatedAt, setUpdatedAt] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)

  const load = useCallback(async (): Promise<void> => {
    setLoading(true)
    setError(null)
    try {
      const settings = await fetchTrashSettings()
      setDays(settings.retentionDays)
      setInput(String(settings.retentionDays))
      setUpdatedAt(settings.updatedAt || null)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : tText('读取垃圾箱设置失败'))
    } finally {
      setLoading(false)
    }
  }, [tText])

  useEffect(() => {
    void load()
  }, [load])

  const parsed = Number(input)
  const valid =
    Number.isFinite(parsed) &&
    Number.isInteger(parsed) &&
    parsed >= MIN_TRASH_RETENTION_DAYS &&
    parsed <= MAX_TRASH_RETENTION_DAYS

  const save = async (value: number = parsed): Promise<void> => {
    if (!valid && value === parsed) {
      setError(
        tText('保留天数必须是 {{min}}–{{max}} 之间的整数', {
          min: MIN_TRASH_RETENTION_DAYS,
          max: MAX_TRASH_RETENTION_DAYS,
        }),
      )
      return
    }
    if (busy) return
    setBusy(true)
    setError(null)
    setNotice(null)
    try {
      const settings = await updateTrashSettings({ retentionDays: value })
      setDays(settings.retentionDays)
      setInput(String(settings.retentionDays))
      setUpdatedAt(settings.updatedAt || null)
      setNotice(tText('已保存：垃圾箱保留 {{days}} 天', { days: settings.retentionDays }))
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : tText('保存垃圾箱设置失败'))
    } finally {
      setBusy(false)
    }
  }

  return (
    <SettingsSection
      title={tText('垃圾箱')}
      hint={tText('删除的任务卡先进入垃圾箱，超过保留天数后自动永久清理；修改保留天数对已在垃圾箱中的任务立即生效。')}
      scope="workspace"
      action={
        <span className="inline-flex items-center gap-1 text-[10.5px] text-muted-foreground">
          <Trash2 className="size-3" />
          {loading ? tText('读取中…') : tText('当前 {{days}} 天', { days })}
        </span>
      }
    >
      <div className="flex flex-col gap-2 rounded-xl border border-border/70 bg-card p-3">
        <div className="flex flex-wrap items-center gap-2">
          <label
            htmlFor="trash-retention-days"
            className="text-[11.5px] font-medium text-foreground/80"
          >
            {tText('任务保留天数')}
          </label>
          <input
            id="trash-retention-days"
            type="number"
            min={MIN_TRASH_RETENTION_DAYS}
            max={MAX_TRASH_RETENTION_DAYS}
            step={1}
            value={input}
            onChange={(event) => {
              setInput(event.target.value)
              setNotice(null)
              setError(null)
            }}
            className="h-8 w-20 rounded-lg border border-border/70 bg-background px-2 text-[12px] tabular-nums outline-none focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/30"
            aria-label={tText('垃圾箱保留天数')}
          />
          <span className="text-[11px] text-muted-foreground">
            {tText('天（{{min}}–{{max}}）', {
              min: MIN_TRASH_RETENTION_DAYS,
              max: MAX_TRASH_RETENTION_DAYS,
            })}
          </span>
          <Button
            size="xs"
            className="h-7"
            disabled={busy || loading || !valid || parsed === days}
            onClick={() => void save()}
          >
            {busy ? tText('保存中…') : tText('保存')}
          </Button>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-[10.5px] text-muted-foreground">{tText('快捷：')}</span>
          {PRESETS.map((preset) => (
            <button
              key={preset}
              type="button"
              disabled={busy}
              onClick={() => {
                setInput(String(preset))
                if (preset !== parsed || preset !== days) void save(preset)
              }}
              className={
                days === preset
                  ? 'rounded-full bg-secondary px-2 py-0.5 text-[10.5px] font-medium text-secondary-foreground'
                  : 'rounded-full border border-border/70 px-2 py-0.5 text-[10.5px] text-muted-foreground hover:bg-accent disabled:opacity-50'
              }
            >
              {tText('{{days}} 天', { days: preset })}
            </button>
          ))}
          {updatedAt !== null && (
            <span className="ml-auto inline-flex items-center gap-1 text-[10px] text-muted-foreground/75">
              <Clock3 className="size-2.5" />
              {tText('最近更新')}：{new Date(updatedAt).toLocaleString()}
            </span>
          )}
        </div>
        {notice !== null && (
          <p className="text-[10.5px] text-emerald-600 dark:text-emerald-400">{notice}</p>
        )}
        {error !== null && <p className="text-[10.5px] text-destructive">{error}</p>}
        <p className="text-[10px] leading-4 text-muted-foreground/75">
          {tText('到期任务会在打开垃圾箱或后台定时任务运行时被永久清理（含 Memo / 评论 / 关键决策证据等关联记录）。')}
        </p>
      </div>
    </SettingsSection>
  )
}
