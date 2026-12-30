import { describe, expect, it } from 'vitest'
import {
  DEFAULT_PROJECT_REPOSITORY_BRANCH,
  isLocalCliTool,
  isLocalRuntimeOnline,
  normalizeCliToolInfoList,
  normalizeLocalPath,
  normalizeRepositoryBranch,
  normalizeRepositoryUrl,
} from '../../src/domain/localRuntime'

describe('localRuntime domain', () => {
  it('only allows pi and opencode', () => {
    expect(isLocalCliTool('pi')).toBe(true)
    expect(isLocalCliTool('opencode')).toBe(true)
    expect(isLocalCliTool('claude')).toBe(false)
  })

  it('validates repository URLs', () => {
    expect(normalizeRepositoryUrl(' https://github.com/a/b.git ')).toBe('https://github.com/a/b.git')
    expect(normalizeRepositoryUrl('git@github.com:a/b.git')).toBe('git@github.com:a/b.git')
    expect(() => normalizeRepositoryUrl('')).toThrow()
    expect(() => normalizeRepositoryUrl('not a url')).toThrow()
  })

  it('normalizes repository branch and local path', () => {
    expect(normalizeRepositoryBranch('')).toBe(DEFAULT_PROJECT_REPOSITORY_BRANCH)
    expect(normalizeRepositoryBranch('feature/x')).toBe('feature/x')
    expect(() => normalizeRepositoryBranch('/bad')).toThrow()
    expect(normalizeLocalPath('')).toBeNull()
    expect(normalizeLocalPath('/tmp/repo')).toBe('/tmp/repo')
    expect(() => normalizeLocalPath('relative/path')).toThrow()
  })

  it('normalizes CLI tool info list', () => {
    expect(
      normalizeCliToolInfoList([
        { tool: 'pi', version: '1.0', available: true },
        { tool: 'unknown', available: true },
        { tool: 'pi', version: '2.0', available: true },
        { tool: 'opencode', available: false },
      ]),
    ).toEqual([
      { tool: 'pi', version: '1.0', available: true },
      { tool: 'opencode', version: null, available: false },
    ])
  })

  it('computes online status with threshold', () => {
    const now = Date.parse('2026-12-30T12:00:00.000Z')
    expect(isLocalRuntimeOnline(null, now, 60_000)).toBe(false)
    expect(isLocalRuntimeOnline('2026-12-30T11:59:30.000Z', now, 60_000)).toBe(true)
    expect(isLocalRuntimeOnline('2026-12-30T11:58:00.000Z', now, 60_000)).toBe(false)
  })
})
