/**
 * 上下文链接 / 引用 / 反链体系测试：
 * - 全域稳定 URI 解析/规范化/跨工作区/Web 深链映射；
 * - 正文提取（忽略代码块/行内代码/外链/跨工作区）与链接类型；
 * - 工作区链接索引重建（Task notes / Memo / Review / Submission / Proposal goal /
 *   Project overview / Research / Stage / Attachment / Expert / Memory + 字段派生）；
 * - ContextMap 带 links 与每条目 related；
 * - Agent 上下文一跳相关对象注入、private 过滤与预算截断；
 * - 删除源对象清理、删除目标保留悬空边、索引损坏/缺失归一化与重建幂等。
 */
import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { Readable } from 'node:stream'
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest'

const testHome = vi.hoisted(() => {
  const base =
    process.env.TMPDIR?.replace(/\/$/, '') ||
    '/private/var/folders/f4/z0n_1n4x4pjc_v9hddtvx14r0000gp/T/opencode'
  return `${base}/wp-links-test-${process.pid}-${Math.random().toString(36).slice(2)}`
})

vi.mock('node:os', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:os')>()
  return { ...actual, homedir: () => testHome }
})

import { auditActorFromUser } from '../../server/audit'
import { createSubmission, createMemo, createReview, deleteActivity } from '../../server/activity'
import { saveAttachment } from '../../server/attachments'
import { buildAgentContext, buildProjectChatContext } from '../../server/agent/context'
import { rebuildContextMap } from '../../server/contextMap'
import { createExpert } from '../../server/experts'
import { createMemory } from '../../server/agentMemory'
import {
  listBacklinks,
  listOutgoingLinks,
  readLinkIndex,
  rebuildLinksIndex,
} from '../../server/contextLinks'
import { createProposal } from '../../server/proposals'
import { createResearch } from '../../server/research'
import {
  initWorkspaceData,
  setDefaultWorkspaceRuntime,
  type WorkspaceRuntime,
} from '../../server/storage'
import { createTask, deleteTask, getTask } from '../../server/tasks'
import { createProject } from '../../server/workspaceOrg'
import {
  createEntityLink,
  dedupeAndSortLinks,
  extractWorkingPlaneUris,
  maskMarkdownCode,
  type EntityLink,
} from '../../src/domain/link'
import {
  activityEntityUri,
  agentRunEntityUri,
  areaUri,
  attachmentEntityUri,
  expertEntityUri,
  memoryEntityUri,
  normalizeWorkingPlaneUri,
  parseWorkingPlaneUri,
  projectUri,
  proposalEntityUri,
  researchEntityUri,
  stageEntityUri,
  taskEntityUri,
  toWebPath,
  workspaceUri,
} from '../../src/domain/workingPlaneUri'
import type { TaskDraft } from '../../src/domain/task'

let runtime: WorkspaceRuntime
let workspaceId: string

beforeEach(async () => {
  rmSync(testHome, { recursive: true, force: true })
  mkdirSync(testHome, { recursive: true })
  runtime = await initWorkspaceData(join(testHome, 'ws'), {
    workspaceId: 'ws-links-test',
    name: 'Links Test',
  })
  setDefaultWorkspaceRuntime(runtime)
  workspaceId = runtime.workspaceId
})

afterAll(() => {
  rmSync(testHome, { recursive: true, force: true })
})

async function makeTask(draft: Partial<TaskDraft> & { title: string }) {
  return createTask(
    {
      title: draft.title,
      notes: draft.notes ?? '',
      bucket: draft.bucket ?? 'inbox',
      priority: draft.priority ?? 'medium',
      projectId: draft.projectId ?? null,
      proposalId: draft.proposalId ?? null,
      blockedBy: draft.blockedBy ?? [],
      team: draft.team ?? [],
      visibility: draft.visibility ?? 'workspace',
    },
    'user-owner',
  )
}

function findLink(links: EntityLink[], patch: Partial<EntityLink>): EntityLink | undefined {
  return links.find((link) =>
    Object.entries(patch).every(([key, value]) => link[key as keyof EntityLink] === value),
  )
}

