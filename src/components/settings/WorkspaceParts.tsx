/**
 * 工作区设置里复用的小组件：复制 URI 按钮与新建研究报告弹层（Research 附件上传）。
 */
import { useEffect, useState } from 'react'
import { Check, Link2 } from 'lucide-react'
import { MarkdownEditor } from '@/components/MarkdownEditor'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Modal } from '@/components/ui/modal'
import { uploadAttachment } from '@/api/attachments'
import type { Project } from '@/domain/workspace'
import { useT } from '@/i18n'
import { copyToClipboard } from '@/lib/taskLink'

/** 复制 URI 的小按钮。 */
export function CopyUri({ uri }: { uri: string }) {
  const [copied, setCopied] = useState(false)
  const { t } = useT()
  return (
    <button
      type="button"
      aria-label={t('复制 URI')}
      title={uri}
      onClick={() => {
        void copyToClipboard(uri).then((ok) => {
          if (!ok) return
          setCopied(true)
          window.setTimeout(() => setCopied(false), 1200)
        })
      }}
      className="flex size-4.5 shrink-0 items-center justify-center rounded text-muted-foreground/50 transition-colors hover:bg-accent hover:text-foreground"
    >
      {copied ? <Check className="size-2.5 text-emerald-600" /> : <Link2 className="size-2.5" />}
    </button>
  )
}

/** 新建研究报告弹层属性。 */
export interface ResearchDialogProps {
  /** 可选的所属项目（research 附件按项目归属）。 */
  projects: Project[]
  onClose: () => void
  onCreated: () => void
}

/** 新建研究报告：把标题 + Markdown 正文转为 `.md` 文件，作为 Research 附件上传。 */
export function ResearchDialog({ projects, onClose, onCreated }: ResearchDialogProps) {
  const { t } = useT()
  const [title, setTitle] = useState('')
  const [body, setBody] = useState('')
  const [projectId, setProjectId] = useState(projects[0]?.id ?? '')
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    if (!projects.some((project) => project.id === projectId)) {
      setProjectId(projects[0]?.id ?? '')
    }
  }, [projectId, projects])

  const save = async (): Promise<void> => {
    const nextTitle = title.trim()
    const nextBody = body.trim()
    if (nextTitle.length === 0 || nextBody.length === 0) {
      setError(t('请填写标题与正文'))
      return
    }
    if (projectId.length === 0) {
      setError(t('请选择所属项目'))
      return
    }
    setSaving(true)
    setError(null)
    try {
      const safeName = nextTitle.replace(/[\\/:*?"<>|]/g, '_').slice(0, 80) || 'research'
      const file = new File([`# ${nextTitle}\n\n${nextBody}\n`], `${safeName}.md`, {
        type: 'text/markdown',
      })
      await uploadAttachment(projectId, file, 'research')
      onCreated()
      onClose()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t('保存失败'))
    } finally {
      setSaving(false)
    }
  }

  return (
    <Modal
      title={t('新建研究报告')}
      subtitle={t('保存为项目 Research 附件（.md）')}
      widthClass="max-w-lg"
      onClose={onClose}
      footer={
        <>
          <Button variant="ghost" size="sm" onClick={onClose}>
            {t('取消')}
          </Button>
          <Button size="sm" onClick={() => void save()} disabled={saving}>
            {t('保存')}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3">
        <label className="flex flex-col gap-1 text-[11px] text-muted-foreground">
          {t('所属项目')}
          <select
            value={projectId}
            onChange={(event) => {
              setProjectId(event.target.value)
              setError(null)
            }}
            className="h-8 rounded-lg border border-border/70 bg-background/60 px-2 text-[12px] text-foreground focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/40 focus-visible:outline-none"
          >
            {projects.length === 0 ? (
              <option value="">{t('暂无项目')}</option>
            ) : (
              projects.map((project) => (
                <option key={project.id} value={project.id}>
                  {project.name}
                </option>
              ))
            )}
          </select>
        </label>
        <Input
          autoFocus
          value={title}
          onChange={(event) => {
            setTitle(event.target.value)
            setError(null)
          }}
          placeholder={t('报告标题，例如：Jira 调研')}
          className="text-[13px]"
        />
        <MarkdownEditor
          value={body}
          onChange={(value) => {
            setBody(value)
            setError(null)
          }}
          minHeightClass="min-h-36"
          ariaLabel={t('研究报告正文')}
        />
        {error !== null && <p className="text-[11px] text-destructive">{error}</p>}
      </div>
    </Modal>
  )
}
