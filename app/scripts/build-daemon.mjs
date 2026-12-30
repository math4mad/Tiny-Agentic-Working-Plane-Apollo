#!/usr/bin/env node
/**
 * 构建 TinyJS 桌面 App 的 daemon sidecar：
 * 用 Bun compile 把 `daemon/src/index.ts` 打成单文件可执行程序，
 * 输出到 `app/executables/working-plane-daemon`（Windows 为 .exe）。
 *
 * 产物不提交进仓库（见 app/.gitignore），在 `pnpm run dev/build` 前自动生成；
 * 也可单独执行 `pnpm run build:daemon`。
 */
import { spawnSync } from 'node:child_process'
import { chmodSync, existsSync, mkdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const scriptDir = dirname(fileURLToPath(import.meta.url))
const appDir = dirname(scriptDir)
const repoDir = dirname(appDir)
const entry = join(repoDir, 'daemon', 'src', 'index.ts')
const outDir = join(appDir, 'executables')
const outName = process.platform === 'win32' ? 'working-plane-daemon.exe' : 'working-plane-daemon'
const outFile = join(outDir, outName)

if (!existsSync(entry)) {
  console.error(`[build-daemon] 找不到 daemon 入口：${entry}`)
  process.exit(1)
}

const bunBin = process.env.BUN_BIN?.trim() || 'bun'
const versionCheck = spawnSync(bunBin, ['--version'], { encoding: 'utf8' })
if (versionCheck.error || versionCheck.status !== 0) {
  console.error(
    `[build-daemon] 需要 Bun 来构建 daemon sidecar（未找到 ${bunBin}）。请安装 Bun：https://bun.sh ，或通过 BUN_BIN 指定路径。`,
  )
  process.exit(1)
}

mkdirSync(outDir, { recursive: true })
console.log(`[build-daemon] bun ${versionCheck.stdout.trim()} → ${outFile}`)
const build = spawnSync(bunBin, ['build', '--compile', entry, '--outfile', outFile], {
  cwd: repoDir,
  stdio: 'inherit',
})
if (build.error || build.status !== 0) {
  console.error('[build-daemon] Bun compile 失败')
  process.exit(build.status ?? 1)
}
if (process.platform !== 'win32') {
  try {
    chmodSync(outFile, 0o755)
  } catch {
    // ignore
  }
}
console.log('[build-daemon] 完成')
