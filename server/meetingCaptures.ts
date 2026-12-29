/**
 * Asana 吸纳 P1-15：会议捕获服务（meeting-captures.json）与确认创建任务。
 */
import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import {
  extractMeetingSuggestions,
  normalizeMeetingCaptureStored,
  normalizeMeetingTitle,
  normalizeMeetingTranscript,
  type MeetingCapture,
  type MeetingSuggestion,
} from '../src/domain/meetingCapture'
import { createTask } from './tasks'
import { enqueue, getDataDir, readJsonOrNull, writeTextAtomic } from './storage'
import { getWorkspaceOrg } from './workspaceOrg'

const CAPTURES_FILE = 'meeting-captures.json'
interface CapturesIndex { captures: MeetingCapture[] }
function filePath(): string { return join(getDataDir(), CAPTURES_FILE) }
async function readIndex(): Promise<CapturesIndex> {
  const parsed = (await readJsonOrNull(filePath())) as Partial<CapturesIndex> | null
  if (!parsed || typeof parsed !== 'object' || !Array.isArray(parsed.captures)) return { captures: [] }
  return { captures: parsed.captures.map(normalizeMeetingCaptureStored).filter((c): c is MeetingCapture => c !== null) }
}
async function writeIndex(index: CapturesIndex): Promise<void> {
  await writeTextAtomic(filePath(), `${JSON.stringify(index, null, 2)}\n`)
}
async function requireProject(projectId: string): Promise<void> {
  const org = await getWorkspaceOrg()
  if (!org.projects.some((project) => project.id === projectId)) throw new Error('项目不存在或无权访问')
}

export async function listMeetingCaptures(projectId?: string | null): Promise<MeetingCapture[]> {
  const captures = (await readIndex()).captures
  return captures
    .filter((item) => (projectId === undefined || projectId === null || projectId.length === 0 ? true : item.projectId === projectId))
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
}
export async function getMeetingCapture(id: string): Promise<MeetingCapture | null> {
  return (await readIndex()).captures.find((item) => item.id === id.trim()) ?? null
}
export async function createMeetingCapture(
  input: { projectId: string; title?: string | null; transcript: string },
  createdBy: string,
): Promise<MeetingCapture> {
  const projectId = input.projectId.trim()
  if (projectId.length === 0) throw new Error('项目不能为空')
  await requireProject(projectId)
  const transcript = normalizeMeetingTranscript(input.transcript)
  const title = normalizeMeetingTitle(input.title, new Date().toISOString().slice(0, 10))
  const suggestions = extractMeetingSuggestions(transcript)
  return enqueue(async () => {
    const index = await readIndex()
    const now = new Date().toISOString()
    const capture: MeetingCapture = {
      id: randomUUID(),
      projectId,
      title,
      transcript,
      suggestions,
      acceptedSuggestionIds: [],
      createdTaskIds: [],
      createdBy,
      createdAt: now,
      updatedAt: now,
      version: 1,
    }
    index.captures.push(capture)
    await writeIndex(index)
    return capture
  })
}
export async function acceptMeetingSuggestions(
  captureId: string,
  suggestionIds: string[] | null | undefined,
  actorId: string | null,
): Promise<{ capture: MeetingCapture; createdTaskIds: string[] }> {
  const capture = await getMeetingCapture(captureId)
  if (!capture) throw new Error('会议捕获不存在或已被删除')
  const selected = new Set(
    Array.isArray(suggestionIds) && suggestionIds.length > 0
      ? suggestionIds
      : capture.suggestions.map((item) => item.id),
  )
  const suggestions = capture.suggestions.filter((item) => selected.has(item.id) && !capture.acceptedSuggestionIds.includes(item.id))
  const createdTaskIds: string[] = []
  for (const suggestion of suggestions) {
    const task = await createTask(
      {
        title: suggestion.title,
        notes: suggestion.notes,
        projectId: capture.projectId,
        priority: suggestion.priority,
        bucket: 'inbox',
        tags: ['meeting'],
        origin: 'import',
      },
      actorId,
      { actorKind: 'human' },
    )
    createdTaskIds.push(task.id)
  }
  const updated = await enqueue(async () => {
    const index = await readIndex()
    const position = index.captures.findIndex((item) => item.id === capture.id)
    if (position < 0) throw new Error('会议捕获不存在或已被删除')
    const current = index.captures[position]
    const next: MeetingCapture = {
      ...current,
      acceptedSuggestionIds: [...current.acceptedSuggestionIds, ...suggestions.map((item) => item.id)],
      createdTaskIds: [...current.createdTaskIds, ...createdTaskIds],
      updatedAt: new Date().toISOString(),
      version: current.version + 1,
    }
    index.captures[position] = next
    await writeIndex(index)
    return next
  })
  return { capture: updated, createdTaskIds }
}
export type { MeetingSuggestion }
