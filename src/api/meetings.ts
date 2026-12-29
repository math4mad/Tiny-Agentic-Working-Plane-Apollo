/** AI Meetings 捕获客户端 API（Asana P1-15）。 */
import { apolloClient } from '@/apollo/client'
import { ACCEPT_MEETING_SUGGESTIONS_MUTATION, EXTRACT_MEETING_CAPTURE_MUTATION, MEETING_CAPTURES_QUERY } from '@/apollo/meetingsGraphql'

export interface MeetingSuggestion { id: string; title: string; notes: string; priority: string; assigneeHint: string | null; sourceLine: string }
export interface MeetingCapture { id: string; projectId: string; title: string; transcript: string; suggestions: MeetingSuggestion[]; acceptedSuggestionIds: string[]; createdTaskIds: string[]; createdBy: string; createdAt: string; updatedAt: string; version: number }

export async function fetchMeetingCaptures(projectId?: string | null): Promise<MeetingCapture[]> {
  const result = await apolloClient.query<{ meetingCaptures: MeetingCapture[] }, { projectId?: string | null }>({ query: MEETING_CAPTURES_QUERY, variables: { projectId: projectId ?? null }, fetchPolicy: 'network-only' })
  return result.data?.meetingCaptures ?? []
}
export async function extractMeetingCaptureApi(input: { projectId: string; title?: string | null; transcript: string }): Promise<MeetingCapture> {
  const result = await apolloClient.mutate<{ extractMeetingCapture: MeetingCapture }, { input: typeof input }>({ mutation: EXTRACT_MEETING_CAPTURE_MUTATION, variables: { input } })
  if (!result.data?.extractMeetingCapture) throw new Error('提取会议建议失败')
  return result.data.extractMeetingCapture
}
export async function acceptMeetingSuggestionsApi(captureId: string, suggestionIds: string[]): Promise<{ createdTaskIds: string[] }> {
  const result = await apolloClient.mutate<{ acceptMeetingSuggestions: { createdTaskIds: string[] } }, { input: { captureId: string; suggestionIds: string[] } }>({ mutation: ACCEPT_MEETING_SUGGESTIONS_MUTATION, variables: { input: { captureId, suggestionIds } } })
  return result.data?.acceptMeetingSuggestions ?? { createdTaskIds: [] }
}
