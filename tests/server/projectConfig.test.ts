import { mkdirSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { parse as parseYaml, stringify as stringifyYaml } from 'yaml'
import { graphql } from 'graphql'
import { makeExecutableSchema } from '@graphql-tools/schema'

const testHome = vi.hoisted(() => {
  const base =
    process.env.TMPDIR?.replace(/\/$/, '') ||
    '/private/var/folders/f4/z0n_1n4x4pjc_v9hddtvx14r0000gp/T/opencode'
  return `${base}/wp-project-config-test-${process.pid}-${Math.random().toString(36).slice(2)}`
})
vi.mock('node:os', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:os')>()
  return { ...actual, homedir: () => testHome }
})

import {
  initWorkspaceData,
  readTasks,
  setDefaultWorkspaceRuntime,
  type WorkspaceRuntime,
} from '../../server/storage'
import { createProject, getWorkspaceOrg } from '../../server/workspaceOrg'
import { createTask, getTask, updateTask } from '../../server/tasks'
import { updateProjectWorkflowSettings, getProjectWorkflowSettings } from '../../server/workflowSettings'
import { updateAgentGuidance, getProjectGuidance } from '../../server/agentGuidance'
import { createSavedView, listSavedViews } from '../../server/savedViews'
import { createTriageRule } from '../../server/triage'
import { createAutomation, listAutomations } from '../../server/automations'
import { createExpert, readAllExperts, type ExpertActor } from '../../server/experts'
import { createSkill, listSkills } from '../../server/skills'
import {
  exportProjectConfig,
  importProjectConfig,
  type ProjectConfigImportActor,
} from '../../server/projectConfig'
import { listAuditEvents } from '../../server/audit'
import { typeDefs } from '../../server/graphql/schema'
import { resolvers } from '../../server/graphql/resolvers'
import type { GraphQLContext } from '../../server/context'
import type { ProjectConfigPackage } from '../../src/domain/projectConfig'

const schema = makeExecutableSchema({ typeDefs, resolvers })

let runtime: WorkspaceRuntime
let workspaceId: string
let projectId: string

function ownerImportActor(): ProjectConfigImportActor {
  return {
    userId: 'u1',
    role: 'owner',
    auditActor: { id: 'u1', name: 'Alice', kind: 'human' },
  }
}

function ownerExpertActor(): ExpertActor {
  return {
    userId: 'u1',
    role: 'owner',
    auditActor: { id: 'u1', name: 'Alice', kind: 'human' },
  }
}

