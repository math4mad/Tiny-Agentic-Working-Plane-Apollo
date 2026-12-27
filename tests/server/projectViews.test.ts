/**
 * References / Retro 项目视图存储测试：
 * - 字段校验、默认值、标签清洗、项目隔离、排序、更新与删除；
 * - 非法链接 / 分类 / 状态 / 类型与未知项目拒绝；
 * - 领域输入辅助函数（标签解析）。
 */
import { mkdirSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest'

const testHome = vi.hoisted(() => {
  const base =
    process.env.TMPDIR?.replace(/\/$/, '') ||
    '/private/var/folders/f4/z0n_1n4x4pjc_v9hddtvx14r0000gp/T/opencode'
  return `${base}/wp-project-views-test-${process.pid}-${Math.random().toString(36).slice(2)}`
})

vi.mock('node:os', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:os')>()
  return { ...actual, homedir: () => testHome }
})

import {
  initWorkspaceData,
  setDefaultWorkspaceRuntime,
  type WorkspaceRuntime,
} from '../../server/storage'
import { createProject } from '../../server/workspaceOrg'
import {
  createReference,
  deleteReference,
  listReferences,
  updateReference,
} from '../../server/references'
import {
  createRetroEntry,
  deleteRetroEntry,
  listRetroEntries,
  updateRetroEntry,
} from '../../server/retro'
import { parseTagInput } from '../../src/domain/references'
import type { ReferenceCategory, ReferenceStatus } from '../../src/shared/referencesApi'
import type { RetroKind } from '../../src/shared/retroApi'

let runtime: WorkspaceRuntime
let projectId: string
let otherProjectId: string

beforeEach(async () => {
  rmSync(testHome, { recursive: true, force: true })
  mkdirSync(testHome, { recursive: true })
  runtime = await initWorkspaceData(join(testHome, 'default-ws'), {
    workspaceId: `ws-views-${Math.random().toString(36).slice(2)}`,
    name: 'Views Test',
  })
  setDefaultWorkspaceRuntime(runtime)
  const first = await createProject({ name: '项目 A' })
  const second = await createProject({ name: '项目 B' })
  projectId = first.id
  otherProjectId = second.id
})

afterAll(() => {
  rmSync(testHome, { recursive: true, force: true })
})

describe('domain reference helpers', () => {
  it('parses tags with separators, leading #, dedupe and clipping', () => {
    expect(parseTagInput('#架构, Agent、前端  架构 ')).toEqual(['架构', 'Agent', '前端'])
    expect(parseTagInput(' , 、  ')).toEqual([])
    expect(parseTagInput('x'.repeat(80))).toEqual(['x'.repeat(40)])
  })
})

