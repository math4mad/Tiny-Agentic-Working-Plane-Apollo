/**
 * 新建 Area / 项目的轻量弹层。
 */
import { useState, type FormEvent } from 'react'
import { X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { useT } from '@/i18n'
import { createWorkspaceArea, createWorkspaceProject } from '@/api/workspaceOrg'
import type { AreaId } from '@/domain/workspace'
import { useAppDispatch, useAppSelector } from '@/store/hooks'
import { selectAreas } from '@/store/workspaceSelectors'
import { workspaceActions } from '@/store/workspaceSlice'

/** 弹层模式：新建 Area 或新建项目。 */
export type WorkspaceDialogMode = 'area' | 'project'

/** 弹层属性。 */
export interface WorkspaceDialogProps {
  mode: WorkspaceDialogMode
  onClose: () => void
  /** 创建成功后的回调，参数为新对象 id。 */
  onCreated?: (id: string, mode: WorkspaceDialogMode) => void
}

/** 新建 Area / 项目的表单弹层。 */
export function WorkspaceDialog({ mode, onClose, onCreated }: WorkspaceDialogProps) {
  const { t } = useT()
  const dispatch = useAppDispatch()
  const areas = useAppSelector(selectAreas)
  const [name, setName] = useState('')
  const [description, setDescription] = useState('')
  const [areaId, setAreaId] = useState<AreaId | ''>(areas[0]?.id ?? '')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  async function handleSubmit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault()
    if (busy) return
    const trimmed = name.trim()
    if (trimmed.length === 0) {
      setError(mode === 'area' ? t('请输入 Area 名称') : t('请输入项目名称'))
      return
    }

    setBusy(true)
    setError(null)
    try {
      if (mode === 'area') {
        const area = await createWorkspaceArea(trimmed)
        dispatch(workspaceActions.areaAdded(area))
        onCreated?.(area.id, mode)
      } else {
        const project = await createWorkspaceProject({
          name: trimmed,
          areaId: areaId === '' ? null : areaId,
          description: description.trim().length > 0 ? description.trim() : null,
        })
        dispatch(workspaceActions.projectAdded(project))
        onCreated?.(project.id, mode)
      }
      onClose()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t('创建失败'))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/35 p-4"
      role="presentation"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={mode === 'area' ? t('新建 Area') : t('新建项目')}
        className="w-full max-w-sm rounded-lg border border-border bg-card p-5 shadow-lg"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="flex items-center justify-between">
          <h2 className="text-base font-semibold">
            {mode === 'area' ? t('新建 Area') : t('新建项目')}
          </h2>
          <Button variant="ghost" size="icon-sm" aria-label={t('关闭')} onClick={onClose}>
            <X />
          </Button>
        </div>

        <form onSubmit={(event) => void handleSubmit(event)} className="mt-4 flex flex-col gap-3">
          <label className="flex flex-col gap-1.5 text-xs text-muted-foreground">
            {mode === 'area' ? t('Area 名称') : t('项目名称')}
            <Input
              autoFocus
              value={name}
              onChange={(event) => {
                setName(event.target.value)
                setError(null)
              }}
              placeholder={mode === 'area' ? t('例如：Product') : t('例如：Agent 工作流')}
            />
          </label>

          {mode === 'project' && (
            <>
              <label className="flex flex-col gap-1.5 text-xs text-muted-foreground">
                {t('所属 Area')}
                <select
                  value={areaId}
                  onChange={(event) => setAreaId(event.target.value)}
                  className="h-9 rounded-md border border-input bg-transparent px-2.5 text-sm text-foreground"
                >
                  <option value="">{t('不归属 Area')}</option>
                  {areas.map((area) => (
                    <option key={area.id} value={area.id}>
                      {area.name}
                    </option>
                  ))}
                </select>
              </label>

              <label className="flex flex-col gap-1.5 text-xs text-muted-foreground">
                {t('项目说明')}
                <Input
                  value={description}
                  onChange={(event) => setDescription(event.target.value)}
                  placeholder={t('一句话说明项目目标')}
                />
              </label>
            </>
          )}

          {error !== null && <p className="text-xs text-destructive">{error}</p>}

          <div className="mt-1 flex justify-end gap-2">
            <Button type="button" variant="ghost" onClick={onClose}>
              {t('取消')}
            </Button>
            <Button type="submit" disabled={busy}>
              {t('创建')}
            </Button>
          </div>
        </form>
      </div>
    </div>
  )
}