function fakeContext(userId: 'u1' | 'u2'): GraphQLContext {
  const user =
    userId === 'u1'
      ? {
          id: 'u1',
          username: 'alice',
          name: 'Alice',
          role: 'member' as const,
          disabledAt: null,
          createdAt: '2026-01-01T00:00:00.000Z',
        }
      : {
          id: 'u2',
          username: 'bob',
          name: 'Bob',
          role: 'member' as const,
          disabledAt: null,
          createdAt: '2026-01-01T00:00:00.000Z',
        }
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

async function runGql(
  source: string,
  context: GraphQLContext,
  variables: Record<string, unknown> = {},
) {
  const result = await graphql({ schema, source, contextValue: context, variableValues: variables })
  return result as {
    data?: Record<string, any> | null
    errors?: Array<{ message: string; extensions?: Record<string, unknown> }>
  }
}

beforeEach(async () => {
  rmSync(testHome, { recursive: true, force: true })
  mkdirSync(testHome, { recursive: true })
  const home = join(testHome, '.agentworking-plane')
  mkdirSync(home, { recursive: true })
  workspaceId = `ws-config-${Math.random().toString(36).slice(2)}`
  runtime = await initWorkspaceData(join(testHome, 'default-ws'), {
    workspaceId,
    name: 'Config Test',
  })
  setDefaultWorkspaceRuntime(runtime)
  const { writeFileSync } = await import('node:fs')
  const user = (id: string, username: string, name: string) => ({
    id,
    username,
    name,
    passwordSalt: 'x',
    passwordHash: 'x',
    role: 'member',
    disabledAt: null,
    createdAt: '2026-01-01T00:00:00.000Z',
  })
  writeFileSync(
    join(home, 'accounts.json'),
    JSON.stringify({ users: [user('u1', 'alice', 'Alice'), user('u2', 'bob', 'Bob')] }),
  )
  writeFileSync(
    join(home, 'workspaces.json'),
    JSON.stringify({
      workspaces: [
        {
          id: workspaceId,
          name: 'Config Test',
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
  projectId = (await createProject({ name: 'Template Target' })).id
})

afterAll(() => {
  rmSync(testHome, { recursive: true, force: true })
})

async function seedProjectConfig(): Promise<{
  skillId: string
  expertId: string
  viewId: string
  ruleId: string
  automationId: string
}> {
  await updateProjectWorkflowSettings(projectId, {
    triageEnabled: true,
    autoCompleteChildrenOnParentDone: true,
    statusDisplay: {
      open: { label: 'Backlog', color: '#111111', order: 0 },
      in_progress: { label: 'Doing', color: '#222222', order: 1 },
    },
  })
  await updateAgentGuidance({
    scope: 'project',
    projectId,
    body: 'Project guidance for import/export',
    updatedBy: 'u1',
  })
  const skill = await createSkill(
    {
      name: 'Triage Skill',
      description: 'skill description',
      instructions: 'Skill instructions v1',
      projectId,
      enabled: true,
    },
    { userId: 'u1', role: 'owner', auditActor: { id: 'u1', name: 'Alice', kind: 'human' } },
    workspaceId,
  )
  const expert = await createExpert(
    {
      name: 'Config Expert',
      avatar: '🧩',
      description: 'expert desc',
      job: 'Do the work',
      baseRole: 'coding',
      model: 'opencode-go/deepseek-v4.1-flash',
      effort: 'medium',
      tools: ['read_file', 'write_file'],
      approvalPolicy: 'deny_high_risk',
      skills: ['legacy skill'],
      skillIds: [skill.id],
      monthlyTokenBudget: 1000,
      monthlyCostBudgetUsd: 5,
      permissions: { editRoles: ['owner'], useRoles: ['owner', 'member'] },
      enabled: true,
    },
    ownerExpertActor(),
    workspaceId,
  )
  const view = await createSavedView(
    {
      scope: 'project',
      projectId,
      name: 'Open Bugs',
      description: 'view desc',
      filters: {
        statuses: ['open'],
        projectId,
        assigneeId: 'u1',
        milestoneId: 'm1',
        tag: 'Bug',
      },
      groupBy: 'priority',
      sortBy: 'dueDate',
      sortDirection: 'asc',
      layout: 'board',
      visibleFields: ['title', 'tags'],
      isShared: true,
      pinned: true,
    },
    'u1',
  )
  const rule = await createTriageRule({
    name: 'Bug triage',
    description: 'rule desc',
    enabled: true,
    order: 2,
    conditions: { origins: ['agent'], projectId, keywords: ['bug'] },
    actions: { projectId, expertId: expert.id, addTags: ['Triage'] },
  })
  const automation = await createAutomation(
    {
      name: 'Status automation',
      description: 'automation desc',
      projectId,
      enabled: true,
      trigger: { type: 'task_event', event: 'status_changed', filters: { projectId } },
      role: 'coding',
      expertId: expert.id,
      instructions: 'Handle status change',
      capabilities: { allowedTools: ['read_file'], approvalPolicy: 'deny_high_risk' },
    },
    'u1',
  )
  await createAutomation(
    {
      name: 'Webhook automation',
      projectId,
      enabled: true,
      trigger: { type: 'webhook', secret: 'super-secret-value-123' },
      role: 'research',
      instructions: 'Handle webhook',
    },
    'u1',
  )
  return {
    skillId: skill.id,
    expertId: expert.id,
    viewId: view.id,
    ruleId: rule.id,
    automationId: automation.id,
  }
}

describe('Project config export', () => {
  it('exports portable YAML/JSON with references, without secrets or runtime tasks', async () => {
    const ids = await seedProjectConfig()
    await createTask({ title: 'Runtime task must not export', projectId, notes: 'runtime' }, 'u1')
    const exported = await exportProjectConfig(projectId)
    const parsed = parseYaml(exported.yaml) as ProjectConfigPackage
    expect(parsed).toEqual(JSON.parse(exported.json))
    expect(parsed.schemaVersion).toBe(1)
    expect(parsed.kind).toBe('workingplane.project-config')
    expect(parsed.project).toMatchObject({
      name: 'Template Target',
      estimateSystem: 'none',
      agentGuidance: 'Project guidance for import/export',
    })
    expect(parsed.project.workflow).toMatchObject({
      triageEnabled: true,
      autoCompleteChildrenOnParentDone: true,
    })
    expect(parsed.project.workflow.statusDisplay.open.label).toBe('Backlog')
    expect(parsed.skills).toEqual([
      {
        name: 'Triage Skill',
        description: 'skill description',
        instructions: 'Skill instructions v1',
        projectScoped: true,
        enabled: true,
      },
    ])
    expect(parsed.experts[0]).toMatchObject({
      name: 'Config Expert',
      skillRefs: ['Triage Skill'],
      monthlyTokenBudget: 1000,
      monthlyCostBudgetUsd: 5,
    })
    expect(parsed.savedViews[0]).toMatchObject({
      name: 'Open Bugs',
      filters: { statuses: ['open'], tag: 'Bug' },
      groupBy: 'priority',
      layout: 'board',
    })
    expect(parsed.savedViews[0]?.filters).not.toHaveProperty('projectId')
    expect(parsed.savedViews[0]?.filters).not.toHaveProperty('assigneeId')
    expect(parsed.savedViews[0]?.filters).not.toHaveProperty('milestoneId')
    expect(parsed.triageRules[0]).toMatchObject({
      name: 'Bug triage',
      expertRef: 'Config Expert',
    })
    expect(parsed.triageRules[0]?.conditions.projectId).toBe('@project')
    expect(parsed.triageRules[0]?.actions.projectId).toBe('@project')
    expect(parsed.triageRules[0]?.actions).not.toHaveProperty('expertId')
    const statusAutomation = parsed.automations.find((a) => a.name === 'Status automation')
    expect(statusAutomation).toMatchObject({
      expertRef: 'Config Expert',
      trigger: { type: 'task_event', event: 'status_changed', filters: { projectId } },
    })
    const webhookAutomation = parsed.automations.find((a) => a.name === 'Webhook automation')
    expect(webhookAutomation?.trigger).toEqual({ type: 'webhook', requiresSecret: true })
    expect(exported.yaml).not.toContain('super-secret-value-123')
    expect(exported.json).not.toContain('super-secret-value-123')
    expect(parsed.starterTasks).toEqual([])
    expect(parsed.taskTemplates.length).toBeGreaterThan(0)
    expect(exported.yaml).not.toContain('Runtime task must not export')
    // Export itself does not alter config.
    expect((await listSkills()).map((skill) => skill.id)).toEqual([ids.skillId])
    expect((await readAllExperts()).map((expert) => expert.id)).toEqual([ids.expertId])
  })
})

describe('Project config import', () => {
  it('supports dryRun, skip/merge/overwrite, idempotency and never overwrites runtime tasks', async () => {
    const ids = await seedProjectConfig()
    const existingTask = await createTask(
      { title: 'Existing runtime task', projectId, notes: 'original notes', priority: 'low' },
      'u1',
    )
    await updateTask(
      existingTask.id,
      { status: 'in_progress' },
      { actor: { id: 'u1', kind: 'human', name: 'Alice' } },
    )
    const exported = await exportProjectConfig(projectId)
    const pkg = parseYaml(exported.yaml) as ProjectConfigPackage
    // Add new resources + starter tasks (one matches an existing task title).
    pkg.skills.push({
      name: 'New Skill',
      description: 'new skill',
      instructions: 'New instructions',
      projectScoped: false,
      enabled: true,
    })
    pkg.savedViews.push({
      name: 'New View',
      description: 'new view',
      filters: { statuses: ['review'] },
      groupBy: 'status',
      sortBy: 'updatedAt',
      sortDirection: 'desc',
      layout: 'list',
      visibleFields: [],
      isShared: false,
      pinned: false,
    })
    pkg.starterTasks = [
      { title: 'Existing runtime task', notes: 'should not overwrite', priority: 'high' },
      { title: 'New starter task', notes: 'created from config', tags: ['Starter'] },
    ]
    const yamlPayload = stringifyYaml(pkg)

    // dry-run: plan only, no writes.
    const dry = await importProjectConfig(projectId, yamlPayload, {
      dryRun: true,
      conflictPolicy: 'overwrite',
      actor: ownerImportActor(),
    })
    expect(dry).toMatchObject({ valid: true, dryRun: true, applied: false })
    expect(dry.changes).toContainEqual(
      expect.objectContaining({ resource: 'skill', key: 'New Skill', action: 'create' }),
    )
    expect(dry.changes).toContainEqual(
      expect.objectContaining({
        resource: 'starter_task',
        key: 'Existing runtime task',
        action: 'skip',
      }),
    )
    expect(dry.changes).toContainEqual(
      expect.objectContaining({ resource: 'starter_task', key: 'New starter task', action: 'create' }),
    )
    expect((await listSkills()).some((skill) => skill.name === 'New Skill')).toBe(false)
    expect((await readTasks()).some((task) => task.title === 'New starter task')).toBe(false)

    // First actual import with skip policy: new resources created, existing skipped.
    const first = await importProjectConfig(projectId, yamlPayload, {
      dryRun: false,
      conflictPolicy: 'skip',
      actor: ownerImportActor(),
    })
    expect(first).toMatchObject({ valid: true, applied: true, dryRun: false })
    expect(first.created).toBeGreaterThanOrEqual(3)
    expect((await listSkills()).some((skill) => skill.name === 'New Skill')).toBe(true)
    expect((await listSavedViews(projectId)).some((view) => view.name === 'New View')).toBe(true)
    const newStarter = (await readTasks()).find((task) => task.title === 'New starter task')
    expect(newStarter).toMatchObject({ projectId, origin: 'import', tags: ['Starter'] })
    // Existing task not overwritten or deleted.
    const existingAfter = await getTask(existingTask.id)
    expect(existingAfter?.notes).toBe('original notes')
    expect(existingAfter?.priority).toBe('low')
    expect(existingAfter?.status).toBe('in_progress')
    // skip policy left existing skill / expert / workflow unchanged.
    expect((await listSkills()).find((skill) => skill.id === ids.skillId)?.instructions).toBe(
      'Skill instructions v1',
    )

    // Idempotent re-import with skip: nothing created/updated.
    const second = await importProjectConfig(projectId, yamlPayload, {
      dryRun: false,
      conflictPolicy: 'skip',
      actor: ownerImportActor(),
    })
    expect(second).toMatchObject({ valid: true, applied: true, created: 0, updated: 0 })
    expect((await readTasks()).filter((task) => task.title === 'New starter task')).toHaveLength(1)

    // Merge: arrays union, existing scalars win, empty fields filled.
    const mergePayload: ProjectConfigPackage = {
      ...pkg,
      project: {
        ...pkg.project,
        name: 'Should Not Override Name',
        description: 'Filled description when empty?',
        overview: 'Overview from config',
        estimateSystem: 'points',
        agentGuidance: 'Guidance changed',
        workflow: {
          ...pkg.project.workflow,
          triageEnabled: true,
        },
      },
      skills: [
        {
          name: 'Triage Skill',
          description: 'merge desc',
          instructions: 'Merge instructions',
          projectScoped: true,
          enabled: true,
        },
      ],
      experts: [
        {
          ...pkg.experts[0]!,
          tools: ['read_file', 'search_files'],
          description: 'merge expert desc',
        },
      ],
      savedViews: [
        {
          ...pkg.savedViews[0]!,
          filters: { statuses: ['in_progress'], tag: 'NewTag' },
        },
      ],
      starterTasks: [],
    }
    const merged = await importProjectConfig(projectId, stringifyYaml(mergePayload), {
      dryRun: false,
      conflictPolicy: 'merge',
      actor: ownerImportActor(),
    })
    expect(merged.valid).toBe(true)
    const mergedSkill = (await listSkills()).find((skill) => skill.id === ids.skillId)
    expect(mergedSkill?.description).toBe('skill description')
    expect(mergedSkill?.instructions).toBe('Skill instructions v1')
    const mergedExpert = (await readAllExperts()).find((expert) => expert.id === ids.expertId)
    expect(mergedExpert?.description).toBe('expert desc')
    expect(mergedExpert?.tools).toEqual(['read_file', 'write_file', 'search_files'])
    const mergedView = (await listSavedViews(projectId)).find((view) => view.id === ids.viewId)
    expect(mergedView?.filters.statuses).toEqual(['open', 'in_progress'])
    expect(mergedView?.filters.tag).toBe('Bug')
    const mergedOrg = await getWorkspaceOrg()
    expect(mergedOrg.projects.find((project) => project.id === projectId)?.name).toBe('Template Target')
    expect(mergedOrg.projects.find((project) => project.id === projectId)?.description).toBe(
      'Filled description when empty?',
    )
    expect(mergedOrg.projects.find((project) => project.id === projectId)?.overview).toBe(
      'Overview from config',
    )
    expect(mergedOrg.projects.find((project) => project.id === projectId)?.estimateSystem).toBe(
      'points',
    )
    expect((await getProjectGuidance(projectId))?.body).toBe('Project guidance for import/export')

    // Overwrite: replaces project meta/workflow/skill/expert.
    const overwritePayload: ProjectConfigPackage = {
      ...pkg,
      project: {
        ...pkg.project,
        name: 'Renamed Project',
        description: 'Replaced description',
        overview: 'Replaced overview',
        estimateSystem: 'categories',
        agentGuidance: 'Replaced guidance',
        workflow: {
          triageEnabled: false,
          autoCompleteChildrenOnParentDone: false,
          autoCompleteParentOnAllChildrenDone: true,
          timeTrackingEnabled: true,
          statusDisplay: {
            open: { label: 'Todo', color: '#aaaaaa', order: 3 },
            in_progress: { label: 'WIP', color: '#bbbbbb', order: 2 },
            review: { label: 'Check', color: '#cccccc', order: 1 },
            completed: { label: 'Done', color: '#dddddd', order: 0 },
          },
        },
      },
      skills: [
        {
          name: 'Triage Skill',
          description: 'overwritten desc',
          instructions: 'Overwritten instructions',
          projectScoped: false,
          enabled: false,
        },
      ],
      experts: [
        {
          ...pkg.experts[0]!,
          job: 'Overwritten job',
          tools: ['read_file'],
          description: 'overwritten expert desc',
          enabled: false,
        },
      ],
      starterTasks: [],
    }
    const overwritten = await importProjectConfig(projectId, JSON.stringify(overwritePayload), {
      dryRun: false,
      conflictPolicy: 'overwrite',
      actor: ownerImportActor(),
    })
    expect(overwritten.valid).toBe(true)
    const overwrittenOrg = await getWorkspaceOrg()
    const overwrittenProject = overwrittenOrg.projects.find((project) => project.id === projectId)
    expect(overwrittenProject).toMatchObject({
      name: 'Renamed Project',
      description: 'Replaced description',
      overview: 'Replaced overview',
      estimateSystem: 'categories',
    })
    expect((await getProjectGuidance(projectId))?.body).toBe('Replaced guidance')
    expect((await getProjectWorkflowSettings(projectId))).toMatchObject({
      triageEnabled: false,
      autoCompleteParentOnAllChildrenDone: true,
      timeTrackingEnabled: true,
      statusDisplay: {
        open: { label: 'Todo', color: '#aaaaaa', order: 3 },
      },
    })
    const overwrittenSkill = (await listSkills()).find((skill) => skill.id === ids.skillId)
    expect(overwrittenSkill).toMatchObject({
      description: 'overwritten desc',
      instructions: 'Overwritten instructions',
      projectId: null,
      enabled: false,
    })
    const overwrittenExpert = (await readAllExperts()).find((expert) => expert.id === ids.expertId)
    expect(overwrittenExpert).toMatchObject({
      job: 'Overwritten job',
      tools: ['read_file'],
      description: 'overwritten expert desc',
      enabled: false,
    })
    // Runtime task still untouched after overwrite.
    const finalExisting = await getTask(existingTask.id)
    expect(finalExisting?.notes).toBe('original notes')
    expect(finalExisting?.status).toBe('in_progress')
  })

  it('validates schema/version, sensitive fields, references and skips webhook automations', async () => {
    await seedProjectConfig()
    const exported = await exportProjectConfig(projectId)
    const pkg = parseYaml(exported.yaml) as ProjectConfigPackage

    const badVersion = await importProjectConfig(
      projectId,
      stringifyYaml({ ...pkg, schemaVersion: 2 }),
      { dryRun: true, conflictPolicy: 'merge', actor: ownerImportActor() },
    )
    expect(badVersion.valid).toBe(false)
    expect(badVersion.errors.join(' ')).toContain('schemaVersion')

    const sensitive = await importProjectConfig(
      projectId,
      JSON.stringify({ ...pkg, apiKey: 'should-reject' }),
      { dryRun: true, conflictPolicy: 'merge', actor: ownerImportActor() },
    )
    expect(sensitive.valid).toBe(false)
    expect(sensitive.errors.join(' ')).toContain('敏感字段')

    const badRef = await importProjectConfig(
      projectId,
      stringifyYaml({
        ...pkg,
        experts: [{ ...pkg.experts[0]!, skillRefs: ['Missing Skill'] }],
      }),
      { dryRun: true, conflictPolicy: 'merge', actor: ownerImportActor() },
    )
    expect(badRef.valid).toBe(false)
    expect(badRef.errors.join(' ')).toContain('不存在的 Skill')

    // Webhook automation is exported without secret and skipped on import with warning.
    const imported = await importProjectConfig(projectId, stringifyYaml(pkg), {
      dryRun: true,
      conflictPolicy: 'merge',
      actor: ownerImportActor(),
    })
    expect(imported.valid).toBe(true)
    expect(imported.warnings.join(' ')).toContain('webhook')
    expect(imported.changes).toContainEqual(
      expect.objectContaining({
        resource: 'automation',
        key: 'Webhook automation',
        action: 'skip',
        reason: 'webhook_secret_not_included',
      }),
    )
    // Ensure existing webhook secret still exists (not overwritten/removed) and automation still there.
    const automations = await listAutomations()
    const webhook = automations.find((automation) => automation.name === 'Webhook automation')
    expect(webhook?.trigger.type).toBe('webhook')
    if (webhook?.trigger.type === 'webhook') {
      expect(webhook.trigger.secret).toBe('super-secret-value-123')
    }

    await expect(
      importProjectConfig('missing-project', stringifyYaml(pkg), {
        dryRun: true,
        conflictPolicy: 'merge',
        actor: ownerImportActor(),
      }),
    ).rejects.toThrow('项目不存在')
  })

  it('exposes GraphQL export/import with owner permission and audit', async () => {
    await seedProjectConfig()
    const owner = fakeContext('u1')
    const member = fakeContext('u2')
    const exportQuery = `
      query($projectId: ID!) {
        exportProjectConfig(projectId: $projectId) { projectId schemaVersion yaml json }
      }
    `
    const exported = await runGql(exportQuery, member, { projectId })
    expect(exported.errors).toBeUndefined()
    expect(exported.data?.exportProjectConfig.schemaVersion).toBe(1)
    expect(exported.data?.exportProjectConfig.yaml).toContain('Config Expert')

    const importMutation = `
      mutation($projectId: ID!, $payload: String!, $dryRun: Boolean, $conflictPolicy: ConfigConflictPolicy) {
        importProjectConfig(projectId: $projectId, payload: $payload, dryRun: $dryRun, conflictPolicy: $conflictPolicy) {
          projectId valid applied dryRun conflictPolicy created updated skipped
          changes { resource key action reason }
          warnings errors
        }
      }
    `
    const preview = await runGql(importMutation, owner, {
      projectId,
      payload: exported.data?.exportProjectConfig.yaml,
      dryRun: true,
      conflictPolicy: 'merge',
    })
    expect(preview.errors).toBeUndefined()
    expect(preview.data?.importProjectConfig).toMatchObject({
      valid: true,
      applied: false,
      dryRun: true,
      conflictPolicy: 'merge',
    })
    const memberDenied = await runGql(importMutation, member, {
      projectId,
      payload: exported.data?.exportProjectConfig.yaml,
      dryRun: true,
    })
    expect(memberDenied.errors?.[0]?.message).toContain('工作区')

    const actions = (await listAuditEvents({ workspaceId, limit: 100 })).events.map(
      (event) => event.action,
    )
    expect(actions).toContain('project_config.exported')
    expect(actions).toContain('project_config.import_preview')
  })
})
