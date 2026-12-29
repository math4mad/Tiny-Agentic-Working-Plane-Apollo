/**
 * Asana 吸纳 P1-11：Approvals 与 Proofing 批注服务（approvals.json / attachment-annotations.json）。
 */
import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import {
  isApprovalDecision,
  normalizeApprovalDescription,
  normalizeApprovalDueDate,
  normalizeApprovalStored,
  normalizeApprovalTitle,
  normalizeApproverIds,
  normalizeProofingAnnotationDraft,
  normalizeProofingAnnotationStored,
  type Approval,
  type ApprovalDecision,
  type ApprovalDecisionValue,
  type ApprovalDraft,
  type ProofingAnnotation,
  type ProofingAnnotationDraft,
} from '../src/domain/approval'
import { enqueue, getDataDir, readJsonOrNull, writeTextAtomic } from './storage'

const APPROVALS_FILE = 'approvals.json'
const ANNOTATIONS_FILE = 'attachment-annotations.json'

interface ApprovalsIndex { approvals: Approval[] }
interface AnnotationsIndex { annotations: ProofingAnnotation[] }

function approvalsPath(): string { return join(getDataDir(), APPROVALS_FILE) }
function annotationsPath(): string { return join(getDataDir(), ANNOTATIONS_FILE) }

async function readApprovals(): Promise<ApprovalsIndex> {
  const parsed = (await readJsonOrNull(approvalsPath())) as Partial<ApprovalsIndex> | null
  if (!parsed || typeof parsed !== 'object' || !Array.isArray(parsed.approvals)) return { approvals: [] }
  return { approvals: parsed.approvals.map(normalizeApprovalStored).filter((a): a is Approval => a !== null) }
}
async function writeApprovals(index: ApprovalsIndex): Promise<void> {
  await writeTextAtomic(approvalsPath(), `${JSON.stringify(index, null, 2)}\n`)
}
async function readAnnotations(): Promise<AnnotationsIndex> {
  const parsed = (await readJsonOrNull(annotationsPath())) as Partial<AnnotationsIndex> | null
  if (!parsed || typeof parsed !== 'object' || !Array.isArray(parsed.annotations)) return { annotations: [] }
  return { annotations: parsed.annotations.map(normalizeProofingAnnotationStored).filter((a): a is ProofingAnnotation => a !== null) }
}
async function writeAnnotations(index: AnnotationsIndex): Promise<void> {
  await writeTextAtomic(annotationsPath(), `${JSON.stringify(index, null, 2)}\n`)
}

export async function listTaskApprovals(taskId: string): Promise<Approval[]> {
  return (await readApprovals()).approvals
    .filter((item) => item.taskId === taskId)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
}
export async function getApproval(id: string): Promise<Approval | null> {
  return (await readApprovals()).approvals.find((item) => item.id === id.trim()) ?? null
}
export async function requestTaskApproval(
  draft: ApprovalDraft & { taskTitle: string; projectId: string | null },
  actor: { id: string; name: string },
): Promise<Approval> {
  const taskId = draft.taskId.trim()
  if (taskId.length === 0) throw new Error('任务不能为空')
  const title = normalizeApprovalTitle(draft.title, `审批：${draft.taskTitle}`)
  const description = normalizeApprovalDescription(draft.description)
  const approverIds = normalizeApproverIds(draft.approverIds)
  const dueDate = normalizeApprovalDueDate(draft.dueDate)
  return enqueue(async () => {
    const index = await readApprovals()
    const now = new Date().toISOString()
    const approval: Approval = {
      id: randomUUID(),
      taskId,
      projectId: draft.projectId,
      title,
      description,
      status: 'pending',
      requestedBy: actor.id,
      requestedByName: actor.name,
      approverIds,
      dueDate,
      decisions: [],
      createdAt: now,
      updatedAt: now,
      version: 1,
    }
    index.approvals.push(approval)
    await writeApprovals(index)
    return approval
  })
}
export async function decideTaskApproval(
  id: string,
  input: { decision: ApprovalDecisionValue | string; comment?: string | null },
  actor: { id: string; name: string; canManage: boolean },
): Promise<Approval> {
  if (!isApprovalDecision(input.decision)) throw new Error('审批结论不合法（approved / rejected / changes_requested）')
  const decision = input.decision
  const comment = typeof input.comment === 'string' ? input.comment.trim().slice(0, 2000) : ''
  return enqueue(async () => {
    const index = await readApprovals()
    const position = index.approvals.findIndex((item) => item.id === id.trim())
    if (position < 0) throw new Error('审批不存在或已被删除')
    const current = index.approvals[position]
    if (current.status !== 'pending' && decision !== 'changes_requested') {
      throw new Error(`审批已处理（当前状态：${current.status}）`)
    }
    if (
      !actor.canManage &&
      current.approverIds.length > 0 &&
      !current.approverIds.includes(actor.id)
    ) {
      throw new Error('当前用户不在审批人列表中')
    }
    const now = new Date().toISOString()
    const record: ApprovalDecision = {
      id: randomUUID(),
      actorId: actor.id,
      actorName: actor.name,
      decision,
      comment,
      createdAt: now,
    }
    const updated: Approval = {
      ...current,
      status: decision,
      decisions: [...current.decisions, record],
      updatedAt: now,
      version: current.version + 1,
    }
    index.approvals[position] = updated
    await writeApprovals(index)
    return updated
  })
}

