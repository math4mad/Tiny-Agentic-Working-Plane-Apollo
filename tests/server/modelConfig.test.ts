/**
 * 多模型配置（config.yml / config.yaml）解析、角色模型解析、provider 校验与运行时模型解析测试。
 */
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  getModelConfigSummary,
  initModelConfig,
  parseModelConfigYaml,
  resetModelConfigForTests,
  resolveModelRuntimeConfig,
} from '../../server/agent/modelConfig'
import { resolveAgentModel } from '../../server/agent/config'
import { getAllowedModelProviders, validateTeamModelId } from '../../server/agent/team'

const ENV_KEYS = [
  'WORKING_PLANE_ROOT',
  'WORKING_PLANE_MODEL_CONFIG',
  'WORKING_PLANE_AGENT_MODEL',
  'WORKING_PLANE_AGENT_MODEL_PLAN',
  'WORKING_PLANE_AGENT_MODEL_CODING',
  'WORKING_PLANE_AGENT_MODEL_TEST',
  'WORKING_PLANE_AGENT_MODEL_REVIEWER',
  'WORKING_PLANE_AGENT_MODEL_RESEARCH',
  'WORKING_PLANE_AGENT_DEFAULT_PROVIDER',
  'TEST_WP_API_KEY',
] as const

let tempDir: string | null = null

function makeTempDir(): string {
  tempDir = mkdtempSync(join(tmpdir(), 'wp-model-config-test-'))
  return tempDir
}

function writeConfig(name: string, content: string): void {
  const dir = tempDir ?? makeTempDir()
  writeFileSync(join(dir, name), content, 'utf8')
}

beforeEach(() => {
  for (const key of ENV_KEYS) delete process.env[key]
  resetModelConfigForTests()
})

afterEach(() => {
  for (const key of ENV_KEYS) delete process.env[key]
  resetModelConfigForTests()
  if (tempDir !== null) {
    rmSync(tempDir, { recursive: true, force: true })
    tempDir = null
  }
})

const MULTI_MODEL_YAML = `
providers:
  local-vllm:
    baseUrl: http://127.0.0.1:8000/v1/
    apiKey: unit-test-secret
    apiKeyEnv: TEST_WP_API_KEY
  deepseek:
    apiKeyEnv: DEEPSEEK_API_KEY

models:
  flash:
    provider: opencode-go
    model: deepseek-v4.1-flash
  coder: local-vllm/qwen2.5-coder-32b-instruct
  reviewer-pro:
    provider: deepseek
    model: deepseek-chat

defaultModel: flash

roles:
  coding: coder
  reviewer: reviewer-pro
`

describe('parseModelConfigYaml', () => {
  it('parses providers, model aliases, defaultModel and role overrides', () => {
    const parsed = parseModelConfigYaml(MULTI_MODEL_YAML, 'config.yml')
    expect(parsed.warnings).toEqual([])
    expect(parsed.defaultModel).toBe('opencode-go/deepseek-v4.1-flash')
    expect(parsed.roles).toEqual({
      coding: 'local-vllm/qwen2.5-coder-32b-instruct',
      reviewer: 'deepseek/deepseek-chat',
    })
    expect(parsed.models.map((model) => model.ref)).toEqual([
      'opencode-go/deepseek-v4.1-flash',
      'local-vllm/qwen2.5-coder-32b-instruct',
      'deepseek/deepseek-chat',
    ])
    expect(parsed.providers).toEqual(['deepseek', 'local-vllm', 'opencode-go'])
    expect(parsed.endpoints['local-vllm']).toEqual({
      baseUrl: 'http://127.0.0.1:8000/v1',
      apiKey: 'unit-test-secret',
      apiKeyEnv: 'TEST_WP_API_KEY',
    })
  })

  it('supports shorthand refs, first-model default and warns on bad entries', () => {
    const parsed = parseModelConfigYaml(`
models:
  fast: opencode-go/deepseek-v4.1-flash-fast
  broken: not-a-ref
roles:
  coding: fast
  reviewer: missing-alias
  unknown-role: fast
`)
    expect(parsed.defaultModel).toBe('opencode-go/deepseek-v4.1-flash-fast')
    expect(parsed.roles).toEqual({ coding: 'opencode-go/deepseek-v4.1-flash-fast' })
    expect(parsed.warnings.join('\n')).toMatch(/models\.broken/)
    expect(parsed.warnings.join('\n')).toMatch(/roles\.reviewer/)
    expect(parsed.warnings.join('\n')).toMatch(/roles\.unknown-role/)
  })

  it('throws on invalid YAML or non-object root so init can fail safely', () => {
    expect(() => parseModelConfigYaml('models: [')).toThrow(/YAML 解析失败/)
    expect(() => parseModelConfigYaml('- a\n- b\n')).toThrow(/顶层必须是对象/)
  })
})

