/**
 * 项目分支合并与回滚面板（阶段 2）：
 * - 创建 / 刷新 / 审批 / 拒绝 MergeRequest；
 * - 展示三方 diff（新增任务、字段 old → new、冲突）与冲突解决；
 * - 合并历史、撤销合并（revert_merge）与回滚记录；重新打开已合并/已回滚分支。
 */
import { useCallback, useEffect, useMemo, useState } from 'react'
import { fetchWorkspaceOrg } from '@/api/workspaceOrg'
import {
  approveMergeRequest,
  createMergeRequest,
  fetchMergeRecords,
  fetchMergeRequests,
  fetchProjectBranchDiff,
  fetchProjectRevisions,
  fetchRollbackRecords,
  mergeProjectBranch,
  rebaseProjectBranchApi,
  refreshMergeRequest,
  rejectMergeRequest,
  reopenProjectBranch,
  resolveMergeConflict,
  restoreProjectSnapshotApi,
  rollbackProjectMerge,
  type MergeConflict,
  type MergeDiff,
  type MergeRecord,
  type MergeRequest,
  type ProjectRevision,
  type RollbackRecord,
} from '@/api/projectBranches'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Modal } from '@/components/ui/modal'
import type { Project } from '@/domain/workspace'
import { useAppDispatch, useAppSelector } from '@/store/hooks'
import { todoActions } from '@/store/todoSlice'
import { workspaceActions } from '@/store/workspaceSlice'
import { selectProjects } from '@/store/workspaceSelectors'

const STATUS_LABEL: Record<string, string> = {
  draft: '草稿',
  open: '待审批',
  approved: '已批准',
  merged: '已合并',
  rejected: '已拒绝',
  closed: '已关闭',
}

const FIELD_LABEL: Record<string, string> = {
  title: '标题',
  notes: '描述',
  priority: '优先级',
  bucket: '分组',
  status: '状态',
  dueDate: '截止日期',
  tags: '标签',
  assigneeId: '负责人',
  estimate: '估算',
  delegate: '委派',
  typeId: '任务类型',
  customFields: '自定义字段',
  blockedBy: '依赖',
  __missingInMain: '主项目任务缺失',
}

function formatValue(value: unknown): string {
  if (value === null || value === undefined) return '—'
  if (typeof value === 'string') return value.length > 60 ? `${value.slice(0, 60)}…` : value
  if (typeof value === 'number' || typeof value === 'boolean') return String(value)
  if (Array.isArray(value)) return value.map((item) => formatValue(item)).join(', ') || '[]'
  try {
    const text = JSON.stringify(value)
    return text.length > 80 ? `${text.slice(0, 80)}…` : text
  } catch {
    return String(value)
  }
}

function fieldLabel(field: string): string {
  return FIELD_LABEL[field] ?? field
}