export async function listAttachmentAnnotations(attachmentId: string): Promise<ProofingAnnotation[]> {
  return (await readAnnotations()).annotations
    .filter((item) => item.attachmentId === attachmentId)
    .sort((a, b) => a.page - b.page || a.createdAt.localeCompare(b.createdAt))
}
export async function getProofingAnnotation(id: string): Promise<ProofingAnnotation | null> {
  return (await readAnnotations()).annotations.find((item) => item.id === id.trim()) ?? null
}
export async function createProofingAnnotation(
  draft: ProofingAnnotationDraft & { projectId: string | null; authorId: string; authorName: string; commentId: string | null },
): Promise<ProofingAnnotation> {
  const normalized = normalizeProofingAnnotationDraft(draft)
  return enqueue(async () => {
    const index = await readAnnotations()
    const now = new Date().toISOString()
    const annotation: ProofingAnnotation = {
      id: randomUUID(),
      taskId: draft.taskId.trim(),
      projectId: draft.projectId,
      attachmentId: draft.attachmentId.trim(),
      ...normalized,
      authorId: draft.authorId,
      authorName: draft.authorName,
      commentId: draft.commentId,
      createdAt: now,
      updatedAt: now,
      version: 1,
    }
    index.annotations.push(annotation)
    await writeAnnotations(index)
    return annotation
  })
}
export async function updateProofingAnnotation(
  id: string,
  patch: { x?: number; y?: number; width?: number; height?: number; page?: number; comment?: string },
  options: { expectedVersion?: number; actorId: string; canManage: boolean } = { actorId: '', canManage: false },
): Promise<ProofingAnnotation> {
  return enqueue(async () => {
    const index = await readAnnotations()
    const position = index.annotations.findIndex((item) => item.id === id.trim())
    if (position < 0) throw new Error('批注不存在或已被删除')
    const current = index.annotations[position]
    if (!options.canManage && current.authorId !== options.actorId) throw new Error('只能修改自己的批注')
    if (options.expectedVersion !== undefined && options.expectedVersion !== current.version) {
      throw new Error(`批注版本冲突：当前版本为 ${current.version}`)
    }
    const merged = normalizeProofingAnnotationDraft({
      taskId: current.taskId,
      attachmentId: current.attachmentId,
      page: patch.page ?? current.page,
      x: patch.x ?? current.x,
      y: patch.y ?? current.y,
      width: patch.width ?? current.width,
      height: patch.height ?? current.height,
      comment: patch.comment ?? current.comment,
    })
    const updated: ProofingAnnotation = { ...current, ...merged, updatedAt: new Date().toISOString(), version: current.version + 1 }
    index.annotations[position] = updated
    await writeAnnotations(index)
    return updated
  })
}
export async function deleteProofingAnnotation(id: string, actor: { id: string; canManage: boolean }): Promise<boolean> {
  return enqueue(async () => {
    const index = await readAnnotations()
    const current = index.annotations.find((item) => item.id === id.trim())
    if (!current) throw new Error('批注不存在或已被删除')
    if (!actor.canManage && current.authorId !== actor.id) throw new Error('只能删除自己的批注')
    index.annotations = index.annotations.filter((item) => item.id !== current.id)
    await writeAnnotations(index)
    return true
  })
}
