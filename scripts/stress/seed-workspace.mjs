#!/usr/bin/env node
/**
 * 压测数据集生成器（Plane P2-7 阶段 0）：在隔离目录创建可复现的合成工作区。
 * 不调用任何外部模型 / LightRAG / 网络；仅写入指定 root 目录。
 *
 * 用法：
 *   node --import tsx scripts/stress/seed-workspace.mjs --root /tmp/wp-stress --tasks 500 --docs 50
 */
import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import { parseArgs } from 'node:util'

const { values } = parseArgs({
  options: {
    root: { type: 'string' },
    tasks: { type: 'string', default: '200' },
    docs: { type: 'string', default: '20' },
    members: { type: 'string', default: '5' },
    name: { type: 'string', default: 'Stress Baseline' },
  },
})
const rootDir = resolve(values.root ?? '')
if (!values.root) {
  console.error('必须提供 --root <dir>（隔离目录，脚本会写入 .agentworkingplane 数据）')
  process.exit(2)
}
const taskCount = Math.max(0, Math.min(10000, Number.parseInt(values.tasks ?? '200', 10) || 0))
const docCount = Math.max(0, Math.min(1000, Number.parseInt(values.docs ?? '20', 10) || 0))
const memberCount = Math.max(1, Math.min(50, Number.parseInt(values.members ?? '5', 10) || 1))

await mkdir(rootDir, { recursive: true })
const storage = await import('../../server/storage.ts')
const org = await import('../../server/workspaceOrg.ts')
const tasks = await import('../../server/tasks.ts')
const documents = await import('../../server/documents.ts')

const runtime = await storage.initWorkspaceData(rootDir, {
  workspaceId: `stress-${Date.now().toString(36)}`,
  name: values.name,
})
storage.setDefaultWorkspaceRuntime(runtime)
const project = await org.createProject({ name: 'Stress Project', description: 'Synthetic baseline dataset' })
const priorities = ['high', 'medium', 'low']
const startedAt = Date.now()
let createdTasks = 0
for (let i = 0; i < taskCount; i += 1) {
  await tasks.createTask(
    {
      title: `Synthetic task ${String(i + 1).padStart(4, '0')}`,
      notes: `Synthetic dataset task #${i + 1} for baseline measurement only.`,
      projectId: project.id,
      priority: priorities[i % priorities.length],
      bucket: i % 5 === 0 ? 'today' : 'anytime',
      tags: [`stress-${i % 7}`, i % 2 === 0 ? 'batch-a' : 'batch-b'],
      assigneeId: `stress-user-${i % memberCount}`,
    },
    'stress-user-0',
  )
  createdTasks += 1
}
let createdDocs = 0
for (let i = 0; i < docCount; i += 1) {
  await documents.createDocument(
    {
      scope: 'project',
      projectId: project.id,
      title: `Synthetic doc ${String(i + 1).padStart(3, '0')}`,
      body: `# Synthetic doc ${i + 1}\n\n${'baseline markdown content line\n'.repeat(40)}`,
      tags: ['stress'],
    },
    'stress-user-0',
  )
  createdDocs += 1
}
console.log(
  JSON.stringify(
    {
      ok: true,
      rootDir,
      workspaceId: runtime.workspaceId,
      projectId: project.id,
      createdTasks,
      createdDocs,
      durationMs: Date.now() - startedAt,
    },
    null,
    2,
  ),
)
