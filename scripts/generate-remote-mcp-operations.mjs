import { readdir, readFile, writeFile } from 'node:fs/promises'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const operationsDir = join(root, 'mcp', 'operations')
const outputFile = join(root, 'server', 'remoteMcpOperations.generated.ts')

const files = (await readdir(operationsDir)).filter((name) => name.endsWith('.graphql')).sort()
const entries = []
for (const file of files) {
  const name = file.replace(/\.graphql$/, '')
  const source = (await readFile(join(operationsDir, file), 'utf8')).trim()
  entries.push({ name, source })
}

const content = `/**
 * 自动生成文件：由 scripts/generate-remote-mcp-operations.mjs 从 mcp/operations/*.graphql 生成。
 * 请勿手动修改；新增操作后重新运行脚本。
 */
export const REMOTE_MCP_OPERATIONS: ReadonlyArray<{ name: string; source: string }> = ${JSON.stringify(entries, null, 2)}
`
await writeFile(outputFile, content, 'utf8')
console.log(`Generated ${entries.length} remote MCP operations -> ${outputFile}`)
