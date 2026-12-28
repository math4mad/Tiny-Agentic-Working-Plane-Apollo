import { describe, expect, it } from 'vitest'
import {
  AGENT_PROMPT_HISTORY,
  AGENT_PROMPT_TEMPLATE,
  AGENT_PROMPT_TEMPLATE_EN,
  buildAgentPrompt,
  countAgentPromptItems,
  CURRENT_AGENT_PROMPT,
} from '../../src/domain/agentPrompt'

function parseVersion(version: string): number[] {
  return version.split('.').map((part) => Number(part))
}

function compareVersion(a: string, b: string): number {
  const left = parseVersion(a)
  const right = parseVersion(b)
  for (let index = 0; index < Math.max(left.length, right.length); index += 1) {
    const diff = (left[index] ?? 0) - (right[index] ?? 0)
    if (diff !== 0) return diff
  }
  return 0
}

describe('agent prompt version management', () => {
  it('keeps an append-only history with metadata and a unique current version', () => {
    expect(AGENT_PROMPT_HISTORY.length).toBeGreaterThan(1)
    expect(AGENT_PROMPT_HISTORY[0]).toMatchObject({
      version: '1.0.0',
      updatedBy: 'math4mad',
      itemCount: 7,
    })
    expect(CURRENT_AGENT_PROMPT).toBe(AGENT_PROMPT_HISTORY[AGENT_PROMPT_HISTORY.length - 1])

    const seen = new Set<string>()
    for (const [index, entry] of AGENT_PROMPT_HISTORY.entries()) {
      expect(entry.version).toMatch(/^\d+\.\d+\.\d+$/)
      expect(entry.updatedAt).toMatch(/^\d{4}-\d{2}-\d{2}$/)
      expect(entry.updatedBy.length).toBeGreaterThan(0)
      expect(entry.summary.length).toBeGreaterThan(0)
      expect(entry.itemCount).toBeGreaterThan(0)
      expect(seen.has(entry.version)).toBe(false)
      seen.add(entry.version)
      if (index > 0) {
        expect(compareVersion(entry.version, AGENT_PROMPT_HISTORY[index - 1]!.version)).toBeGreaterThan(0)
        expect(entry.updatedAt.localeCompare(AGENT_PROMPT_HISTORY[index - 1]!.updatedAt)).toBeGreaterThanOrEqual(0)
      }
    }
  })

  it('matches the current template item count with the current version metadata', () => {
    expect(countAgentPromptItems(AGENT_PROMPT_TEMPLATE)).toBe(CURRENT_AGENT_PROMPT.itemCount)
    expect(countAgentPromptItems(AGENT_PROMPT_TEMPLATE)).toBe(10)
    expect(countAgentPromptItems(AGENT_PROMPT_TEMPLATE_EN)).toBe(CURRENT_AGENT_PROMPT.itemCount)
    expect(countAgentPromptItems(AGENT_PROMPT_TEMPLATE_EN)).toBe(10)
    expect(CURRENT_AGENT_PROMPT.version).toBe('1.5.0')
    expect(CURRENT_AGENT_PROMPT.updatedBy).toBe('opencode-agent')
  })

  it('builds the prompt with workspace values, version header, and workflow constraints', () => {
    const prompt = buildAgentPrompt({
      name: 'Tiny Agentic Working Plane',
      workspaceId: 'ws-demo',
    })
    expect(prompt).toContain('提示词版本：v1.5.0')
    expect(prompt).toContain('最后修改：opencode-agent · 2026-12-28')
    expect(prompt).toContain('当前工作区：Tiny Agentic Working Plane')
    expect(prompt).toContain('workspaceId：ws-demo')
    expect(prompt).toContain('当前页面 GraphQL 端点：/graphql')
    expect(prompt).not.toContain('{{')

    for (const marker of [
      'EVIDENCE_REQUIRED',
      'INVALID_STATUS_TRANSITION',
      'FORBIDDEN_STATUS_TRANSITION',
      'extensions.allowedTargets',
      'extensions.missingEvidence',
      'review → in_progress',
      'Human 设为 completed',
    ]) {
      expect(prompt).toContain(marker)
    }
  })

  it('includes remote access paths when a public origin is configured', () => {
    const prompt = buildAgentPrompt(
      { name: 'Working Plane', workspaceId: 'ws-demo' },
      {
        origin: 'http://127.0.0.1:5173',
        publicOrigin: 'https://m1pro-32-512.tailb66df7.ts.net:8443/',
      },
    )
    expect(prompt).toContain('当前页面 GraphQL 端点：http://127.0.0.1:5173/graphql')
    expect(prompt).toContain('服务入口：https://m1pro-32-512.tailb66df7.ts.net:8443')
    expect(prompt).toContain('GraphQL 端点：https://m1pro-32-512.tailb66df7.ts.net:8443/graphql')
    expect(prompt).toContain(
      'https://m1pro-32-512.tailb66df7.ts.net:8443/agent-mcp',
    )
    expect(prompt).toContain('http://127.0.0.1:8001/mcp')
    expect(prompt).toContain('远程 Agent 不能访问 127.0.0.1 / localhost')
    expect(prompt).toContain('uploadAttachment(kind: stage|research)')
    expect(prompt).not.toContain('{{')
  })

  it('derives the remote origin from a non-loopback page origin and avoids local-only fallbacks', () => {
    const remotePage = buildAgentPrompt(
      { name: 'Working Plane', workspaceId: 'ws-demo' },
      { origin: 'https://m1pro-32-512.tailb66df7.ts.net:8443' },
    )
    expect(remotePage).toContain('服务入口：https://m1pro-32-512.tailb66df7.ts.net:8443')
    expect(remotePage).toContain(
      'GraphQL 端点：https://m1pro-32-512.tailb66df7.ts.net:8443/graphql',
    )

    const localPage = buildAgentPrompt(
      { name: 'Working Plane', workspaceId: 'ws-demo' },
      { origin: 'http://localhost:5173' },
    )
    expect(localPage).not.toContain('服务入口：http://localhost:5173')
    expect(localPage).toContain('WORKING_PLANE_PUBLIC_URL')
    expect(localPage).not.toContain('{{')
  })

  it('builds the English prompt with equivalent rules and placeholders', () => {
    const prompt = buildAgentPrompt(
      { name: 'Working Plane', workspaceId: 'ws-demo' },
      {
        origin: 'http://127.0.0.1:5173',
        publicOrigin: 'https://plane.example.com',
        lang: 'en',
      },
    )
    expect(prompt).toContain('Prompt version: v1.5.0')
    expect(prompt).toContain('Last updated: opencode-agent · 2026-12-28')
    expect(prompt).toContain('Current workspace: Working Plane')
    expect(prompt).toContain('workspaceId: ws-demo')
    expect(prompt).toContain('GraphQL endpoint: https://plane.example.com/graphql')
    expect(prompt).toContain('In-app MCP (Streamable HTTP')
    expect(prompt).not.toContain('{{')
    for (const marker of [
      'EVIDENCE_REQUIRED',
      'INVALID_STATUS_TRANSITION',
      'FORBIDDEN_STATUS_TRANSITION',
      'extensions.allowedTargets',
      'extensions.missingEvidence',
      'review → in_progress',
      'a Human sets completed',
    ]) {
      expect(prompt).toContain(marker)
    }
    // 英文版不包含中文提示词的固定文案（workspace 名称可自带中文，这里使用英文名称）。
    expect(prompt).not.toContain('当前工作区')
    expect(prompt).not.toContain('请按以下规则工作')
  })

  it('falls back to placeholders when workspace is missing', () => {
    const prompt = buildAgentPrompt(null)
    expect(prompt).toContain('当前工作区：Working Plane')
    expect(prompt).toContain('workspaceId：<workspaceId>')
    const english = buildAgentPrompt(null, { lang: 'en' })
    expect(english).toContain('Current workspace: Working Plane')
    expect(english).toContain('workspaceId: <workspaceId>')
    expect(english).not.toContain('{{')
  })
})