describe('workingPlaneUri', () => {
  it('round-trips all entity kinds and stays compatible with existing URI formats', () => {
    const uris = [
      workspaceUri(workspaceId),
      areaUri(workspaceId, 'area-1'),
      projectUri(workspaceId, 'proj-1'),
      proposalEntityUri(workspaceId, 'prop-1'),
      taskEntityUri(workspaceId, 'task-1'),
      activityEntityUri(workspaceId, 'task-1', 'memo', 'memo-1'),
      activityEntityUri(workspaceId, 'task-1', 'submission', 'sub-1'),
      activityEntityUri(workspaceId, 'task-1', 'review', 'rev-1'),
      researchEntityUri(workspaceId, 'res-1'),
      stageEntityUri(workspaceId, 'Stage/a b.md'),
      attachmentEntityUri(workspaceId, 'att-1'),
      expertEntityUri(workspaceId, 'exp-1'),
      agentRunEntityUri(workspaceId, 'run-1'),
      memoryEntityUri(workspaceId, 'mem-1'),
    ]
    for (const uri of uris) {
      const parsed = parseWorkingPlaneUri(uri)
      expect(parsed).not.toBeNull()
      expect(parsed?.workspaceId).toBe(workspaceId)
      expect(normalizeWorkingPlaneUri(`  ${uri}  `)).toBe(uri)
    }
    // 现有格式完全一致
    expect(taskEntityUri(workspaceId, 'task-1')).toBe(
      `workingplane://workspace/${workspaceId}/task/task-1`,
    )
    expect(proposalEntityUri(workspaceId, 'prop-1')).toBe(
      `workingplane://workspace/${workspaceId}/proposal/prop-1`,
    )
    expect(activityEntityUri(workspaceId, 'task-1', 'memo', 'memo-1')).toBe(
      `workingplane://workspace/${workspaceId}/task/task-1/memo/memo-1`,
    )
    const parsedStage = parseWorkingPlaneUri(stageEntityUri(workspaceId, 'Stage/a b.md'))
    expect(parsedStage).toMatchObject({ kind: 'stage', id: 'Stage/a b.md' })
    const parsedActivity = parseWorkingPlaneUri(activityEntityUri(workspaceId, 'task-1', 'review', 'rev-1'))
    expect(parsedActivity).toMatchObject({
      kind: 'activity',
      taskId: 'task-1',
      activityKind: 'review',
      id: 'rev-1',
    })
  })

  it('rejects invalid URI shapes, cross-workspace contexts and maps web deep paths', () => {
    expect(parseWorkingPlaneUri('https://example.com/task/1')).toBeNull()
    expect(parseWorkingPlaneUri('workingplane://workspace/ws')).not.toBeNull()
    // 残缺 URI（例如任务 notes 中提到前缀 `workingplane://workspace/`）不能抛错，应返回 null。
    expect(parseWorkingPlaneUri('workingplane://workspace')).toBeNull()
    expect(parseWorkingPlaneUri('workingplane://workspace/')).toBeNull()
    expect(parseWorkingPlaneUri('workingplane://workspace/ws/unknown/1')).toBeNull()
    expect(parseWorkingPlaneUri('workingplane://workspace/ws/task/1?x=1')).toBeNull()
    expect(parseWorkingPlaneUri('workingplane://workspace/ws/task/1#frag')).toBeNull()
    expect(parseWorkingPlaneUri('workingplane://workspace/ws/task/%E0%A4%A')).toBeNull()
    expect(parseWorkingPlaneUri(`workingplane://workspace/${'x'.repeat(700)}/task/1`)).toBeNull()
    expect(
      parseWorkingPlaneUri(`workingplane://workspace/${workspaceId}/task/1/unknown/2`),
    ).toBeNull()

    expect(toWebPath(taskEntityUri(workspaceId, 'task-1'), { projectId: 'proj-1' })).toBe(
      '/projects/proj-1?task=task-1&tab=board',
    )
    expect(toWebPath(proposalEntityUri(workspaceId, 'prop-1'), { projectId: 'proj-1' })).toBe(
      '/projects/proj-1?tab=proposals&proposal=prop-1',
    )
    expect(toWebPath(researchEntityUri(workspaceId, 'res-1'), { projectId: 'proj-1' })).toBe(
      '/projects/proj-1?tab=research&research=res-1',
    )
    expect(
      toWebPath(activityEntityUri(workspaceId, 'task-1', 'memo', 'memo-1'), { projectId: 'proj-1' }),
    ).toBe('/projects/proj-1?task=task-1&tab=board&activity=memo-1')
    expect(toWebPath(taskEntityUri(workspaceId, 'task-1'), {})).toBeNull()
    expect(toWebPath(workspaceUri(workspaceId))).toBe('/')
    expect(toWebPath(projectUri(workspaceId, 'proj-1'))).toBe('/projects/proj-1')
    expect(toWebPath(expertEntityUri(workspaceId, 'exp-1'), { projectId: 'proj-1' })).toBeNull()
  })
})

