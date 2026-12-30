/** 子进程工具：跨平台杀进程树。 */
import type { ChildProcess } from 'node:child_process'
import { spawnSync } from 'node:child_process'

/** 终止子进程（Unix 杀进程组，Windows 用 taskkill /T /F）。 */
export function killProcessTree(child: ChildProcess): void {
  if (child.exitCode !== null) return
  if (process.platform === 'win32') {
    if (typeof child.pid === 'number') {
      try {
        spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore' })
      } catch {
        // ignore
      }
    }
    try {
      child.kill()
    } catch {
      // ignore
    }
    return
  }
  const pid = child.pid
  if (typeof pid === 'number') {
    try {
      process.kill(-pid, 'SIGTERM')
    } catch {
      try {
        child.kill('SIGTERM')
      } catch {
        // ignore
      }
    }
    const timer = setTimeout(() => {
      if (child.exitCode === null) {
        try {
          process.kill(-pid, 'SIGKILL')
        } catch {
          try {
            child.kill('SIGKILL')
          } catch {
            // ignore
          }
        }
      }
    }, 1500)
    timer.unref?.()
  } else {
    try {
      child.kill('SIGTERM')
    } catch {
      // ignore
    }
  }
}
