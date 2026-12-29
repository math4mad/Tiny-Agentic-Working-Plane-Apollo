import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { graphql } from 'graphql'
import { makeExecutableSchema } from '@graphql-tools/schema'

const testHome = vi.hoisted(() => {
  const base =
    process.env.TMPDIR?.replace(/\/$/, '') ||
    '/private/var/folders/f4/z0n_1n4x4pjc_v9hddtvx14r0000gp/T/opencode'
  return `${base}/wp-asana-templates-test-${process.pid}-${Math.random().toString(36).slice(2)}`
})
vi.mock('node:os', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:os')>()
  return { ...actual, homedir: () => testHome }
})

import { initWorkspaceData, setDefaultWorkspaceRuntime, type WorkspaceRuntime } from '../../server/storage'
import { listAuditEvents } from '../../server/audit'
import { listTasks } from '../../server/tasks'
import { listSavedViews } from '../../server/savedViews'
import { listSkills } from '../../server/skills'
import { getProjectWorkflowSettings } from '../../server/workflowSettings'
import { getProjectGuidance } from '../../server/agentGuidance'
import {
  PROJECT_TEMPLATES,
  buildProjectTemplatePackage,
} from '../../src/domain/projectTemplate'
import { CONFIG_KIND } from '../../src/domain/projectConfig'
import { typeDefs } from '../../server/graphql/schema'
import { resolvers } from '../../server/graphql/resolvers'
import type { GraphQLContext } from '../../server/context'

const schema = makeExecutableSchema({ typeDefs, resolvers })
let runtime: WorkspaceRuntime
let workspaceId: string

function makeUser(id: 'u1' | 'u2') {
  return {
    id,
    username: id === 'u1' ? 'alice' : 'bob',
    name: id === 'u1' ? 'Alice' : 'Bob',
    createdAt: '2026-01-01T00:00:00.000Z',
    role: 'member' as const,
    disabledAt: null,
    passwordSalt: 'x',
    passwordHash: 'x',
  }
}

function context(userId: 'u1' | 'u2'): GraphQLContext {
  const user = makeUser(userId)
  return {
    account: user,
    user,
    agent: null,
    actor: { kind: 'human', name: user.name, modelId: null },
    workspaceId,
    req: null,
    res: null,
  }
}

async function runGql(source: string, ctx: GraphQLContext, variables: Record<string, unknown> = {}) {
  return (await graphql({ schema, source, contextValue: ctx, variableValues: variables })) as {
    data?: Record<string, any> | null
    errors?: Array<{ message: string; extensions?: Record<string, unknown> }>
  }
}

beforeEach(async () => {
  rmSync(testHome, { recursive: true, force: true })
  mkdirSync(testHome, { recursive: true })
  const home = join(testHome, '.agentworking-plane')
  mkdirSync(home, { recursive: true })
  workspaceId = `ws-asana-templates-${Math.random().toString(36).slice(2)}`
  runtime = await initWorkspaceData(join(testHome, 'default-ws'), { workspaceId, name: 'Templates Test' })
  setDefaultWorkspaceRuntime(runtime)
  writeFileSync(join(home, 'accounts.json'), JSON.stringify({ users: [makeUser('u1'), makeUser('u2')] }))
  writeFileSync(
    join(home, 'workspaces.json'),
    JSON.stringify({
      workspaces: [
        {
          id: workspaceId,
          name: 'Templates Test',
          rootDir: runtime.rootDir,
          dataDir: runtime.dataDir,
          ownerId: 'u1',
          members: ['u1', 'u2'],
          admins: [],
          isDefault: true,
          archivedAt: null,
          createdAt: '2026-01-01T00:00:00.000Z',
        },
      ],
    }),
  )
})

afterAll(() => rmSync(testHome, { recursive: true, force: true }))

describe('Asana P0-4 project templates gallery', () => {
  it('ships five valid domain template packs', () => {
    expect(PROJECT_TEMPLATES.map((template) => template.id)).toEqual([
      'software-delivery',
      'marketing-campaign',
      'ops-pmo',
      'internal-service',
      'personal-research',
    ])
    for (const template of PROJECT_TEMPLATES) {
      const pkg = buildProjectTemplatePackage(template)
      expect(pkg.schemaVersion).toBe(1)
      expect(pkg.kind).toBe(CONFIG_KIND)
      expect(pkg.savedViews.length).toBeGreaterThanOrEqual(2)
      expect(pkg.skills.length).toBeGreaterThanOrEqual(1)
      expect(pkg.starterTasks.length).toBeGreaterThanOrEqual(4)
      expect(pkg.project.estimateSystem).toBe(template.estimateSystem)
    }
  })

  it('lists, previews and creates a project from template with applied config and audit', async () => {
    const member = context('u2')
    const owner = context('u1')
    const list = await runGql(
      `query { projectTemplates { id name icon category starterTaskCount savedViewCount skillCount workflowSummary } }`,
      member,
    )
    expect(list.errors).toBeUndefined()
    expect(list.data?.projectTemplates).toHaveLength(5)
    expect(list.data?.projectTemplates[0]).toMatchObject({
      id: 'software-delivery',
      name: '研发交付',
    })

    const preview = await runGql(
      `query($id: String!) { projectTemplate(id: $id) { template { id } yaml json package } }`,
      member,
      { id: 'marketing-campaign' },
    )
    expect(preview.errors).toBeUndefined()
    expect(preview.data?.projectTemplate.yaml).toContain('marketing-campaign')
    expect(preview.data?.projectTemplate.json).toContain('营销活动')
    expect((await runGql(`query { projectTemplate(id: "missing") { yaml } }`, member)).data?.projectTemplate).toBeNull()

    const denied = await runGql(
      `mutation($input: CreateProjectFromTemplateInput!) { createProjectFromTemplate(input: $input) { project { id } } }`,
      member,
      { input: { templateId: 'software-delivery' } },
    )
    expect(denied.errors?.[0]?.extensions?.code).toBe('FORBIDDEN')

    const created = await runGql(
      `mutation($input: CreateProjectFromTemplateInput!) {
        createProjectFromTemplate(input: $input) {
          project { id name description estimateSystem }
          importResult
        }
      }`,
      owner,
      { input: { templateId: 'software-delivery', name: '模板创建测试' } },
    )
    expect(created.errors).toBeUndefined()
    const project = created.data?.createProjectFromTemplate.project
    expect(project).toMatchObject({
      name: '模板创建测试',
      estimateSystem: 'points',
    })
    expect(created.data?.createProjectFromTemplate.importResult.valid).toBe(true)
    expect(created.data?.createProjectFromTemplate.importResult.applied).toBe(true)

    const tasks = (await listTasks({})).filter((task) => task.projectId === project.id)
    expect(tasks.map((task) => task.title)).toEqual(
      expect.arrayContaining(['明确需求与验收标准', '发布与上线回顾']),
    )
    expect(tasks).toHaveLength(5)
    const views = await listSavedViews(project.id)
    expect(views.map((view) => view.name)).toEqual(expect.arrayContaining(['高优待办', '待评审']))
    const skills = await listSkills()
    expect(skills.some((item) => item.name === '交付验收检查' && item.projectId === project.id)).toBe(true)
    expect((await getProjectWorkflowSettings(project.id)).autoCompleteParentOnAllChildrenDone).toBe(true)
    expect((await getProjectGuidance(project.id))?.body).toContain('commit')

    const audit = await listAuditEvents({ workspaceId, limit: 20 })
    expect(audit.events.map((event) => event.action)).toContain('project.created_from_template')
  })
})
