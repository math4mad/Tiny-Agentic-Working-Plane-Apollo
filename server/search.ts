/**
 * 全局搜索（Linear P1-4）：扫描任务 / 提案 / Research / 专家 / Stage / 文档 / 运行，
 * 全程遵守工作区与 private 可见性；纯内存扫描，不需要新索引文件。
 */
import {
  canViewDocument,
  type DocumentAccessContext,
} from '../src/domain/document'
import type { GraphQLContext } from './context'
import { listDocuments } from './documents'
import { listExpertsForRole, readAllExperts, resolveExpertWorkspaceRole } from './experts'
import { listProposals } from './proposals'
import { listResearch } from './research'
import { listStage } from './repo'
import { readTasks } from './storage'
import { canViewTask } from './taskAccess'
import { listAgentRunRecords } from './agent/runs'
import { scopedTaskUri } from '../src/domain/workingPlaneUri'
import { getWorkspaceOrg } from './workspaceOrg'

export const SEARCH_KINDS = [
  'task',
  'proposal',
  'document',
  'research',
  'expert',
  'stage',
  'run',
] as const
export type SearchKind = (typeof SEARCH_KINDS)[number]

export interface SearchResult {
  kind: SearchKind
  id: string
  title: string
  subtitle: string
  uri: string
  score: number
  projectId: string | null
}

function clipText(value: string, limit = 160): string {
  const flat = value.replace(/\s+/g, ' ').trim()
  return flat.length <= limit ? flat : `${flat.slice(0, limit)}…`
}

/** 计算一条结果的匹配分；不命中返回 0。 */
export function scoreSearchMatch(
  query: string,
  fields: { title: string; body?: string | null; extras?: string[] },
): number {
  const q = query.trim().toLowerCase()
  if (q.length === 0) return 0
  const tokens = q.split(/\s+/).filter((token) => token.length > 0)
  const title = fields.title.toLowerCase()
  const haystack = [title, (fields.body ?? '').toLowerCase(), ...(fields.extras ?? []).map((item) => item.toLowerCase())].join('\n')
  if (!tokens.every((token) => haystack.includes(token))) return 0
  let score = 20
  if (title === q) score += 120
  else if (title.startsWith(q)) score += 80
  else if (title.includes(q)) score += 50
  else if (tokens.every((token) => title.includes(token))) score += 30
  if ((fields.body ?? '').toLowerCase().includes(q)) score += 15
  for (const extra of fields.extras ?? []) {
    if (extra.toLowerCase() === q) score += 25
    else if (extra.toLowerCase().includes(q)) score += 8
  }
  return score
}