describe('link extraction', () => {
  it('extracts URIs from markdown, ignores code blocks/inline code and dedupes', () => {
    const targetA = taskEntityUri(workspaceId, 'task-a')
    const targetB = proposalEntityUri(workspaceId, 'prop-b')
    const text = [
      `见 ${targetA}。`,
      `再次引用 ${targetA}，以及 [提案](${targetB})，和 https://example.com/x。`,
      '`' + taskEntityUri(workspaceId, 'inline-code') + '`',
      '```',
      taskEntityUri(workspaceId, 'fenced-code'),
      '```',
      `外链 workingplane://task/foo 不合法。`,
    ].join('\n')
    const masked = maskMarkdownCode(text)
    expect(masked).not.toContain('inline-code')
    expect(masked).not.toContain('fenced-code')
    const extracted = extractWorkingPlaneUris(text)
    expect(extracted.map((item) => item.uri)).toEqual([targetA, targetB])
    expect(extracted[0]?.excerpt).toContain(targetA)
  })

  it('creates links, rejects self/cross-workspace and dedupes/sorts', () => {
    const taskA = taskEntityUri(workspaceId, 'task-a')
    const taskB = taskEntityUri(workspaceId, 'task-b')
    const cross = taskEntityUri('other-ws', 'task-x')
    expect(createEntityLink({ fromUri: taskA, toUri: taskA, linkType: 'mentions' })).toBeNull()
    expect(createEntityLink({ fromUri: taskA, toUri: cross, linkType: 'mentions' })).toBeNull()
    const link = createEntityLink({
      fromUri: taskA,
      toUri: taskB,
      linkType: 'mentions',
      origin: 'content',
      excerpt: '见任务 B',
    })
    expect(link).toMatchObject({
      fromUri: taskA,
      fromType: 'task',
      fromId: 'task-a',
      toUri: taskB,
      toType: 'task',
      toId: 'task-b',
      linkType: 'mentions',
      origin: 'content',
    })
    const deduped = dedupeAndSortLinks([link!, { ...link!, excerpt: 'dup' }])
    expect(deduped).toHaveLength(1)
  })
})

