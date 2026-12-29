/**
 * 项目分支栏（阶段 1）：main 项目显示分支切换器 + 创建分支入口；
 * branch 项目显示分支徽标、父项目链接、base revision、放弃分支入口。
 */
import { useMemo, useState } from 'react'
import { Link, useNavigate } from '@tanstack/react-router'
import { GitBranch, Plus, Undo2 } from 'lucide-react'
import { abandonProjectBranch, createProjectBranch } from '@/api/workspaceOrg'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Modal } from '@/components/ui/modal'
import { Badge } from '@/components/ui/badge'
import { ProjectBranchPanel } from '@/components/project/ProjectBranchPanel'
import type { Project } from '@/domain/workspace'
import { useAppDispatch, useAppSelector } from '@/store/hooks'
import { workspaceActions } from '@/store/workspaceSlice'
import { selectProjects } from '@/store/workspaceSelectors'

const BRANCH_STATUS_LABEL: Record<string, string> = {
  active: '活跃',
  merge_requested: '待合并',
  merged: '已合并',
  reverted: '已回滚',
  abandoned: '已放弃',
}

export function ProjectBranchBar({ project }: { project: Project }) {
  const navigate = useNavigate()
  const dispatch = useAppDispatch()
  const allProjects = useAppSelector(selectProjects)
  const [createOpen, setCreateOpen] = useState(false)
  const [panelOpen, setPanelOpen] = useState(false)
  const [name, setName] = useState('')
  const [purpose, setPurpose] = useState('')
  const [copyTasks, setCopyTasks] = useState(true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const isBranch = project.kind === 'branch' && project.parentProjectId !== null
  const mainProjectId = isBranch ? (project.parentProjectId as string) : project.id
  const mainProject = useMemo(
    () => allProjects.find((item) => item.id === mainProjectId) ?? null,
    [allProjects, mainProjectId],
  )
  const branches = useMemo(
    () =>
      allProjects.filter(
        (item) =>
          item.kind === 'branch' &&
          item.parentProjectId === mainProjectId &&
          item.branch !== null,
      ),
    [allProjects, mainProjectId],
  )

  const switchTo = (projectId: string): void => {
    if (projectId === project.id) return
    void navigate({ to: '/projects/$projectId', params: { projectId }, search: {} })
  }

  const submitCreate = async (): Promise<void> => {
    if (busy) return
    const trimmed = name.trim()
    if (trimmed.length === 0) {
      setError('分支名称不能为空')
      return
    }
    setBusy(true)
    setError(null)
    try {
      const created = await createProjectBranch({
        projectId: mainProjectId,
        name: trimmed,
        purpose: purpose.trim() || null,
        copyTasks,
      })
      dispatch(workspaceActions.projectUpdated(created))
      setCreateOpen(false)
      setName('')
      setPurpose('')
      setCopyTasks(true)
      switchTo(created.id)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setBusy(false)
    }
  }

  const abandon = async (): Promise<void> => {
    if (busy) return
    if (!window.confirm(`确认放弃分支「${project.name}」？main 项目不会受影响。`)) return
    setBusy(true)
    setError(null)
    try {
      const updated = await abandonProjectBranch(project.id)
      dispatch(workspaceActions.projectUpdated(updated))
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setBusy(false)
    }
  }

  const status = project.branch?.status ?? 'active'

  return (
    <div className="mt-1.5 flex flex-wrap items-center gap-2 text-[11.5px]">
      {isBranch && (
        <Badge className="h-5 rounded-md bg-violet-500/15 px-1.5 text-[10.5px] font-medium text-violet-700 dark:text-violet-300">
          <GitBranch className="mr-1 size-3" />
          分支 · {BRANCH_STATUS_LABEL[status] ?? status}
        </Badge>
      )}
      {isBranch && mainProject !== null && (
        <Link
          to="/projects/$projectId"
          params={{ projectId: mainProject.id }}
          search={{}}
          className="text-muted-foreground underline-offset-2 hover:text-foreground hover:underline"
        >
          ← 返回 main：{mainProject.name}
        </Link>
      )}
      {isBranch && project.branch !== null && (
        <span className="text-muted-foreground/80">
          base {project.branch.baseRevisionId.slice(0, 8)}
          {project.branch.purpose.length > 0 ? ` · ${project.branch.purpose}` : ''}
        </span>
      )}
      <div className="ml-auto flex items-center gap-1.5">
        {(branches.length > 0 || isBranch) && (
          <select
            aria-label="切换项目分支"
            className="h-6 rounded-md border border-border/70 bg-background px-1.5 text-[11px] text-foreground"
            value={project.id}
            onChange={(event) => switchTo(event.target.value)}
          >
            {mainProject !== null && (
              <option value={mainProject.id}>main · {mainProject.name}</option>
            )}
            {branches.map((branch) => (
              <option key={branch.id} value={branch.id}>
                {branch.name} · {BRANCH_STATUS_LABEL[branch.branch?.status ?? 'active'] ?? ''}
              </option>
            ))}
          </select>
        )}
        {!isBranch && mainProject !== null && (
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="h-6 gap-1 px-2 text-[11px]"
            onClick={() => setCreateOpen(true)}
          >
            <Plus className="size-3" />
            创建分支
          </Button>
        )}
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="h-6 gap-1 px-2 text-[11px]"
          onClick={() => setPanelOpen(true)}
        >
          分支与合并
        </Button>
        {isBranch && (status === 'active' || status === 'merge_requested') && (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="h-6 gap-1 px-2 text-[11px] text-destructive"
            disabled={busy}
            onClick={() => void abandon()}
          >
            <Undo2 className="size-3" />
            放弃分支
          </Button>
        )}
      </div>
      {error !== null && !createOpen && (
        <span className="w-full text-[11px] text-destructive">{error}</span>
      )}
      {panelOpen && <ProjectBranchPanel project={project} onClose={() => setPanelOpen(false)} />}
      {createOpen && (
        <Modal
          title="创建项目分支"
          subtitle={`从 main 项目「${project.name}」签出隔离分支；分支内修改不会影响 main。`}
          onClose={() => !busy && setCreateOpen(false)}
          footer={
            <div className="flex justify-end gap-2">
              <Button variant="ghost" size="sm" disabled={busy} onClick={() => setCreateOpen(false)}>
                取消
              </Button>
              <Button size="sm" disabled={busy} onClick={() => void submitCreate()}>
                {busy ? '创建中…' : '创建分支'}
              </Button>
            </div>
          }
        >
          <div className="flex flex-col gap-3">
            <label className="flex flex-col gap-1 text-[12px]">
              <span className="text-muted-foreground">分支名称</span>
              <Input
                autoFocus
                value={name}
                maxLength={64}
                placeholder="feature/project-branch"
                onChange={(event) => setName(event.target.value)}
              />
            </label>
            <label className="flex flex-col gap-1 text-[12px]">
              <span className="text-muted-foreground">用途说明（可选）</span>
              <Input
                value={purpose}
                maxLength={1000}
                placeholder="这个分支要做什么"
                onChange={(event) => setPurpose(event.target.value)}
              />
            </label>
            <label className="flex items-center gap-2 text-[12px]">
              <input
                type="checkbox"
                checked={copyTasks}
                onChange={(event) => setCopyTasks(event.target.checked)}
              />
              复制 main 当前任务快照到分支（不勾选则只创建空分支容器）
            </label>
            {error !== null && <p className="text-[12px] text-destructive">{error}</p>}
          </div>
        </Modal>
      )}
    </div>
  )
}