/** 全工作区搜索；返回按相关度排序的扁平结果。 */
export async function searchWorkspace(
  context: GraphQLContext,
  queryInput: string,
  limitInput?: number | null,
): Promise<SearchResult[]> {
  const query = queryInput.trim().slice(0, 200)
  if (query.length === 0) return []
  const limit = Math.min(100, Math.max(1, Math.trunc(limitInput ?? 30)))

  const [tasks, proposals, research, stages, documents, runs, experts, org] = await Promise.all([
    readTasks(),
    listProposals(),
    listResearch(),
    listStage(),
    listDocuments(),
    listAgentRunRecords(null, 100),
    context.user !== null
      ? resolveExpertWorkspaceRole(context.workspaceId, context.user.id).then((role) =>
          role !== null ? listExpertsForRole(role) : Promise.resolve([]),
        )
      : readAllExperts().then((items) => items.filter((expert) => expert.enabled)),
    getWorkspaceOrg(),
  ])
  const projectById = new Map(org.projects.map((project) => [project.id, project]))

  const results: SearchResult[] = []
  const visibleTaskIds = new Set<string>()
  for (const task of tasks) {
    if (!canViewTask(task, context)) continue
    visibleTaskIds.add(task.id)
    const score = scoreSearchMatch(query, {
      title: task.title,
      body: `${task.notes}\n${task.tags.join(' ')}`,
      extras: [task.id, task.assigneeId ?? '', task.delegate?.name ?? ''],
    })
    if (score > 0) {
      results.push({
        kind: 'task',
        id: task.id,
        title: task.title,
        subtitle: clipText(`${task.status} · ${task.priority}${task.tags.length > 0 ? ` · ${task.tags.join(' ')}` : ''} · ${task.notes}`),
        uri: scopedTaskUri(
          context.workspaceId,
          task.id,
          task.projectId !== null ? projectById.get(task.projectId) ?? null : null,
        ),
        score,
        projectId: task.projectId,
      })
    }
  }

  for (const proposal of proposals) {
    const score = scoreSearchMatch(query, { title: proposal.title, body: proposal.goal })
    if (score > 0) {
      results.push({
        kind: 'proposal',
        id: proposal.id,
        title: proposal.title,
        subtitle: clipText(`${proposal.status} · ${proposal.goal}`),
        uri: `workingplane://workspace/${encodeURIComponent(context.workspaceId)}/proposal/${encodeURIComponent(proposal.id)}`,
        score,
        projectId: proposal.projectId,
      })
    }
  }

  const documentAccess: DocumentAccessContext = {
    userId: context.user?.id ?? null,
    isWorkspaceMember: context.user !== null,
  }
  for (const doc of documents) {
    if (!canViewDocument(doc, documentAccess)) continue
    const score = scoreSearchMatch(query, {
      title: doc.title,
      body: doc.body,
      extras: [...doc.tags],
    })
    if (score > 0) {
      results.push({
        kind: 'document',
        id: doc.id,
        title: doc.title,
        subtitle: clipText(`文档 · ${doc.scope === 'project' ? '项目' : '工作区'} · ${doc.body}`),
        uri: `workingplane://workspace/${encodeURIComponent(context.workspaceId)}/document/${encodeURIComponent(doc.id)}`,
        score,
        projectId: doc.projectId,
      })
    }
  }

  for (const report of research) {
    const score = scoreSearchMatch(query, { title: report.title, body: report.summary })
    if (score > 0) {
      results.push({
        kind: 'research',
        id: report.id,
        title: report.title,
        subtitle: clipText(report.summary),
        uri: `workingplane://workspace/${encodeURIComponent(context.workspaceId)}/research/${encodeURIComponent(report.id)}`,
        score,
        projectId: null,
      })
    }
  }

  for (const stage of stages) {
    const score = scoreSearchMatch(query, { title: stage.title, body: stage.summary, extras: [stage.name] })
    if (score > 0) {
      results.push({
        kind: 'stage',
        id: stage.name,
        title: stage.title,
        subtitle: clipText(stage.summary || stage.name),
        uri: `workingplane://workspace/${encodeURIComponent(context.workspaceId)}/stage/${encodeURIComponent(stage.name)}`,
        score,
        projectId: null,
      })
    }
  }

  for (const expert of experts) {
    const score = scoreSearchMatch(query, {
      title: expert.name,
      body: `${expert.description}\n${expert.job}\n${expert.skills.join(' ')}`,
    })
    if (score > 0) {
      results.push({
        kind: 'expert',
        id: expert.id,
        title: expert.name,
        subtitle: clipText(`${expert.baseRole}${expert.description ? ` · ${expert.description}` : ''}`),
        uri: `workingplane://workspace/${encodeURIComponent(context.workspaceId)}/expert/${encodeURIComponent(expert.id)}`,
        score,
        projectId: expert.defaultProjectId,
      })
    }
  }

  for (const run of runs) {
    const taskId = run.taskId.startsWith('project:') ? null : run.taskId
    if (taskId !== null && !visibleTaskIds.has(taskId)) continue
    const score = scoreSearchMatch(query, {
      title: `${run.role} · ${run.actorName}`,
      body: `${run.model} ${run.status} ${run.errorSummary ?? ''}`,
      extras: [run.runId, run.taskId, run.automationId ?? ''],
    })
    if (score > 0) {
      results.push({
        kind: 'run',
        id: run.runId,
        title: `${run.role} · ${run.actorName} · ${run.lifecycleState}`,
        subtitle: clipText(`${run.model} · ${run.startedAt}${run.errorSummary ? ` · ${run.errorSummary}` : ''}`),
        uri: `workingplane://workspace/${encodeURIComponent(context.workspaceId)}/run/${encodeURIComponent(run.runId)}`,
        score,
        projectId: run.projectId,
      })
    }
  }

  return results
    .sort((a, b) => b.score - a.score || a.kind.localeCompare(b.kind) || a.title.localeCompare(b.title))
    .slice(0, limit)
}
