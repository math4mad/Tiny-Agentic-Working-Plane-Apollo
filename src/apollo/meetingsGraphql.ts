import { gql } from '@apollo/client'
const CAPTURE_FIELDS = gql`fragment MeetingCaptureFields on MeetingCapture { id projectId title transcript createdBy createdAt updatedAt version acceptedSuggestionIds createdTaskIds suggestions { id title notes priority assigneeHint sourceLine } }`
export const MEETING_CAPTURES_QUERY = gql`${CAPTURE_FIELDS} query MeetingCaptures($projectId: ID) { meetingCaptures(projectId: $projectId) { ...MeetingCaptureFields } }`
export const EXTRACT_MEETING_CAPTURE_MUTATION = gql`${CAPTURE_FIELDS} mutation ExtractMeetingCapture($input: ExtractMeetingCaptureInput!) { extractMeetingCapture(input: $input) { ...MeetingCaptureFields } }`
export const ACCEPT_MEETING_SUGGESTIONS_MUTATION = gql`mutation AcceptMeetingSuggestions($input: AcceptMeetingSuggestionsInput!) { acceptMeetingSuggestions(input: $input) { createdTaskIds capture { id title version acceptedSuggestionIds createdTaskIds } } }`
