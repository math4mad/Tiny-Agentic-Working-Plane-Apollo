import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { graphql } from 'graphql'
import { makeExecutableSchema } from '@graphql-tools/schema'

const testHome = vi.hoisted(() => {
  const base = process.env.TMPDIR?.replace(/\/$/, '') || '/private/var/folders/f4/z0n_1n4x4pjc_v9hddtvx14r0000gp/T/opencode'
  return `${base}/wp-asana-meetings-test-${process.pid}-${Math.random().toString(36).slice(2)}`
})
vi.mock('node:os', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:os')>()
  return { ...actual, homedir: () => testHome }
})
import { initWorkspaceData, setDefaultWorkspaceRuntime, type WorkspaceRuntime } from '../../server/storage'
import { createProject } from '../../server/workspaceOrg'
import { readTasks } from '../../server/storage'
import { listAuditEvents } from '../../server/audit'
import { extractMeetingSuggestions } from '../../src/domain/meetingCapture'
import { typeDefs } from '../../server/graphql/schema'
import { resolvers } from '../../server/graphql/resolvers'
import type { GraphQLContext } from '../../server/context'

const schema = makeExecutableSchema({ typeDefs, resolvers })
let runtime: WorkspaceRuntime
let workspaceId: string
let projectId: string

function makeUser() {
  return { id: 'u1', username: 'alice', name: 'Alice', createdAt: '2026-01-01T00:00:00.000Z', role: 'member' as const, disabledAt: null, passwordSalt: 'x', passwordHash: 'x' }
}
function context(): GraphQLContext {
  const user = makeUser()
  return { account: user, user, agent: null, actor: { kind: 'human', name: user.name, modelId: null }, workspaceId, req: null, res: null }
}
async function runGql(source: string, variables: Record<string, unknown> = {}) {
  return (await graphql({ schema, source, contextValue: context(), variableValues: variables })) as {
    data?: Record<string, any> | null
    errors?: Array<{ message: string; extensions?: Record<string, unknown> }>
  }
}
beforeEach(async () => {
  rmSync(testHome, { recursive: true, force: true })
  mkdirSync(testHome, { recursive: true })
  const home = join(testHome, '.agentworking-plane')
  mkdirSync(home, { recursive: true })
  workspaceId = `ws-asana-meetings-${Math.random().toString(36).slice(2)}`
  runtime = await initWorkspaceData(join(testHome, 'default-ws'), { workspaceId, name: 'Meetings Test' })
  setDefaultWorkspaceRuntime(runtime)
  writeFileSync(join(home, 'accounts.json'), JSON.stringify({ users: [makeUser()] }))
  writeFileSync(join(home, 'workspaces.json'), JSON.stringify({ workspaces: [{ id: workspaceId, name: 'Meetings Test', rootDir: runtime.rootDir, dataDir: runtime.dataDir, ownerId: 'u1', members: ['u1'], admins: [], isDefault: true, archivedAt: null, createdAt: '2026-01-01T00:00:00.000Z' }] }))
  projectId = (await createProject({ name: 'Meeting Project' })).id
})
afterAll(() => rmSync(testHome, { recursive: true, force: true }))

describe('Asana P1-15 AI Meetings capture', () => {
  it('extracts action items deterministically with priority and assignee hints', () => {
    const suggestions = extractMeetingSuggestions(`
      会议开始，确认本周目标。
      - [ ] @alice 输出上线检查清单
      TODO: 紧急修复登录问题
      下一步：安排用户访谈（可选）
      其他讨论内容没有行动项
    `)
    expect(suggestions.map((item) => item.title)).toEqual(
      expect.arrayContaining(['输出上线检查清单', '紧急修复登录问题', '安排用户访谈（可选）']),
    )
    const high = suggestions.find((item) => item.title.includes('登录'))
    expect(high?.priority).toBe('high')
    const alice = suggestions.find((item) => item.title.includes('上线检查'))
    expect(alice?.assigneeHint).toBe('alice')
    const low = suggestions.find((item) => item.title.includes('用户访谈'))
    expect(low?.priority).toBe('low')
  })

  it('extracts via GraphQL, creates suggested tasks on human confirm, is idempotent and audits', async () => {
    const extracted = await runGql(
      `mutation($input: ExtractMeetingCaptureInput!) { extractMeetingCapture(input: $input) { id projectId title suggestions { id title priority assigneeHint } createdTaskIds acceptedSuggestionIds } }`,
      { input: { projectId, title: '周会', transcript: '- TODO: 准备发布说明\n- 请整理测试报告（高优）\n' } },
    )
    expect(extracted.errors).toBeUndefined()
    const capture = extracted.data?.extractMeetingCapture
    expect(capture.title).toBe('周会')
    expect(capture.suggestions).toHaveLength(2)
    expect(capture.suggestions[1].priority).toBe('high')
    const ids = capture.suggestions.map((item: any) => item.id)
    const accepted = await runGql(
      `mutation($input: AcceptMeetingSuggestionsInput!) { acceptMeetingSuggestions(input: $input) { createdTaskIds capture { id version acceptedSuggestionIds } } }`,
      { input: { captureId: capture.id, suggestionIds: ids } },
    )
    expect(accepted.errors).toBeUndefined()
    expect(accepted.data?.acceptMeetingSuggestions.createdTaskIds).toHaveLength(2)
    const tasks = (await readTasks()).filter((task) => task.projectId === projectId)
    expect(tasks.map((task) => task.title)).toEqual(expect.arrayContaining(['准备发布说明', '整理测试报告（高优）']))
    expect(tasks.every((task) => task.tags.includes('meeting') && task.origin === 'import')).toBe(true)

    const again = await runGql(
      `mutation($input: AcceptMeetingSuggestionsInput!) { acceptMeetingSuggestions(input: $input) { createdTaskIds } }`,
      { input: { captureId: capture.id, suggestionIds: ids } },
    )
    expect(again.data?.acceptMeetingSuggestions.createdTaskIds).toHaveLength(0)
    const listed = await runGql(`query($projectId: ID) { meetingCaptures(projectId: $projectId) { id title } }`, { projectId })
    expect(listed.data?.meetingCaptures).toHaveLength(1)
    const audit = await listAuditEvents({ workspaceId, limit: 20 })
    expect(audit.events.map((e) => e.action)).toEqual(expect.arrayContaining(['meeting.capture_created', 'meeting.tasks_created']))
  })
})
