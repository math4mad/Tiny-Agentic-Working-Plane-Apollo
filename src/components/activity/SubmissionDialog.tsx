/**
 * 提交记录弹层：谁、在哪台机器、提交了哪个版本。
 */
import { useState } from 'react'
import { ActorFields } from '@/components/activity/ActorFields'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Modal } from '@/components/ui/modal'
import { useT } from '@/i18n'
import { DEFAULT_AGENT, type Actor } from '@/domain/activity'
import { useAppDispatch } from '@/store/hooks'
import { activityActions } from '@/store/activitySlice'

/** 提交记录弹层属性。 */
export interface SubmissionDialogProps {
  taskId: string
  onClose: () => void
}

/** 新增一次提交记录；时间由服务端记录。 */
export function SubmissionDialog({ taskId, onClose }: SubmissionDialogProps) {
  const { t } = useT()
  const dispatch = useAppDispatch()
  const [actor, setActor] = useState<Actor>(DEFAULT_AGENT)
  const [hash, setHash] = useState('')
  const [machine, setMachine] = useState(
    typeof navigator === 'undefined' ? '' : navigator.platform,
  )
  const [note, setNote] = useState('')
  const [prUrl, setPrUrl] = useState('')
  const [commitUrl, setCommitUrl] = useState('')
  const [branch, setBranch] = useState('')
  const [error, setError] = useState<string | null>(null)

  const submit = (): void => {
    if (actor.name.trim().length === 0) {
      setError(t('请填写提交人'))
      return
    }
    dispatch(
      activityActions.submissionCreateRequested({
        taskId,
        actor: { ...actor, name: actor.name.trim() },
        hash,
        machine,
        note,
        prUrl: prUrl.trim() || null,
        commitUrl: commitUrl.trim() || null,
        branch: branch.trim() || null,
      }),
    )
    onClose()
  }

  return (
    <Modal
      title={t('记录提交')}
      subtitle={t('提交时间自动记录；提交人可以是 Agent 或 Human')}
      widthClass="max-w-lg"
      onClose={onClose}
      footer={
        <>
          <Button variant="ghost" size="sm" onClick={onClose}>
            {t('取消')}
          </Button>
          <Button size="sm" onClick={submit}>
            {t('提交')}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3">
        <ActorFields actor={actor} onChange={setActor} />

        <div className="grid grid-cols-2 gap-2">
          <label className="flex flex-col gap-1 text-[11px] text-muted-foreground">
            {t('提交 hash')}
            <Input
              value={hash}
              onChange={(event) => setHash(event.target.value)}
              placeholder={t('例如：a1b2c3d')}
              className="font-mono text-[12px]"
            />
          </label>
          <label className="flex flex-col gap-1 text-[11px] text-muted-foreground">
            {t('提交机器')}
            <Input
              value={machine}
              onChange={(event) => setMachine(event.target.value)}
              placeholder={t('例如：build-agent-01')}
              className="text-[12px]"
            />
          </label>
        </div>

        <label className="flex flex-col gap-1 text-[11px] text-muted-foreground">
          {t('说明（可选）')}
          <Input
            value={note}
            onChange={(event) => setNote(event.target.value)}
            placeholder={t('一句话说明这次提交改了什么')}
            className="text-[13px]"
          />
        </label>

        <div className="grid grid-cols-2 gap-2">
          <label className="flex flex-col gap-1 text-[11px] text-muted-foreground">
            {t('PR 链接（可选）')}
            <Input
              value={prUrl}
              onChange={(event) => setPrUrl(event.target.value)}
              placeholder="https://github.com/org/repo/pull/1"
              className="text-[12px]"
            />
          </label>
          <label className="flex flex-col gap-1 text-[11px] text-muted-foreground">
            {t('Commit 链接（可选）')}
            <Input
              value={commitUrl}
              onChange={(event) => setCommitUrl(event.target.value)}
              placeholder="https://github.com/org/repo/commit/…"
              className="text-[12px]"
            />
          </label>
        </div>

        <label className="flex flex-col gap-1 text-[11px] text-muted-foreground">
          {t('分支（可选）')}
          <Input
            value={branch}
            onChange={(event) => setBranch(event.target.value)}
            placeholder="feat/task-branch"
            className="font-mono text-[12px]"
          />
        </label>

        {error !== null && <p className="text-[11px] text-destructive">{error}</p>}
      </div>
    </Modal>
  )
}