describe('link index rebuild and context map / agent context', () => {
  it('derives content and field links from all workspace objects, ignores code/cross-workspace', async () => {
    const project = await createProject({ name: '链接项目', description: 'project desc' })
    const dep = await makeTask({ title: '前置依赖任务' })
    const target = await makeTask({
      title: '链接目标',
      projectId: project.id,
    })
    const research = await createResearch({
      title: '链接研究',
      body: `引用 ${taskEntityUri(workspaceId, target.id)}`,
    })
    const proposal = await createProposal({
      projectId: project.id,
      title: '链接提案',
      goal: `参考 ${researchEntityUri(workspaceId, research.id)}`,
      status: 'active',
    })
    const stageBody = `Stage 引用 ${taskEntityUri(workspaceId, target.id)}`
    mkdirSync(join(runtime.dataDir, 'Stage'), { recursive: true })
    writeFileSync(join(runtime.dataDir, 'Stage', 'demo.md'), `# Demo\n\n${stageBody}\n`)

    // task source notes: multiple URIs + inline/fenced code + cross-workspace ignored
    const sourceNotes = [
      `关联目标 ${taskEntityUri(workspaceId, target.id)}。`,
      `提案 ${proposalEntityUri(workspaceId, proposal.id)}。`,
      `研究 ${researchEntityUri(workspaceId, research.id)}。`,
      `Stage ${stageEntityUri(workspaceId, 'demo.md')}。`,
      `跨工作区 ${taskEntityUri('other-workspace', 'task-1')} 应忽略。`,
      '`' + taskEntityUri(workspaceId, dep.id) + '`',
      '```',
      taskEntityUri(workspaceId, dep.id),
      '```',
    ].join('\n')
    const source = await makeTask({
      title: '链接源任务',
      notes: sourceNotes,
      projectId: project.id,
      proposalId: proposal.id,
      blockedBy: [dep.id],
    })
    const memo = await createMemo({
      taskId: source.id,
      title: '链接备忘录',
      body: `提到提案 ${proposalEntityUri(workspaceId, proposal.id)}`,
      actor: { kind: 'human', name: 'Alice', modelId: null },
    })
    const review = await createReview({
      taskId: source.id,
      body: `研究 ${researchEntityUri(workspaceId, research.id)}`,
      kind: 'detail',
      rating: 5,
      actor: { kind: 'human', name: 'Alice', modelId: null },
    })
    const submission = await createSubmission({
      taskId: source.id,
      actor: { kind: 'human', name: 'Alice', modelId: null },
      hash: 'sha256:abc',
      machine: 'test',
      note: `依赖 ${taskEntityUri(workspaceId, dep.id)}`,
    })
    const attachment = await saveAttachment(
      project.id,
      {
        filename: 'stage-note.md',
        mimetype: 'text/markdown',
        createReadStream: () => Readable.from([`附件引用 ${taskEntityUri(workspaceId, target.id)}`]),
      },
      'Alice',
      'stage',
    )
    const expertB = await createExpert(
      { name: '专家 B', job: '被引用专家', baseRole: 'plan' },
      { userId: 'u1', role: 'owner', auditActor: auditActorFromUser({ id: 'u1', username: 'alice', name: 'Alice' } as never) },
      workspaceId,
    )
    const expertA = await createExpert(
      {
        name: '专家 A',
        job: `参考任务 ${taskEntityUri(workspaceId, target.id)}`,
        baseRole: 'coding',
        canCallExpertIds: [expertB.id],
      },
      { userId: 'u1', role: 'owner', auditActor: auditActorFromUser({ id: 'u1', username: 'alice', name: 'Alice' } as never) },
      workspaceId,
    )
    const memory = await createMemory(
      {
        scope: 'workspace',
        kind: 'background',
        content: `记忆引用 ${taskEntityUri(workspaceId, target.id)}`,
        provenance: { sourceTaskId: source.id },
      },
      {
        kind: 'human',
        userId: 'u1',
        role: 'owner',
        auditActor: auditActorFromUser({ id: 'u1', username: 'alice', name: 'Alice' } as never),
      },
    )

    const before = await readLinkIndex()
    expect(before.links).toEqual([])
    const index = await rebuildLinksIndex()
    const sourceUri = taskEntityUri(workspaceId, source.id)

    // 内容提及（去重后不含代码块 / 跨工作区）
    expect(findLink(index.links, { fromUri: sourceUri, toUri: taskEntityUri(workspaceId, target.id), linkType: 'mentions' })).toBeDefined()
    expect(findLink(index.links, { fromUri: sourceUri, toUri: proposalEntityUri(workspaceId, proposal.id), linkType: 'mentions' })).toBeDefined()
    expect(findLink(index.links, { fromUri: sourceUri, toUri: taskEntityUri(workspaceId, dep.id), linkType: 'mentions' })).toBeUndefined()
    // 字段派生
    expect(findLink(index.links, { fromUri: sourceUri, toUri: projectUri(workspaceId, project.id), linkType: 'attached_to' })).toBeDefined()
    expect(findLink(index.links, { fromUri: sourceUri, toUri: proposalEntityUri(workspaceId, proposal.id), linkType: 'attached_to' })).toBeDefined()
    expect(findLink(index.links, { fromUri: sourceUri, toUri: taskEntityUri(workspaceId, dep.id), linkType: 'blocks' })).toBeDefined()
    // Memo / Review / Submission
    expect(findLink(index.links, { fromUri: activityEntityUri(workspaceId, source.id, 'memo', memo.id), toUri: taskEntityUri(workspaceId, source.id), linkType: 'attached_to' })).toBeDefined()
    expect(findLink(index.links, { fromUri: activityEntityUri(workspaceId, source.id, 'memo', memo.id), toUri: proposalEntityUri(workspaceId, proposal.id), linkType: 'mentions', origin: 'content' })).toBeDefined()
    expect(findLink(index.links, { fromUri: activityEntityUri(workspaceId, source.id, 'review', review.id), toUri: researchEntityUri(workspaceId, research.id), linkType: 'mentions' })).toBeDefined()
    expect(findLink(index.links, { fromUri: activityEntityUri(workspaceId, source.id, 'submission', submission.id), toUri: taskEntityUri(workspaceId, dep.id), linkType: 'mentions' })).toBeDefined()
    // Proposal / Project / Research / Stage / Attachment
    expect(findLink(index.links, { fromUri: proposalEntityUri(workspaceId, proposal.id), toUri: projectUri(workspaceId, project.id), linkType: 'attached_to' })).toBeDefined()
    expect(findLink(index.links, { fromUri: proposalEntityUri(workspaceId, proposal.id), toUri: researchEntityUri(workspaceId, research.id), linkType: 'mentions' })).toBeDefined()
    expect(findLink(index.links, { fromUri: projectUri(workspaceId, project.id), toUri: attachmentEntityUri(workspaceId, attachment.id), linkType: 'attached_to' })).toBeUndefined()
    expect(findLink(index.links, { fromUri: attachmentEntityUri(workspaceId, attachment.id), toUri: projectUri(workspaceId, project.id), linkType: 'attached_to' })).toBeDefined()
    expect(findLink(index.links, { fromUri: attachmentEntityUri(workspaceId, attachment.id), toUri: taskEntityUri(workspaceId, target.id), linkType: 'mentions' })).toBeDefined()
    expect(findLink(index.links, { fromUri: researchEntityUri(workspaceId, research.id), toUri: taskEntityUri(workspaceId, target.id), linkType: 'mentions' })).toBeDefined()
    expect(findLink(index.links, { fromUri: stageEntityUri(workspaceId, 'demo.md'), toUri: taskEntityUri(workspaceId, target.id), linkType: 'mentions' })).toBeDefined()
    // Expert / Memory
    expect(findLink(index.links, { fromUri: expertEntityUri(workspaceId, expertA.id), toUri: expertEntityUri(workspaceId, expertB.id), linkType: 'relates', origin: 'field' })).toBeDefined()
    expect(findLink(index.links, { fromUri: expertEntityUri(workspaceId, expertA.id), toUri: taskEntityUri(workspaceId, target.id), linkType: 'mentions' })).toBeDefined()
    expect(findLink(index.links, { fromUri: memoryEntityUri(workspaceId, memory.id), toUri: taskEntityUri(workspaceId, target.id), linkType: 'mentions' })).toBeDefined()
    expect(findLink(index.links, { fromUri: memoryEntityUri(workspaceId, memory.id), toUri: taskEntityUri(workspaceId, source.id), linkType: 'source', origin: 'field' })).toBeDefined()
    // 反链查询
    const backlinks = await listBacklinks(taskEntityUri(workspaceId, target.id))
    expect(backlinks.some((link) => link.fromUri === sourceUri && link.linkType === 'mentions')).toBe(true)
    expect((await listOutgoingLinks(sourceUri)).length).toBeGreaterThan(0)
    // 二次重建幂等（忽略 generatedAt）
    const second = await rebuildLinksIndex()
    expect(second.links).toEqual(index.links)
  })

  it('upgrades ContextMap with links/related and injects one-hop context with private filtering and budget', async () => {
    const project = await createProject({ name: '关系项目', description: '跨任务关联' })
    const target = await makeTask({ title: '公开目标任务', projectId: project.id })
    const privateTask = await makeTask({
      title: '私有目标任务',
      projectId: project.id,
      visibility: 'private',
    })
    const source = await makeTask({
      title: '引用了两个目标的源任务',
      notes: `公开 ${taskEntityUri(workspaceId, target.id)}；私有 ${taskEntityUri(workspaceId, privateTask.id)}`,
      projectId: project.id,
    })

    const contextMap = await rebuildContextMap()
    expect(contextMap.links?.length ?? 0).toBeGreaterThan(0)
    const sourceEntry = contextMap.entries.find(
      (entry) => entry.uri === taskEntityUri(workspaceId, source.id),
    )
    expect(sourceEntry?.related?.some((item) => item.uri === taskEntityUri(workspaceId, target.id))).toBe(true)

    const sourceContext = await buildAgentContext(source, { taskDirective: 'do' })
    expect(sourceContext.prompt).toContain('## 相关对象（一跳链接）')
    expect(sourceContext.prompt).toContain('公开目标任务')
    expect(sourceContext.prompt).not.toContain('私有目标任务')
    expect(sourceContext.stats.relatedCount).toBeGreaterThanOrEqual(2)
    expect(sourceContext.stats.relatedIncluded).toBeGreaterThanOrEqual(1)

    const projectContext = await buildProjectChatContext(project, { taskDirective: 'do' })
    expect(projectContext.prompt).toContain('## 相关对象（一跳链接）')
    expect(projectContext.prompt).toContain('引用了两个目标的源任务')
    expect(projectContext.prompt).not.toContain('私有目标任务')

    // 预算 / 条数截断：创建 25 个关联目标
    const manyUris: string[] = []
    for (let index = 0; index < 25; index += 1) {
      const linked = await makeTask({ title: `批量关联目标 ${index}` })
      manyUris.push(taskEntityUri(workspaceId, linked.id))
    }
    const manySource = await makeTask({
      title: '批量引用任务',
      notes: manyUris.join('\n'),
    })
    await rebuildLinksIndex()
    const manyContext = await buildAgentContext(manySource, { taskDirective: 'do' })
    expect(manyContext.prompt).toContain('## 相关对象（一跳链接）')
    expect(manyContext.prompt).toContain('相关对象已截断')
    expect(manyContext.stats.relatedCount).toBe(25)
    expect(manyContext.stats.relatedIncluded).toBeLessThanOrEqual(20)
    expect(manyContext.stats.relatedIncluded).toBeGreaterThan(0)
    expect(manyContext.stats.truncated).toBe(true)
  })

  it('cleans source edges on deletion, keeps dangling target edges, and tolerates corrupt index', async () => {
    const target = await makeTask({ title: '将被删除的目标' })
    const source = await makeTask({
      title: '引用者',
      notes: `引用 ${taskEntityUri(workspaceId, target.id)}`,
    })
    const memo = await createMemo({
      taskId: source.id,
      title: '会被删除的备忘录',
      body: `引用 ${taskEntityUri(workspaceId, target.id)}`,
      actor: { kind: 'human', name: 'Alice', modelId: null },
    })
    await rebuildLinksIndex()
    const memoUri = activityEntityUri(workspaceId, source.id, 'memo', memo.id)
    expect((await listOutgoingLinks(memoUri)).length).toBeGreaterThan(0)

    // 删除源活动 -> 出边清理
    await deleteActivity('memo', memo.id)
    await rebuildLinksIndex()
    expect(await listOutgoingLinks(memoUri)).toEqual([])

    // 删除目标 -> 源到目标的边保留为悬空（查询层计算 dangling）
    await deleteTask(target.id)
    expect(await getTask(target.id)).toBeNull()
    await rebuildLinksIndex()
    const danglingLinks = await listOutgoingLinks(taskEntityUri(workspaceId, source.id))
    expect(
      danglingLinks.some(
        (link) =>
          link.toUri === taskEntityUri(workspaceId, target.id) && link.linkType === 'mentions',
      ),
    ).toBe(true)

    // 删除源任务 -> 清除其出边
    await deleteTask(source.id)
    await rebuildLinksIndex()
    expect(await listOutgoingLinks(taskEntityUri(workspaceId, source.id))).toEqual([])

    // 损坏索引归一化
    writeFileSync(join(runtime.dataDir, 'context-links.json'), '{"version":1,"links":[{"bad":true}]}')
    const normalized = await readLinkIndex()
    expect(normalized.links).toEqual([])
    const rebuilt = await rebuildLinksIndex()
    expect(Array.isArray(rebuilt.links)).toBe(true)
  })
})