describe('initModelConfig with YAML config', () => {
  it('applies role models, allowed providers and custom OpenAI-compatible endpoints', async () => {
    makeTempDir()
    writeConfig('config.yml', MULTI_MODEL_YAML)
    process.env.WORKING_PLANE_ROOT = tempDir!
    await initModelConfig()

    expect(resolveAgentModel('plan')).toBe('opencode-go/deepseek-v4.1-flash')
    expect(resolveAgentModel('coding')).toBe('local-vllm/qwen2.5-coder-32b-instruct')
    expect(resolveAgentModel('reviewer')).toBe('deepseek/deepseek-chat')
    expect(resolveAgentModel('test')).toBe('opencode-go/deepseek-v4.1-flash')

    // YAML provider 进入可用 provider 集合，Task.team.modelId 可用该 provider
    const allowed = getAllowedModelProviders()
    expect(allowed.has('local-vllm')).toBe(true)
    expect(allowed.has('deepseek')).toBe(true)
    expect(validateTeamModelId('local-vllm/other-model')).toBe('local-vllm/other-model')

    // 自定义端点解析为 OpenAI 兼容配置对象；环境变量未设置时使用文件中的 apiKey
    expect(resolveModelRuntimeConfig('local-vllm/qwen2.5-coder-32b-instruct')).toEqual({
      id: 'local-vllm/qwen2.5-coder-32b-instruct',
      url: 'http://127.0.0.1:8000/v1',
      apiKey: 'unit-test-secret',
    })
    expect(process.env.TEST_WP_API_KEY).toBe('unit-test-secret')
    // 未显式列为 models、但属于同一自定义 provider 的模型也继承 provider 端点
    expect(resolveModelRuntimeConfig('local-vllm/another-model')).toEqual({
      id: 'local-vllm/another-model',
      url: 'http://127.0.0.1:8000/v1',
      apiKey: 'unit-test-secret',
    })
    // 内置 provider 且无显式密钥时保持字符串，由 Mastra 内置路由读取标准环境变量
    expect(resolveModelRuntimeConfig('opencode-go/deepseek-v4.1-flash')).toBe(
      'opencode-go/deepseek-v4.1-flash',
    )

    // 启动摘要不泄露密钥
    const summary = getModelConfigSummary()
    expect(summary.source).toBe('file')
    expect(summary.model).toBe('opencode-go/deepseek-v4.1-flash')
    expect(summary.detail).not.toContain('unit-test-secret')
    expect(summary.detail).toContain('roles: coding=local-vllm/qwen2.5-coder-32b-instruct')
  })

  it('discovers config.yaml when config.yml is absent', async () => {
    makeTempDir()
    writeConfig(
      'config.yaml',
      `
models:
  only: opencode-go/other-model
roles:
  plan: only
`,
    )
    process.env.WORKING_PLANE_ROOT = tempDir!
    await initModelConfig()

    expect(getModelConfigSummary().configPath).toBe(join(tempDir!, 'config.yaml'))
    expect(resolveAgentModel('plan')).toBe('opencode-go/other-model')
    expect(resolveAgentModel('coding')).toBe('opencode-go/other-model')
  })

  it('keeps environment variables higher priority than YAML roles and default', async () => {
    makeTempDir()
    writeConfig('config.yml', MULTI_MODEL_YAML)
    process.env.WORKING_PLANE_ROOT = tempDir!
    await initModelConfig()

    process.env.WORKING_PLANE_AGENT_MODEL_CODING = 'openai/gpt-from-role-env'
    expect(resolveAgentModel('coding')).toBe('openai/gpt-from-role-env')
    // 未设置角色环境变量时仍读 YAML roles
    expect(resolveAgentModel('reviewer')).toBe('deepseek/deepseek-chat')

    process.env.WORKING_PLANE_AGENT_MODEL = 'openai/gpt-from-global-env'
    expect(resolveAgentModel('reviewer')).toBe('openai/gpt-from-global-env')
    expect(getModelConfigSummary().source).toBe('file')
  })

  it('falls back to built-in defaults when YAML is invalid without crashing startup', async () => {
    makeTempDir()
    writeConfig('config.yml', 'models: [')
    process.env.WORKING_PLANE_ROOT = tempDir!
    await initModelConfig()

    const summary = getModelConfigSummary()
    expect(summary.source).toBe('default')
    expect(summary.detail).toContain('解析失败')
    expect(resolveAgentModel('plan')).toBe('opencode-go/deepseek-v4.1-flash')
  })

  it('still supports legacy model-config.txt when no YAML file exists', async () => {
    makeTempDir()
    writeConfig('model-config.txt', 'model: opencode-go/deepseek-v4.1-flash\n')
    process.env.WORKING_PLANE_ROOT = tempDir!
    await initModelConfig()

    const summary = getModelConfigSummary()
    expect(summary.source).toBe('file')
    expect(summary.model).toBe('opencode-go/deepseek-v4.1-flash')
    expect(resolveAgentModel('plan')).toBe('opencode-go/deepseek-v4.1-flash')
  })
})
