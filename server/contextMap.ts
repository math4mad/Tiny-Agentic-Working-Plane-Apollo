/**
 * 上下文地图：把「任务笔记 / 备忘录 / 评论 / 研究报告」压成一份可渐进披露的索引。
 *
 * 输出写入 `<workspace>/.agentworkingplane/context-map.json`；正文仍留在各自文件里。
 */
import { join } from 'node:path'
import { summarizeMarkdown } from '../src/domain/activity'
import { researchUri } from '../src/domain/research'
import type { ContextEntry, ContextMap } from '../src/shared/workspaceApi'
import { activitySnapshot } from './activity'
import { listAttachments } from './attachments'
import { listResearch } from './research'
import { getDataDir, readTasks, workspaceInfo, writeTextAtomic } from './storage'

function taskUri(workspaceId: string, taskId: string): string {
  return `workingplane://workspace/${encodeURIComponent(workspaceId)}/task/${encodeURIComponent(taskId)}`
}

function activityUri(
  workspaceId: string,
  taskId: string,
  kind: 'memo' | 'review',
  id: string,
): string {
  return `${taskUri(workspaceId, taskId)}/${kind}/${encodeURIComponent(id)}`
}

/** 重建上下文地图并落盘。 */
export async function rebuildContextMap(): Promise<ContextMap> {
  const [{ workspaceId }, tasks, activity, reports, researchAttachments] = await Promise.all([
    workspaceInfo(),
    readTasks(),
    activitySnapshot(),
    listResearch(),
    listAttachments(null, 'research'),
  ])

  const entries: ContextEntry[] = []

  for (const task of tasks) {
    if (task.notes.trim().length === 0) continue
    entries.push({
      id: `task:${task.id}`,
      kind: 'task-note',
      taskId: task.id,
      title: task.title,
      summary: summarizeMarkdown(task.notes, 100),
      uri: taskUri(workspaceId, task.id),
      path: 'tasks.json',
      updatedAt: task.createdAt,
    })
  }

  for (const memo of activity.memos) {
    entries.push({
      id: `memo:${memo.id}`,
      kind: 'memo',
      taskId: memo.taskId,
      title: memo.title,
      summary: memo.summary,
      uri: activityUri(workspaceId, memo.taskId, 'memo', memo.id),
      path: memo.file,
      updatedAt: memo.updatedAt,
    })
  }

  for (const review of activity.reviews) {
    entries.push({
      id: `review:${review.id}`,
      kind: 'review',
      taskId: review.taskId,
      title: `${review.actor.name} 的 ${review.rating} 分评论`,
      summary: review.summary,
      uri: activityUri(workspaceId, review.taskId, 'review', review.id),
      path: review.file,
      updatedAt: review.createdAt,
    })
  }

  const researchTitles = new Set(
    researchAttachments.map((attachment) => (attachment.title || attachment.filename).trim().toLowerCase()),
  )
  for (const report of reports) {
    // 历史 Research/*.md 与 Research 附件标题相同时优先展示附件，避免上下文地图重复。
    if (researchTitles.has(report.title.trim().toLowerCase())) continue
    entries.push({
      id: `research:${report.id}`,
      kind: 'research',
      taskId: null,
      title: report.title,
      summary: report.summary,
      uri: researchUri(workspaceId, report.id),
      path: report.file,
      updatedAt: report.createdAt,
    })
  }

  // 以附件形式保存的 Research 研究报告（kind = research）同样进入上下文地图。
  for (const attachment of researchAttachments) {
    entries.push({
      id: `research:${attachment.id}`,
      kind: 'research',
      taskId: null,
      title: attachment.title || attachment.filename,
      summary: attachment.summary,
      uri: researchUri(workspaceId, attachment.id),
      path: `Attachments/${attachment.id}.bin`,
      updatedAt: attachment.createdAt,
    })
  }

  entries.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))

  const context: ContextMap = {
    version: 1,
    generatedAt: new Date().toISOString(),
    entries,
  }
  await writeTextAtomic(join(getDataDir(), 'context-map.json'), `${JSON.stringify(context, null, 2)}\n`)
  return context
}