export function ProjectBranchPanel({
  project,
  onClose,
}: {
  project: Project
  onClose: () => void
}) {
  const dispatch = useAppDispatch()
  const allProjects = useAppSelector(selectProjects)
  const isBranch = project.kind === 'branch' && project.parentProjectId !== null
  const mainProjectId = isBranch ? (project.parentProjectId as string) : project.id
  const mainProject = useMemo(
    () => allProjects.find((item) => item.id === mainProjectId) ?? null,
    [allProjects, mainProjectId],
  )
  const [mergeRequests, setMergeRequests] = useState<MergeRequest[]>([])
  const [mergeRecords, setMergeRecords] = useState<MergeRecord[]>([])
  const [rollbackRecords, setRollbackRecords] = useState<RollbackRecord[]>([])
  const [revisions, setRevisions] = useState<ProjectRevision[]>([])
  const [previewDiff, setPreviewDiff] = useState<MergeDiff | null>(null)
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const projectName = useCallback(
    (projectId: string) =>
      allProjects.find((item) => item.id === projectId)?.name ?? projectId.slice(0, 8),
    [allProjects],
  )

  const load = useCallback(async (): Promise<void> => {
    try {
      const [mrs, records, rollbacks, revs, preview] = await Promise.all([
        fetchMergeRequests(mainProjectId),
        fetchMergeRecords(mainProjectId),
        fetchRollbackRecords(mainProjectId),
        fetchProjectRevisions(mainProjectId),
        isBranch
          ? fetchProjectBranchDiff(project.id).catch(() => null)
          : Promise.resolve(null),
      ])
      setMergeRequests(mrs)
      setMergeRecords(records)
      setRollbackRecords(rollbacks)
      setRevisions(revs)
      setPreviewDiff(preview)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setLoading(false)
    }
  }, [isBranch, mainProjectId, project.id])

  useEffect(() => {
    void load()
  }, [load])

  const refreshOrgAndTasks = useCallback(async (): Promise<void> => {
    try {
      const org = await fetchWorkspaceOrg()
      dispatch(workspaceActions.orgLoaded(org))
      dispatch(todoActions.loadRequested())
    } catch {
      // 忽略刷新失败，下次操作会重试
    }
  }, [dispatch])

  const run = useCallback(
    async (work: () => Promise<void>): Promise<void> => {
      if (busy) return
      setBusy(true)
      setError(null)
      try {
        await work()
        await refreshOrgAndTasks()
        await load()
      } catch (cause) {
        setError(cause instanceof Error ? cause.message : String(cause))
      } finally {
        setBusy(false)
      }
    },
    [busy, load, refreshOrgAndTasks],
  )

  const branchStatus = project.branch?.status ?? null

  return (
    <Modal
      title="项目分支 · 合并与回滚"
      subtitle={
        isBranch
          ? `${project.name} → ${mainProject?.name ?? mainProjectId}`
          : `${project.name} 的分支与合并历史`
      }
      onClose={onClose}
      widthClass="max-w-3xl"
    >
      <div className="flex max-h-[68vh] flex-col gap-4 overflow-y-auto pr-1 text-[12px]">
        {error !== null && (
          <div className="rounded-md border border-destructive/30 bg-destructive/5 px-2.5 py-1.5 text-[11.5px] text-destructive">
            {error}
          </div>
        )}
        <div className="flex flex-wrap items-center gap-2">
          {isBranch && (branchStatus === 'active' || branchStatus === 'merge_requested') && (
            <Button
              type="button"
              size="sm"
              className="h-7 text-[11.5px]"
              disabled={busy}
              onClick={() =>
                void run(async () => {
                  await createMergeRequest({ sourceBranchId: project.id })
                })
              }
            >
              创建合并请求
            </Button>
          )}
          {isBranch && (branchStatus === 'active' || branchStatus === 'merge_requested') && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="h-7 text-[11.5px]"
              disabled={busy}
              title="把 main 自 base 以来的单边修改同步进分支并更新 base revision"
              onClick={() =>
                void run(async () => {
                  await rebaseProjectBranchApi(project.id)
                })
              }
            >
              同步 main（Rebase）
            </Button>
          )}
          {isBranch && (branchStatus === 'merged' || branchStatus === 'reverted') && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="h-7 text-[11.5px]"
              disabled={busy}
              onClick={() =>
                void run(async () => {
                  await reopenProjectBranch(project.id)
                })
              }
            >
              重新打开分支
            </Button>
          )}
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="h-7 text-[11.5px]"
            disabled={busy}
            onClick={() => void load()}
          >
            刷新列表
          </Button>
        </div>

        {isBranch && previewDiff !== null && (
          <section className="flex flex-col gap-1.5 rounded-lg border border-border/70 bg-muted/20 p-3">
            <h3 className="text-[12px] font-semibold">当前分支对比 main（预览）</h3>
            <div className="flex flex-wrap gap-2 text-[11px] text-muted-foreground">
              <span>新增任务 {previewDiff.addedTasks.length}</span>
              <span>修改任务 {previewDiff.modifiedTasks.length}</span>
              <span>冲突 {previewDiff.conflicts.length}</span>
            </div>
            {previewDiff.addedTasks.length === 0 &&
              previewDiff.modifiedTasks.length === 0 && (
                <p className="text-[11.5px] text-muted-foreground">分支与 main 无任务差异。</p>
              )}
            {previewDiff.addedTasks.map((task) => (
              <p key={`preview-add-${task.taskId}`} className="text-[11.5px] text-muted-foreground">
                + {task.title}
              </p>
            ))}
            {previewDiff.modifiedTasks.map((task) => (
              <p key={`preview-mod-${task.taskId}`} className="text-[11.5px] text-muted-foreground">
                ~ {task.title}：{task.fields.map((field) => fieldLabel(field.field)).join('、') || '无字段变更'}
              </p>
            ))}
          </section>
        )}

        <section className="flex flex-col gap-2">
          <h3 className="text-[12px] font-semibold">合并请求</h3>
          {loading ? (
            <p className="text-muted-foreground">加载中…</p>
          ) : mergeRequests.length === 0 ? (
            <p className="text-muted-foreground">
              暂无合并请求。
              {isBranch && branchStatus === 'active' ? '点击「创建合并请求」计算 diff。' : ''}
            </p>
          ) : (
            mergeRequests.map((mr) => {
              const unresolved = mr.diff.conflicts.filter((item) => !item.resolved)
              const canReview = mr.status === 'open' || mr.status === 'approved'
              return (
                <div
                  key={mr.id}
                  className="flex flex-col gap-2 rounded-lg border border-border/70 p-3"
                >
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-medium">{mr.title}</span>
                    <Badge variant="outline" className="h-5 rounded-md px-1.5 text-[10.5px]">
                      {STATUS_LABEL[mr.status] ?? mr.status}
                    </Badge>
                    <span className="text-[11px] text-muted-foreground">
                      {projectName(mr.sourceBranchId)} → {projectName(mr.targetProjectId)}
                    </span>
                    <span className="ml-auto text-[11px] text-muted-foreground">
                      v{mr.version} · {new Date(mr.updatedAt).toLocaleString()}
                    </span>
                  </div>
                  {mr.description.length > 0 && (
                    <p className="text-[11.5px] text-muted-foreground">{mr.description}</p>
                  )}
                  <div className="flex flex-wrap gap-2 text-[11px] text-muted-foreground">
                    <span>新增任务 {mr.diff.addedTasks.length}</span>
                    <span>修改任务 {mr.diff.modifiedTasks.length}</span>
                    <span>冲突 {mr.diff.conflicts.length}</span>
                    <span>审批 {mr.approvals.length}</span>
                  </div>

                  {mr.diff.addedTasks.length > 0 && (
                    <div className="rounded-md bg-muted/40 px-2 py-1.5">
                      <p className="mb-1 font-medium text-[11.5px]">新增任务</p>
                      {mr.diff.addedTasks.map((task) => (
                        <p key={task.taskId} className="text-[11.5px] text-muted-foreground">
                          + {task.title}
                        </p>
                      ))}
                    </div>
                  )}
                  {mr.diff.modifiedTasks.length > 0 && (
                    <div className="rounded-md bg-muted/40 px-2 py-1.5">
                      <p className="mb-1 font-medium text-[11.5px]">修改任务（main → branch）</p>
                      {mr.diff.modifiedTasks.map((task) => (
                        <div key={task.taskId} className="mb-1.5 last:mb-0">
                          <p className="text-[11.5px] font-medium">{task.title}</p>
                          {task.fields.length === 0 ? (
                            <p className="text-[11px] text-destructive">主项目任务缺失（需冲突解决）</p>
                          ) : (
                            task.fields.map((field) => (
                              <p key={field.field} className="text-[11px] text-muted-foreground">
                                {fieldLabel(field.field)}：{formatValue(field.mainValue)} →{' '}
                                {formatValue(field.branchValue)}
                              </p>
                            ))
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                  {mr.diff.conflicts.length > 0 && (
                    <div className="flex flex-col gap-1.5 rounded-md border border-amber-500/30 bg-amber-500/5 px-2 py-1.5">
                      <p className="font-medium text-[11.5px]">冲突</p>
                      {mr.diff.conflicts.map((conflict: MergeConflict) => (
                        <div
                          key={`${conflict.taskId}:${conflict.field}`}
                          className="flex flex-wrap items-center gap-2 text-[11.5px]"
                        >
                          <span className="font-medium">{conflict.title}</span>
                          <span className="text-muted-foreground">
                            {fieldLabel(conflict.field)}：main={formatValue(conflict.mainValue)} /
                            branch={formatValue(conflict.branchValue)}
                          </span>
                          {conflict.resolved ? (
                            <Badge
                              variant="outline"
                              className="h-4.5 rounded px-1.5 text-[10px]"
                            >
                              已解决：{conflict.resolution}
                            </Badge>
                          ) : (
                            <span className="flex items-center gap-1">
                              <Button
                                type="button"
                                variant="outline"
                                size="sm"
                                className="h-5 px-1.5 text-[10.5px]"
                                disabled={busy || !canReview}
                                onClick={() =>
                                  void run(async () => {
                                    await resolveMergeConflict(
                                      {
                                        mergeRequestId: mr.id,
                                        taskId: conflict.taskId,
                                        field: conflict.field,
                                        choice: 'main',
                                      },
                                      mr.version,
                                    )
                                  })
                                }
                              >
                                取 main
                              </Button>
                              <Button
                                type="button"
                                variant="outline"
                                size="sm"
                                className="h-5 px-1.5 text-[10.5px]"
                                disabled={busy || !canReview}
                                onClick={() =>
                                  void run(async () => {
                                    await resolveMergeConflict(
                                      {
                                        mergeRequestId: mr.id,
                                        taskId: conflict.taskId,
                                        field: conflict.field,
                                        choice: 'branch',
                                      },
                                      mr.version,
                                    )
                                  })
                                }
                              >
                                取 branch
                              </Button>
                              <Button
                                type="button"
                                variant="outline"
                                size="sm"
                                className="h-5 px-1.5 text-[10.5px]"
                                disabled={busy || !canReview}
                                onClick={() => {
                                  const raw = window.prompt('手动值（JSON，例如 "文本" 或 ["标签"]）')
                                  if (raw === null) return
                                  let value: unknown = raw
                                  try {
                                    value = JSON.parse(raw)
                                  } catch {
                                    value = raw
                                  }
                                  void run(async () => {
                                    await resolveMergeConflict(
                                      {
                                        mergeRequestId: mr.id,
                                        taskId: conflict.taskId,
                                        field: conflict.field,
                                        choice: 'manual',
                                        value,
                                      },
                                      mr.version,
                                    )
                                  })
                                }}
                              >
                                手动…
                              </Button>
                            </span>
                          )}
                        </div>
                      ))}
                    </div>
                  )}

                  {mr.approvals.length > 0 && (
                    <div className="text-[11px] text-muted-foreground">
                      审批：
                      {mr.approvals
                        .map(
                          (approval) =>
                            `${approval.actorId}${approval.comment.length > 0 ? `（${approval.comment}）` : ''}`,
                        )
                        .join('，')}
                    </div>
                  )}

                  {canReview && (
                    <div className="flex flex-wrap items-center gap-1.5">
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        className="h-6 px-2 text-[11px]"
                        disabled={busy}
                        onClick={() =>
                          void run(async () => {
                            await refreshMergeRequest(mr.id, mr.version)
                          })
                        }
                      >
                        刷新 diff
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        className="h-6 px-2 text-[11px]"
                        disabled={busy || mr.status === 'approved' || unresolved.length > 0}
                        title={unresolved.length > 0 ? '请先解决所有冲突' : undefined}
                        onClick={() =>
                          void run(async () => {
                            await approveMergeRequest(mr.id, null, mr.version)
                          })
                        }
                      >
                        批准
                      </Button>
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        className="h-6 px-2 text-[11px]"
                        disabled={busy}
                        onClick={() => {
                          const reason = window.prompt('拒绝原因（可选）') ?? undefined
                          void run(async () => {
                            await rejectMergeRequest(mr.id, reason ?? null, mr.version)
                          })
                        }}
                      >
                        拒绝
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        className="h-6 px-2 text-[11px]"
                        disabled={busy || mr.status !== 'approved' || unresolved.length > 0}
                        title={
                          mr.status !== 'approved'
                            ? '需要 Human 项目管理员/所有者批准后才能合并'
                            : unresolved.length > 0
                              ? '请先解决所有冲突'
                              : undefined
                        }
                        onClick={() =>
                          void run(async () => {
                            await mergeProjectBranch(mr.id, mr.version)
                          })
                        }
                      >
                        合并到 main
                      </Button>
                    </div>
                  )}
                </div>
              )
            })
          )}
        </section>

        <section className="flex flex-col gap-2">
          <h3 className="text-[12px] font-semibold">合并历史</h3>
          {mergeRecords.length === 0 ? (
            <p className="text-muted-foreground">暂无合并记录。</p>
          ) : (
            mergeRecords.map((record) => {
              const rolled = rollbackRecords.find(
                (item) => item.targetMergeId === record.id,
              )
              const created = record.appliedChanges.tasksCreated.length
              const updated = record.appliedChanges.tasksUpdated.length
              return (
                <div
                  key={record.id}
                  className="flex flex-wrap items-center gap-2 rounded-lg border border-border/70 px-3 py-2"
                >
                  <span className="font-medium">{projectName(record.sourceBranchId)}</span>
                  <span className="text-[11px] text-muted-foreground">
                    {new Date(record.mergedAt).toLocaleString()} · 新增 {created} / 修改 {updated}
                  </span>
                  {rolled !== undefined ? (
                    <Badge variant="outline" className="h-4.5 rounded px-1.5 text-[10px]">
                      已回滚{rolled.forced ? '（强制）' : ''}
                    </Badge>
                  ) : (
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      className="ml-auto h-6 px-2 text-[11px] text-destructive"
                      disabled={busy}
                      onClick={() => {
                        const reason = window.prompt('回滚原因（可选）') ?? undefined
                        void run(async () => {
                          try {
                            await rollbackProjectMerge(record.id, {
                              reason: reason ?? null,
                              force: false,
                            })
                          } catch (cause) {
                            const message =
                              cause instanceof Error ? cause.message : String(cause)
                            if (message.includes('冲突')) {
                              const forced = window.confirm(`${message}\n\n是否强制回滚？`)
                              if (!forced) return
                              await rollbackProjectMerge(record.id, {
                                reason: reason ?? null,
                                force: true,
                              })
                            } else {
                              throw cause
                            }
                          }
                        })
                      }}
                    >
                      撤销此次合并
                    </Button>
                  )}
                </div>
              )
            })
          )}
        </section>

        {rollbackRecords.length > 0 && (
          <section className="flex flex-col gap-2">
            <h3 className="text-[12px] font-semibold">回滚记录</h3>
            {rollbackRecords.map((record) => (
              <div
                key={record.id}
                className="rounded-lg border border-border/70 px-3 py-2 text-[11.5px]"
              >
                <span className="font-medium">{record.mode}</span> ·{' '}
                {new Date(record.appliedAt).toLocaleString()} · 删除任务{' '}
                {record.inverseChanges.tasksDeleted.length} · 恢复字段{' '}
                {record.inverseChanges.fieldsRestored.length}
                {record.forced ? ' · 强制' : ''}
                {record.reason.length > 0 ? ` · ${record.reason}` : ''}
              </div>
            ))}
          </section>
        )}

        {!isBranch && revisions.length > 0 && (
          <section className="flex flex-col gap-2">
            <h3 className="text-[12px] font-semibold">历史快照（Restore Snapshot）</h3>
            {revisions.map((revision) => (
              <div
                key={revision.id}
                className="flex flex-wrap items-center gap-2 rounded-lg border border-border/70 px-3 py-2 text-[11.5px]"
              >
                <span className="font-medium">{revision.source}</span>
                <span className="text-muted-foreground">{revision.summary}</span>
                <span className="text-[11px] text-muted-foreground">
                  {revision.id.slice(0, 8)} · {new Date(revision.createdAt).toLocaleString()}
                </span>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="ml-auto h-6 px-2 text-[11px]"
                  disabled={busy}
                  onClick={() => {
                    if (
                      !window.confirm(
                        `恢复到快照 ${revision.id.slice(0, 8)}（${revision.summary}）？将生成新的 revision，历史不会被删除。`,
                      )
                    ) {
                      return
                    }
                    void run(async () => {
                      await restoreProjectSnapshotApi(mainProjectId, revision.id)
                    })
                  }}
                >
                  恢复此快照
                </Button>
              </div>
            ))}
          </section>
        )}
      </div>
    </Modal>
  )
}
