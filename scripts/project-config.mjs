#!/usr/bin/env node
/**
 * 项目配置即代码 CLI（Plane P1-4）：通过 GraphQL 导出 / 导入 workingplane.yaml 或 JSON。
 *
 * 用法：
 *   node scripts/project-config.mjs export <projectId> [--out <file>] [--json]
 *   node scripts/project-config.mjs import <projectId> <file|-> [--dry-run] [--policy skip|merge|overwrite] [--json]
 *
 * 环境变量：
 *   WORKING_PLANE_URL           GraphQL endpoint（默认 http://127.0.0.1:4000/graphql）
 *   WORKING_PLANE_AGENT_TOKEN   Agent Token（导出可用；导入需工作区 owner/admin 的 Human 会话）
 *   WORKING_PLANE_COOKIE        Human 会话 Cookie（导入必需；导出也可用）
 *
 * 退出码：0 成功；1 请求 / 校验失败；2 参数错误。
 */
import { readFile, writeFile } from 'node:fs/promises'
import { parseArgs } from 'node:util'

const EXPORT_QUERY = `
  query ExportProjectConfig($projectId: ID!) {
    exportProjectConfig(projectId: $projectId) {
      projectId
      schemaVersion
      config
      yaml
      json
    }
  }
`

const IMPORT_MUTATION = `
  mutation ImportProjectConfig(
    $projectId: ID!
    $payload: String!
    $dryRun: Boolean
    $conflictPolicy: ConfigConflictPolicy
  ) {
    importProjectConfig(
      projectId: $projectId
      payload: $payload
      dryRun: $dryRun
      conflictPolicy: $conflictPolicy
    ) {
      projectId
      valid
      applied
      dryRun
      conflictPolicy
      created
      updated
      skipped
      warnings
      errors
      changes { resource key action reason }
    }
  }
`

const USAGE = `用法：
  node scripts/project-config.mjs export <projectId> [--out <file>] [--json]
  node scripts/project-config.mjs import <projectId> <file|-> [--dry-run] [--policy skip|merge|overwrite] [--json]`

function fail(message, code = 1) {
  console.error(message)
  process.exit(code)
}

async function graphqlRequest(query, variables) {
  const endpoint = process.env.WORKING_PLANE_URL?.trim() || 'http://127.0.0.1:4000/graphql'
  const headers = { 'content-type': 'application/json' }
  const token = process.env.WORKING_PLANE_AGENT_TOKEN?.trim()
  const cookie = process.env.WORKING_PLANE_COOKIE?.trim()
  if (cookie) headers.cookie = cookie
  else if (token) headers.authorization = `Bearer ${token}`
  const response = await fetch(endpoint, {
    method: 'POST',
    headers,
    body: JSON.stringify({ query, variables }),
  })
  const text = await response.text()
  let body
  try {
    body = JSON.parse(text)
  } catch {
    fail(`GraphQL 响应不是 JSON（HTTP ${response.status}）：${text.slice(0, 300)}`)
  }
  if (!response.ok) {
    fail(`GraphQL HTTP ${response.status}：${JSON.stringify(body.errors ?? body).slice(0, 500)}`)
  }
  if (Array.isArray(body.errors) && body.errors.length > 0) {
    fail(`GraphQL 错误：${body.errors.map((error) => error.message).join('; ')}`)
  }
  return body.data
}

const [command, ...rest] = process.argv.slice(2)
if (!command || command === '--help' || command === '-h') {
  console.log(USAGE)
  process.exit(command ? 0 : 2)
}

try {
  if (command === 'export') {
    const { values, positionals } = parseArgs({
      args: rest,
      allowPositionals: true,
      options: {
        out: { type: 'string' },
        json: { type: 'boolean', default: false },
        help: { type: 'boolean', short: 'h', default: false },
      },
    })
    if (values.help) {
      console.log(USAGE)
      process.exit(0)
    }
    const projectId = positionals[0]
    if (!projectId) fail(USAGE, 2)
    const data = await graphqlRequest(EXPORT_QUERY, { projectId })
    const exported = data?.exportProjectConfig
    if (!exported) fail('导出结果为空')
    const content = values.json ? exported.json : exported.yaml
    if (values.out) {
      await writeFile(values.out, content, 'utf8')
      console.error(`已导出项目配置到 ${values.out}`)
    } else {
      process.stdout.write(content)
    }
  } else if (command === 'import') {
    const { values, positionals } = parseArgs({
      args: rest,
      allowPositionals: true,
      options: {
        'dry-run': { type: 'boolean', default: false },
        policy: { type: 'string', default: 'merge' },
        json: { type: 'boolean', default: false },
        help: { type: 'boolean', short: 'h', default: false },
      },
    })
    if (values.help) {
      console.log(USAGE)
      process.exit(0)
    }
    const [projectId, file] = positionals
    if (!projectId || !file) fail(USAGE, 2)
    const policy = values.policy
    if (!['skip', 'merge', 'overwrite'].includes(policy)) {
      fail(`冲突策略不合法：${policy}（可用：skip / merge / overwrite）`, 2)
    }
    const payload = file === '-' ? await readStdin() : await readFile(file, 'utf8')
    const data = await graphqlRequest(IMPORT_MUTATION, {
      projectId,
      payload,
      dryRun: values['dry-run'],
      conflictPolicy: policy,
    })
    const result = data?.importProjectConfig
    if (!result) fail('导入结果为空')
    if (values.json) {
      console.log(JSON.stringify(result, null, 2))
    } else {
      const mode = result.dryRun ? '预览（dry-run，未写入）' : result.applied ? '已应用' : '未应用'
      console.log(
        `${mode}：valid=${result.valid}, policy=${result.conflictPolicy}, created=${result.created}, updated=${result.updated}, skipped=${result.skipped}`,
      )
      for (const change of result.changes) {
        console.log(
          `  [${change.action}] ${change.resource}「${change.key}」${change.reason ? `（${change.reason}）` : ''}`,
        )
      }
      for (const warning of result.warnings) console.log(`  警告：${warning}`)
      for (const error of result.errors) console.error(`  错误：${error}`)
    }
    if (!result.valid) process.exitCode = 1
  } else {
    fail(`未知命令：${command}\n${USAGE}`, 2)
  }
} catch (error) {
  fail(error instanceof Error ? error.message : String(error))
}

async function readStdin() {
  const chunks = []
  for await (const chunk of process.stdin) chunks.push(chunk)
  return Buffer.concat(chunks).toString('utf8')
}