describe('References storage', () => {
  it('creates with defaults, normalizes fields and lists per project', async () => {
    const created = await createReference(
      {
        projectId,
        content: '  GraphQL 上传方案  ',
        url: '  https://example.com/upload  ',
        tags: ['#架构', 'Agent', '架构', '  ', 'x'.repeat(60)],
        note: '  重点看 multipart 部分  ',
      },
      'Alice',
    )
    expect(created.id).toMatch(/[0-9a-f-]{36}/)
    expect(created.content).toBe('GraphQL 上传方案')
    expect(created.url).toBe('https://example.com/upload')
    expect(created.category).toBe('article')
    expect(created.status).toBe('unread')
    expect(created.tags).toEqual(['架构', 'Agent', 'x'.repeat(40)])
    expect(created.note).toBe('重点看 multipart 部分')
    expect(created.createdBy).toBe('Alice')
    expect(created.createdAt).toBe(created.updatedAt)

    await createReference(
      { projectId: otherProjectId, content: '其他项目', url: 'https://other.example' },
      'Bob',
    )
    const firstProject = await listReferences(projectId)
    expect(firstProject.map((item) => item.content)).toEqual(['GraphQL 上传方案'])
    expect(await listReferences()).toHaveLength(2)
  })

  it('updates only supplied fields and deletes', async () => {
    const created = await createReference(
      {
        projectId,
        content: '内容',
        url: 'https://example.com',
        category: 'book' as ReferenceCategory,
        tags: ['书籍'],
        note: '备注',
        status: 'reading' as ReferenceStatus,
      },
      'Alice',
    )
    const updated = await updateReference({ id: created.id, status: 'core', note: ' 新备注 ' })
    expect(updated.content).toBe('内容')
    expect(updated.url).toBe('https://example.com')
    expect(updated.category).toBe('book')
    expect(updated.tags).toEqual(['书籍'])
    expect(updated.status).toBe('core')
    expect(updated.note).toBe('新备注')
    expect(updated.updatedAt >= created.updatedAt).toBe(true)

    const tagsCleared = await updateReference({ id: created.id, tags: [] })
    expect(tagsCleared.tags).toEqual([])

    await deleteReference(created.id)
    expect(await listReferences(projectId)).toEqual([])
    await expect(deleteReference(created.id)).rejects.toThrow('参考资料不存在或已被删除')
  })

  it('rejects invalid input and unknown projects', async () => {
    await expect(
      createReference({ projectId, content: ' ', url: 'https://example.com' }, 'Alice'),
    ).rejects.toThrow('内容不能为空')
    await expect(
      createReference({ projectId, content: '内容', url: 'javascript:alert(1)' }, 'Alice'),
    ).rejects.toThrow('仅支持 http / https')
    await expect(
      createReference({ projectId, content: '内容', url: 'not a url' }, 'Alice'),
    ).rejects.toThrow('链接地址格式不正确')
    await expect(
      createReference(
        {
          projectId,
          content: '内容',
          url: 'https://example.com',
          category: 'nope' as ReferenceCategory,
        },
        'Alice',
      ),
    ).rejects.toThrow('不支持的参考资料分类')
    await expect(
      createReference(
        { projectId, content: '内容', url: 'https://example.com', status: 'nope' as ReferenceStatus },
        'Alice',
      ),
    ).rejects.toThrow('不支持的参考资料状态')
    await expect(
      createReference(
        { projectId: 'missing-project', content: '内容', url: 'https://example.com' },
        'Alice',
      ),
    ).rejects.toThrow('项目不存在或无权访问')
  })
})

describe('Retro storage', () => {
  it('creates with defaults, updates partial fields and deletes', async () => {
    const created = await createRetroEntry(
      {
        projectId,
        title: '  避免长上下文丢失约束  ',
        conclusion: '  把任务约束写入前置规则  ',
        background: ' 背景 ',
        cause: ' 根因 ',
        links: ' Task 123 ',
      },
      'Alice',
    )
    expect(created.kind).toBe('lesson')
    expect(created.phase).toBe('')
    expect(created.title).toBe('避免长上下文丢失约束')
    expect(created.conclusion).toBe('把任务约束写入前置规则')
    expect(created.background).toBe('背景')
    expect(created.cause).toBe('根因')
    expect(created.links).toBe('Task 123')
    expect(created.createdBy).toBe('Alice')

    await createRetroEntry(
      {
        projectId: otherProjectId,
        title: '其他项目',
        kind: 'practice' as RetroKind,
        conclusion: '结论',
      },
      'Bob',
    )
    expect(await listRetroEntries(projectId)).toHaveLength(1)
    expect(await listRetroEntries()).toHaveLength(2)

    const updated = await updateRetroEntry({
      id: created.id,
      kind: 'decision',
      phase: ' Stage 2 ',
      conclusion: '新的结论',
    })
    expect(updated.title).toBe('避免长上下文丢失约束')
    expect(updated.background).toBe('背景')
    expect(updated.kind).toBe('decision')
    expect(updated.phase).toBe('Stage 2')
    expect(updated.conclusion).toBe('新的结论')

    await deleteRetroEntry(created.id)
    expect(await listRetroEntries(projectId)).toEqual([])
    await expect(deleteRetroEntry(created.id)).rejects.toThrow('复盘条目不存在或已被删除')
  })

  it('rejects missing required fields, invalid kind and unknown project', async () => {
    await expect(
      createRetroEntry({ projectId, title: ' ', conclusion: '结论' }, 'Alice'),
    ).rejects.toThrow('标题不能为空')
    await expect(
      createRetroEntry({ projectId, title: '标题', conclusion: ' ' }, 'Alice'),
    ).rejects.toThrow('沉淀结论不能为空')
    await expect(
      createRetroEntry(
        {
          projectId,
          title: '标题',
          conclusion: '结论',
          kind: 'nope' as RetroKind,
        },
        'Alice',
      ),
    ).rejects.toThrow('不支持的复盘类型')
    await expect(
      createRetroEntry(
        { projectId: 'missing-project', title: '标题', conclusion: '结论' },
        'Alice',
      ),
    ).rejects.toThrow('项目不存在或无权访问')
  })
})
