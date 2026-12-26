#!/usr/bin/env node
/**
 * 检查 `.agentworkingplane` 下是否有被 Git 跟踪的运行时数据；
 * 仅允许 Stage/ 与 Research/ 报告目录进入版本库。
 */
import { execFileSync } from 'node:child_process'

const ALLOWED_PREFIXES = ['.agentworkingplane/Stage/', '.agentworkingplane/Research/']
let files = []
try {
  const output = execFileSync('git', ['ls-files', '.agentworkingplane'], { encoding: 'utf8' })
  files = output
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
} catch (cause) {
  console.error(`无法读取 git 索引：${cause instanceof Error ? cause.message : String(cause)}`)
  process.exit(1)
}

const leaked = files.filter(
  (path) => !ALLOWED_PREFIXES.some((prefix) => path.startsWith(prefix)),
)
if (leaked.length > 0) {
  console.error('发现被 Git 跟踪的运行时数据（请从索引移除并保留在本地）：')
  for (const path of leaked.slice(0, 20)) console.error(`  - ${path}`)
  if (leaked.length > 20) console.error(`  …其余 ${leaked.length - 20} 项`)
  process.exit(1)
}
console.log(`runtime data check passed (${files.length} allowed report files tracked)`)
