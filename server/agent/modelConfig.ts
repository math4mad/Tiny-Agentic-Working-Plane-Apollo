/**
 * 服务端模型配置加载（config.yml / config.yaml / 旧版 model-config.txt / 环境变量）。
 *
 * 优先级（高 → 低）：
 * 1. 显式 Task.team.modelId 覆盖；
 * 2. 角色环境变量 `WORKING_PLANE_AGENT_MODEL_<ROLE>`；
 * 3. 全局环境变量 `WORKING_PLANE_AGENT_MODEL`；
 * 4. `config.yml` / `config.yaml` 中的 `roles.<role>`；
 * 5. `config.yml` / `config.yaml` 中的 `defaultModel`；
 * 6. 旧版 `model-config.txt` 解析出的默认模型；
 * 7. `server/agent/config.ts` 内置默认模型（opencode-go/deepseek-v4.1-flash）。
 *
 * 查找顺序：
 * `WORKING_PLANE_MODEL_CONFIG` 指定路径 → `WORKING_PLANE_ROOT/config.yml` →
 * `WORKING_PLANE_ROOT/config.yaml` → `WORKING_PLANE_ROOT/model-config.txt` →
 * `process.cwd()/config.yml` → `process.cwd()/config.yaml` → `process.cwd()/model-config.txt`。
 * （未设置 `WORKING_PLANE_ROOT` 时根目录即 `process.cwd()`。）
 *
 * YAML 配置（推荐，示例见仓库根 `config.example.yml`）：
 * ```yaml
 * providers:
 *   local-vllm:
 *     baseUrl: http://127.0.0.1:8000/v1
 *     apiKeyEnv: LOCAL_VLLM_API_KEY
 * models:
 *   flash: { provider: opencode-go, model: deepseek-v4.1-flash }
 *   reviewer-pro: { provider: deepseek, model: deepseek-chat }
 * defaultModel: flash
 * roles:
 *   coding: flash
 *   reviewer: reviewer-pro
 * ```
 * - `providers` 可选：自定义 OpenAI 兼容端点（`baseUrl` + `apiKeyEnv` / `apiKey`），或覆盖内置 provider 的密钥环境变量；
 * - `models` 为模型别名表：值可写 `provider/model` 字符串或 `{ provider, model, baseUrl?, apiKeyEnv?, apiKey? }` 对象；
 * - `defaultModel` 与 `roles`（plan / coding / test / reviewer / research）引用别名或 `provider/model`；
 * - 没有配置文件时使用内置默认模型，或由环境变量覆盖。
 *
 * 旧版 `model-config.txt` 仍兼容：人类可读格式（`model:` / `Key:` / curl URL）与 dotenv 风格。
 *
 * 安全：API Key 只写入服务端进程环境变量或用于本次模型解析，不写入日志、不返回给浏览器。
 * `config.yml` / `config.yaml` / `model-config.txt` 已被 `.gitignore` 忽略，不要提交真实密钥。
 */
import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import type { MastraModelConfig } from '@mastra/core/llm'
import { parse as parseYaml } from 'yaml'
import {
  isAgentRole,
  setConfiguredDefaultModel,
  setConfiguredDefaultProvider,
  setConfiguredModelProviders,
  setConfiguredRoleModels,
  type AgentRole,
} from './config'

/** Mastra 内置模型路由已支持的服务商（base URL → provider / API Key 环境变量）。 */
const PROVIDER_BY_BASE_URL: Record<string, { provider: string; apiKeyEnv: string }> = {
  'https://opencode.ai/inference/go/openai/v1': {
    provider: 'opencode-go',
    apiKeyEnv: 'OPENCODE_API_KEY',
  },
  'https://opencode.ai/inference/openai/v1': {
    provider: 'opencode',
    apiKeyEnv: 'OPENCODE_API_KEY',
  },
}

const ALLOWED_ENV_KEYS =
  /^(?:OPENCODE_API_KEY|DEEPSEEK_API_KEY|OPENAI_API_KEY|WORKING_PLANE_AGENT_[A-Z0-9_]+)$/
const DEFAULT_KEY_ENV = 'OPENCODE_API_KEY'
const MODELS_TIMEOUT_MS = 4000
const CONFIG_FILE_NAMES = ['config.yml', 'config.yaml', 'model-config.txt'] as const

interface ParsedModelConfigFile {
  path: string
  apiKey: string | null
  apiKeyEnv: string | null
  modelDisplayName: string | null
  modelRef: string | null
  modelId: string | null
  baseUrl: string | null
  env: Record<string, string>
}

/** 供启动日志展示的模型配置摘要（不含密钥）。 */
export interface ModelConfigSummary {
  source: 'env' | 'file' | 'default'
  configPath: string | null
  provider: string | null
  model: string | null
  apiKeyEnv: string | null
  detail: string
}

/** 单个模型（别名解析后的结果）。 */
export interface ParsedYamlModel {
  alias: string
  /** `provider/model` 形式的完整模型标识。 */
  ref: string
  provider: string
  model: string
  baseUrl: string | null
  apiKey: string | null
  apiKeyEnv: string | null
}

/** provider 级端点配置（自定义 OpenAI 兼容端点或密钥环境变量）。 */
export interface ModelEndpointOverride {
  baseUrl: string | null
  apiKey: string | null
  apiKeyEnv: string | null
}

/** `config.yml` / `config.yaml` 的解析结果（纯数据，不修改全局状态）。 */
export interface ParsedYamlModelConfig {
  path: string
  models: ParsedYamlModel[]
  defaultModel: string | null
  roles: Partial<Record<AgentRole, string>>
  providers: string[]
  endpoints: Record<string, ModelEndpointOverride>
  warnings: string[]
}

const runtimeEntries = new Map<string, ParsedYamlModel>()
const providerEndpoints = new Map<string, ModelEndpointOverride>()

let initialized = false
const EMPTY_SUMMARY: ModelConfigSummary = {
  source: 'default',
  configPath: null,
  provider: null,
  model: null,
  apiKeyEnv: null,
  detail: 'built-in default model',
}
let summary: ModelConfigSummary = { ...EMPTY_SUMMARY }

function normalizeBaseUrl(value: string): string {
  return value.trim().replace(/\/+$/, '')
}

function trimQuotes(value: string): string {
  const trimmed = value.trim()
  if (
    (trimmed.startsWith('"') && trimmed.endsWith('"')) ||
    (trimmed.startsWith("'") && trimmed.endsWith("'"))
  ) {
    return trimmed.slice(1, -1)
  }
  return trimmed
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function normalizeKey(key: string): string {
  return key.toLowerCase().replace(/[-_\s]+/g, '')
}

function readField(record: Record<string, unknown>, ...names: string[]): unknown {
  const wanted = new Set(names.map(normalizeKey))
  for (const [key, value] of Object.entries(record)) {
    if (wanted.has(normalizeKey(key))) return value
  }
  return undefined
}

function readString(record: Record<string, unknown>, ...names: string[]): string | null {
  const value = readField(record, ...names)
  if (typeof value !== 'string') return null
  const trimmed = value.trim()
  return trimmed.length > 0 ? trimmed : null
}

function splitModelRef(value: string): { provider: string; model: string } | null {
  const trimmed = value.trim()
  const slash = trimmed.indexOf('/')
  if (slash <= 0 || slash === trimmed.length - 1) return null
  const provider = trimmed.slice(0, slash).trim().toLowerCase()
  const model = trimmed.slice(slash + 1).trim()
  if (!/^[a-z0-9][a-z0-9._-]*$/i.test(provider)) return null
  if (model.length === 0 || /\s/.test(model)) return null
  return { provider, model }
}

function normalizeApiKeyEnv(value: string | null, warnings: string[], where: string): string | null {
  if (value === null) return null
  if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(value)) {
    warnings.push(`${where} 的 apiKeyEnv「${value}」不是合法的环境变量名`)
    return null
  }
  return value
}

/**
 * 解析 YAML（也兼容 JSON 语法）多模型配置。
 * 结构错误写入 warnings 并跳过对应条目；YAML 语法错误直接抛出，由 initModelConfig 捕获并回退默认配置。
 */
export function parseModelConfigYaml(text: string, path = 'config.yml'): ParsedYamlModelConfig {
  let root: unknown
  try {
    root = parseYaml(text)
  } catch (error) {
    throw new Error(`YAML 解析失败：${error instanceof Error ? error.message : String(error)}`)
  }
  if (!isRecord(root)) {
    throw new Error('配置文件顶层必须是对象（包含 models / providers / roles 等字段）')
  }

  const warnings: string[] = []
  const models: ParsedYamlModel[] = []
  const byAlias = new Map<string, ParsedYamlModel>()
  const byRef = new Map<string, ParsedYamlModel>()
  const providerConfigs = new Map<string, ModelEndpointOverride>()

  const providersNode = readField(root, 'providers')
  if (providersNode !== undefined && providersNode !== null) {
    if (!isRecord(providersNode)) {
      warnings.push('providers 必须是对象（provider 名称 → baseUrl / apiKeyEnv / apiKey）')
    } else {
      for (const [rawName, rawConfig] of Object.entries(providersNode)) {
        const provider = rawName.trim().toLowerCase()
        if (!/^[a-z0-9][a-z0-9._-]*$/.test(provider)) {
          warnings.push(`providers 中的 provider 名称「${rawName}」不合法`)
          continue
        }
        if (!isRecord(rawConfig)) {
          warnings.push(`providers.${rawName} 必须是对象`)
          continue
        }
        const baseUrl = readString(rawConfig, 'baseUrl', 'baseURL', 'url', 'endpoint')
        providerConfigs.set(provider, {
          baseUrl: baseUrl !== null ? normalizeBaseUrl(baseUrl) : null,
          apiKey: readString(rawConfig, 'apiKey', 'key'),
          apiKeyEnv: normalizeApiKeyEnv(
            readString(rawConfig, 'apiKeyEnv', 'keyEnv', 'apiKeyEnvVar'),
            warnings,
            `providers.${rawName}`,
          ),
        })
      }
    }
  }

  const registerModel = (
    alias: string,
    providerRaw: string,
    modelRaw: string,
    override: Partial<ModelEndpointOverride> = {},
  ): ParsedYamlModel | null => {
    const provider = providerRaw.trim().toLowerCase()
    const model = modelRaw.trim()
    if (!/^[a-z0-9][a-z0-9._-]*$/i.test(provider)) {
      warnings.push(`模型「${alias}」的 provider「${providerRaw}」不合法`)
      return null
    }
    if (model.length === 0 || /\s/.test(model)) {
      warnings.push(`模型「${alias}」的 model 标识非法`)
      return null
    }
    const ref = `${provider}/${model}`
    const existing = byRef.get(ref)
    if (existing !== undefined) {
      byAlias.set(alias, existing)
      return existing
    }
    const providerConfig = providerConfigs.get(provider)
    const entry: ParsedYamlModel = {
      alias,
      ref,
      provider,
      model,
      baseUrl:
        override.baseUrl !== undefined ? override.baseUrl : (providerConfig?.baseUrl ?? null),
      apiKey: override.apiKey !== undefined ? override.apiKey : (providerConfig?.apiKey ?? null),
      apiKeyEnv:
        override.apiKeyEnv !== undefined ? override.apiKeyEnv : (providerConfig?.apiKeyEnv ?? null),
    }
    models.push(entry)
    byAlias.set(alias, entry)
    byRef.set(ref, entry)
    return entry
  }

  const modelsNode = readField(root, 'models')
  if (modelsNode !== undefined && modelsNode !== null) {
    if (!isRecord(modelsNode)) {
      warnings.push('models 必须是对象（别称 → provider/model 或 { provider, model }）')
    } else {
      for (const [rawAlias, rawModel] of Object.entries(modelsNode)) {
        const alias = rawAlias.trim()
        if (alias.length === 0) continue
        if (typeof rawModel === 'string') {
          const split = splitModelRef(rawModel)
          if (split === null) {
            warnings.push(`models.${alias}「${rawModel}」格式应为 provider/model`)
            continue
          }
          registerModel(alias, split.provider, split.model)
          continue
        }
        if (!isRecord(rawModel)) {
          warnings.push(`models.${alias} 必须是字符串或对象`)
          continue
        }
        const override: Partial<ModelEndpointOverride> = {}
        const baseUrl = readString(rawModel, 'baseUrl', 'baseURL', 'url', 'endpoint')
        if (baseUrl !== null) override.baseUrl = normalizeBaseUrl(baseUrl)
        const apiKey = readString(rawModel, 'apiKey', 'key')
        if (apiKey !== null) override.apiKey = apiKey
        const apiKeyEnv = normalizeApiKeyEnv(
          readString(rawModel, 'apiKeyEnv', 'keyEnv', 'apiKeyEnvVar'),
          warnings,
          `models.${alias}`,
        )
        if (apiKeyEnv !== null) override.apiKeyEnv = apiKeyEnv

        const provider = readString(rawModel, 'provider', 'providerId')
        const modelValue = readString(rawModel, 'model', 'id', 'modelId')
        if (modelValue === null) {
          warnings.push(`models.${alias} 缺少 model 字段`)
          continue
        }
        if (provider !== null) {
          registerModel(alias, provider, modelValue, override)
        } else {
          const split = splitModelRef(modelValue)
          if (split === null) {
            warnings.push(`models.${alias} 缺少 provider（或直接写 provider/model）`)
            continue
          }
          registerModel(alias, split.provider, split.model, override)
        }
      }
    }
  }

  const resolveRef = (value: string, where: string): string | null => {
    const trimmed = value.trim()
    const aliasHit = byAlias.get(trimmed)
    if (aliasHit !== undefined) return aliasHit.ref
    const split = splitModelRef(trimmed)
    if (split !== null) {
      const entry = registerModel(trimmed, split.provider, split.model)
      return entry?.ref ?? null
    }
    warnings.push(`${where} 引用了未知模型「${trimmed}」：请在 models 中定义别名或使用 provider/model`)
    return null
  }

  let defaultModel: string | null = null
  const defaultRaw = readString(root, 'defaultModel', 'default', 'model')
  if (defaultRaw !== null) {
    defaultModel = resolveRef(defaultRaw, 'defaultModel')
  } else if (models.length > 0) {
    // 未写 defaultModel 时取 models 中第一个声明的模型
    defaultModel = models[0].ref
  }

  const roles: Partial<Record<AgentRole, string>> = {}
  const rolesNode = readField(root, 'roles')
  if (rolesNode !== undefined && rolesNode !== null) {
    if (!isRecord(rolesNode)) {
      warnings.push('roles 必须是对象（角色 → 模型别名或 provider/model）')
    } else {
      for (const [rawRole, rawValue] of Object.entries(rolesNode)) {
        const roleName = rawRole.trim().toLowerCase()
        if (!isAgentRole(roleName)) {
          warnings.push(`roles.${rawRole} 不是已知角色（可用：plan / coding / test / reviewer / research）`)
          continue
        }
        if (typeof rawValue !== 'string') {
          warnings.push(`roles.${rawRole} 必须是模型别名或 provider/model 字符串`)
          continue
        }
        const ref = resolveRef(rawValue, `roles.${rawRole}`)
        if (ref !== null) roles[roleName] = ref
      }
    }
  }

  const providers = new Set<string>()
  for (const provider of providerConfigs.keys()) providers.add(provider)
  for (const entry of models) providers.add(entry.provider)
  if (defaultModel !== null) {
    const split = splitModelRef(defaultModel)
    if (split !== null) providers.add(split.provider)
  }

  return {
    path,
    models,
    defaultModel,
    roles,
    providers: [...providers].sort(),
    endpoints: Object.fromEntries(providerConfigs.entries()),
    warnings,
  }
}

/** 通过 OpenAI 兼容的 `/models` 接口把展示名解析为模型 id。 */
async function resolveModelIdFromApi(
  baseUrl: string,
  apiKey: string | null,
  displayName: string,
): Promise<string | null> {
  if (apiKey === null || apiKey.length === 0) return null
  try {
    const response = await fetch(`${baseUrl}/models`, {
      headers: { Authorization: `Bearer ${apiKey}`, Accept: 'application/json' },
      signal: AbortSignal.timeout(MODELS_TIMEOUT_MS),
    })
    if (!response.ok) return null
    const payload: unknown = await response.json()
    if (typeof payload !== 'object' || payload === null) return null
    const data = (payload as { data?: unknown }).data
    if (!Array.isArray(data)) return null
    const target = displayName.trim().toLowerCase()
    for (const item of data) {
      if (typeof item !== 'object' || item === null) continue
      const entry = item as Record<string, unknown>
      if (typeof entry.id !== 'string') continue
      const id = entry.id
      if (typeof entry.name === 'string' && entry.name.trim().toLowerCase() === target) {
        return id
      }
      if (id.trim().toLowerCase() === target) return id
    }
    return null
  } catch {
    return null
  }
}

function parseModelConfigFile(path: string): ParsedModelConfigFile | null {
  if (!existsSync(path)) return null
  const text = readFileSync(path, 'utf8')
  let apiKey: string | null = null
  let modelDisplayName: string | null = null
  let modelRef: string | null = null
  let modelId: string | null = null
  let baseUrl: string | null = null
  const env: Record<string, string> = {}

  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim()
    if (line.length === 0 || line.startsWith('#')) continue

    // dotenv 风格：KEY=VALUE（只接受已知安全的环境变量名）。
    const envLine = /^([A-Z][A-Z0-9_]+)\s*=\s*(.+)$/.exec(line)
    if (envLine !== null) {
      if (ALLOWED_ENV_KEYS.test(envLine[1])) {
        const value = trimQuotes(envLine[2])
        if (value.length > 0) env[envLine[1]] = value
      }
      continue
    }

    // 跳过 curl 请求行 / 请求头 / 请求体；URL 与 model id 在下面从全文提取。
    if (line.startsWith('curl ') || line.startsWith('-H ') || line.startsWith('-d ')) continue

    const kv = /^([A-Za-z][A-Za-z0-9 _-]*?)\s*:\s*(.+)$/.exec(line)
    if (kv === null) continue
    const key = kv[1].trim().toLowerCase().replace(/[\s_-]+/g, ' ')
    const value = trimQuotes(kv[2])
    if (value.length === 0) continue
    if (key === 'model') {
      if (/^[A-Za-z0-9._-]+\/[A-Za-z0-9._:-]+$/.test(value)) modelRef = value
      else modelDisplayName = value
    } else if (key === 'model id' || key === 'modelid') {
      modelId = value
    } else if (
      key === 'key' ||
      key === 'api key' ||
      key === 'apikey' ||
      key === 'opencode api key' ||
      key === 'deepseek api key' ||
      key === 'openai api key'
    ) {
      apiKey = value
    } else if (key === 'base url' || key === 'baseurl' || key === 'endpoint' || key === 'url') {
      baseUrl = normalizeBaseUrl(value)
    }
  }

  // 从 curl 示例中提取 base URL（去掉 /chat/completions 后缀）。
  if (baseUrl === null) {
    const urlMatch = /https?:\/\/[^\s"'\\]+/.exec(text)
    if (urlMatch !== null) {
      let url = urlMatch[0].replace(/[.,;]+$/, '')
      if (url.endsWith('/chat/completions')) {
        url = url.slice(0, -'/chat/completions'.length)
      }
      baseUrl = normalizeBaseUrl(url)
    }
  }

  // 从 JSON 示例中提取显式 model id（忽略 <model-id> 这类占位符）。
  if (modelId === null && modelRef === null) {
    const modelJson = /"model"\s*:\s*"([^"]+)"/.exec(text)
    if (
      modelJson !== null &&
      modelJson[1].length > 0 &&
      !modelJson[1].startsWith('<') &&
      !modelJson[1].includes('{')
    ) {
      modelId = modelJson[1]
    }
  }

  // 从 `Authorization: Bearer $OPENCODE_API_KEY` 中提取 Key 的环境变量名。
  let apiKeyEnv: string | null = null
  const envRef = /Bearer\s+\$\{?([A-Z][A-Z0-9_]+)\}?/.exec(text)
  if (envRef !== null) apiKeyEnv = envRef[1]

  return {
    path,
    apiKey,
    apiKeyEnv,
    modelDisplayName,
    modelRef,
    modelId,
    baseUrl,
    env,
  }
}

/** 从 legacy model-config.txt 解析并应用默认模型，返回摘要（不修改全局配置状态，只负责计算）。 */
async function resolveLegacyModelConfig(
  parsed: ParsedModelConfigFile,
): Promise<{ modelRef: string | null; provider: string | null; apiKeyEnv: string | null }> {
  const baseUrl = parsed.baseUrl !== null ? normalizeBaseUrl(parsed.baseUrl) : null
  const providerDef = baseUrl !== null ? PROVIDER_BY_BASE_URL[baseUrl] : undefined
  const provider = providerDef?.provider ?? null
  const apiKeyEnv = parsed.apiKeyEnv ?? providerDef?.apiKeyEnv ?? DEFAULT_KEY_ENV

  if (parsed.apiKey !== null && parsed.apiKey.length > 0 && !process.env[apiKeyEnv]?.trim()) {
    process.env[apiKeyEnv] = parsed.apiKey
  }

  let modelRef: string | null = null
  if (parsed.modelRef !== null) {
    modelRef = parsed.modelRef
  } else {
    let modelId = parsed.modelId
    if (modelId === null && parsed.modelDisplayName !== null && baseUrl !== null) {
      modelId = await resolveModelIdFromApi(
        baseUrl,
        process.env[apiKeyEnv]?.trim() || parsed.apiKey,
        parsed.modelDisplayName,
      )
    }
    if (modelId !== null && modelId.length > 0) {
      if (modelId.includes('/')) modelRef = modelId
      else if (provider !== null) modelRef = `${provider}/${modelId}`
    }
  }
  return { modelRef, provider, apiKeyEnv }
}

function locateModelConfigFile(): { path: string; kind: 'yaml' | 'legacy' } | null {
  const explicit = process.env.WORKING_PLANE_MODEL_CONFIG?.trim()
  if (explicit !== undefined && explicit.length > 0) {
    const path = resolve(explicit)
    if (!existsSync(path)) return null
    return { path, kind: path.toLowerCase().endsWith('.txt') ? 'legacy' : 'yaml' }
  }
  const envRoot = process.env.WORKING_PLANE_ROOT?.trim()
  const roots = [envRoot && envRoot.length > 0 ? resolve(envRoot) : null, resolve(process.cwd())].filter(
    (root, index, all): root is string => root !== null && all.indexOf(root) === index,
  )
  for (const root of roots) {
    for (const name of CONFIG_FILE_NAMES) {
      const path = resolve(root, name)
      if (existsSync(path)) {
        return { path, kind: name.endsWith('.txt') ? 'legacy' : 'yaml' }
      }
    }
  }
  return null
}

function resetConfiguredState(): void {
  runtimeEntries.clear()
  providerEndpoints.clear()
  setConfiguredDefaultModel(null)
  setConfiguredDefaultProvider(null)
  setConfiguredRoleModels({})
  setConfiguredModelProviders([])
  summary = { ...EMPTY_SUMMARY }
}

function applyYamlModelConfig(parsed: ParsedYamlModelConfig): void {
  const providers = new Set<string>(parsed.providers)
  // provider 级端点：用于 models 未列出、但 Task.team 直接引用了该 provider 下模型的场景
  for (const [provider, endpoint] of Object.entries(parsed.endpoints)) {
    providerEndpoints.set(provider, endpoint)
    providers.add(provider)
  }
  for (const entry of parsed.models) {
    runtimeEntries.set(entry.ref, entry)
    providers.add(entry.provider)
    if (entry.apiKey !== null && entry.apiKeyEnv !== null && !process.env[entry.apiKeyEnv]?.trim()) {
      process.env[entry.apiKeyEnv] = entry.apiKey
    }
  }
  if (parsed.defaultModel !== null) {
    const split = splitModelRef(parsed.defaultModel)
    if (split !== null) providers.add(split.provider)
  }
  setConfiguredModelProviders([...providers])
  setConfiguredRoleModels(parsed.roles)
  if (parsed.defaultModel !== null) {
    setConfiguredDefaultModel(parsed.defaultModel)
    const slash = parsed.defaultModel.indexOf('/')
    if (slash > 0) setConfiguredDefaultProvider(parsed.defaultModel.slice(0, slash).toLowerCase())
  }
}

async function loadModelConfig(): Promise<void> {
  resetConfiguredState()

  const located = locateModelConfigFile()
  const root = process.env.WORKING_PLANE_ROOT?.trim() || process.cwd()
  const configPath = located?.path ?? resolve(root, 'config.yml')

  if (located === null) {
    const envModel = process.env.WORKING_PLANE_AGENT_MODEL?.trim()
    summary = envModel
      ? {
          source: 'env',
          configPath: null,
          provider: envModel.includes('/')
            ? envModel.slice(0, envModel.indexOf('/'))
            : envModel.includes(':')
              ? envModel.slice(0, envModel.indexOf(':'))
              : null,
          model: envModel,
          apiKeyEnv: null,
          detail: `WORKING_PLANE_AGENT_MODEL=${envModel}`,
        }
      : {
          source: 'default',
          configPath,
          provider: null,
          model: null,
          apiKeyEnv: null,
          detail: `no model config file at ${configPath} (also checked config.yaml / model-config.txt); using built-in default`,
        }
    return
  }

  if (located.kind === 'yaml') {
    let parsed: ParsedYamlModelConfig
    try {
      const text = readFileSync(located.path, 'utf8')
      parsed = parseModelConfigYaml(text, located.path)
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      console.warn(`[model-config] 忽略 ${located.path}：${message}；回退到内置默认模型`)
      summary = {
        source: 'default',
        configPath: located.path,
        provider: null,
        model: null,
        apiKeyEnv: null,
        detail: `${located.path} 解析失败（${message}），回退到内置默认模型`,
      }
      return
    }
    for (const warning of parsed.warnings) {
      console.warn(`[model-config] ${located.path}: ${warning}`)
    }
    applyYamlModelConfig(parsed)
    const envModel = process.env.WORKING_PLANE_AGENT_MODEL?.trim()

    if (envModel !== undefined && envModel.length > 0) {
      const slash = envModel.indexOf('/')
      summary = {
        source: 'env',
        configPath: located.path,
        provider: slash > 0 ? envModel.slice(0, slash) : null,
        model: envModel,
        apiKeyEnv: null,
        detail: `WORKING_PLANE_AGENT_MODEL=${envModel}（覆盖 ${located.path} 中的默认模型）`,
      }
      return
    }

    const ref = parsed.defaultModel
    if (ref !== null) {
      const slash = ref.indexOf('/')
      const roleSummary = Object.entries(parsed.roles)
        .map(([role, model]) => `${role}=${model}`)
        .join(', ')
      summary = {
        source: 'file',
        configPath: located.path,
        provider: slash > 0 ? ref.slice(0, slash) : null,
        model: ref,
        apiKeyEnv: null,
        detail: `${located.path} → ${ref}${roleSummary.length > 0 ? `; roles: ${roleSummary}` : ''}${parsed.models.length > 1 ? `; ${parsed.models.length} models` : ''}`,
      }
      return
    }

    summary = {
      source: 'default',
      configPath: located.path,
      provider: null,
      model: null,
      apiKeyEnv: null,
      detail: `parsed ${located.path} but no defaultModel resolved; using built-in default`,
    }
    return
  }

  // legacy model-config.txt
  const parsed = parseModelConfigFile(located.path)
  if (parsed === null) {
    summary = {
      source: 'default',
      configPath: located.path,
      provider: null,
      model: null,
      apiKeyEnv: null,
      detail: `no model config file at ${located.path}; using built-in default`,
    }
    return
  }
  for (const [name, value] of Object.entries(parsed.env)) {
    if (!process.env[name]?.trim()) process.env[name] = value
  }
  const legacy = await resolveLegacyModelConfig(parsed)

  if (legacy.modelRef !== null) {
    const slash = legacy.modelRef.indexOf('/')
    setConfiguredDefaultModel(legacy.modelRef)
    if (slash > 0) setConfiguredDefaultProvider(legacy.modelRef.slice(0, slash))
    setConfiguredModelProviders([
      ...(slash > 0 ? [legacy.modelRef.slice(0, slash)] : []),
      ...(legacy.provider !== null ? [legacy.provider] : []),
    ])
  }

  const envModel = process.env.WORKING_PLANE_AGENT_MODEL?.trim()
  if (envModel !== undefined && envModel.length > 0) {
    const slash = envModel.indexOf('/')
    summary = {
      source: 'env',
      configPath: parsed.path,
      provider: slash > 0 ? envModel.slice(0, slash) : null,
      model: envModel,
      apiKeyEnv: null,
      detail: `WORKING_PLANE_AGENT_MODEL=${envModel}`,
    }
    return
  }

  if (legacy.modelRef !== null) {
    const slash = legacy.modelRef.indexOf('/')
    summary = {
      source: 'file',
      configPath: parsed.path,
      provider: slash > 0 ? legacy.modelRef.slice(0, slash) : legacy.provider,
      model: legacy.modelRef,
      apiKeyEnv: legacy.apiKeyEnv,
      detail: `${parsed.path} → ${legacy.modelRef} (API key env: ${legacy.apiKeyEnv})`,
    }
    return
  }

  summary = {
    source: 'default',
    configPath: parsed.path,
    provider: legacy.provider,
    model: null,
    apiKeyEnv: legacy.apiKeyEnv,
    detail: `parsed ${parsed.path} but could not resolve model id; using built-in default`,
  }
}

/**
 * 启动时加载模型配置（幂等；在服务开始监听前调用）。
 * 找不到文件或 YAML 解析失败时回退到内置默认模型 / 环境变量，不阻断服务启动。
 */
export async function initModelConfig(): Promise<void> {
  if (initialized) return
  initialized = true
  await loadModelConfig()
}

/**
 * 解析某个 `provider/model` 在运行时交给 Mastra 的模型配置：
 * - 自定义了 `baseUrl` 的 provider / 模型 → OpenAI 兼容配置对象 `{ id, url, apiKey }`；
 * - 仅指定了 `apiKeyEnv` / `apiKey` 的模型 → `{ id, apiKey }`（未提供密钥时保持字符串，由 Mastra 报缺失密钥）；
 * - 其他 → 原字符串 `provider/model`（Mastra 内置 provider 路由）。
 */
export function resolveModelRuntimeConfig(modelRef: string): MastraModelConfig {
  const entry = runtimeEntries.get(modelRef)
  const slash = modelRef.indexOf('/')
  const provider = slash > 0 ? modelRef.slice(0, slash).toLowerCase() : null
  const endpoint: ModelEndpointOverride | null =
    entry !== undefined
      ? { baseUrl: entry.baseUrl, apiKey: entry.apiKey, apiKeyEnv: entry.apiKeyEnv }
      : provider !== null
        ? (providerEndpoints.get(provider) ?? null)
        : null
  if (endpoint === null) return modelRef
  const key =
    endpoint.apiKey ??
    (endpoint.apiKeyEnv !== null ? (process.env[endpoint.apiKeyEnv]?.trim() ?? null) : null)
  if (endpoint.baseUrl !== null) {
    return {
      id: modelRef as `${string}/${string}`,
      url: endpoint.baseUrl,
      apiKey: key ?? 'not-needed',
    }
  }
  if (key !== null && key.length > 0) {
    return { id: modelRef as `${string}/${string}`, apiKey: key }
  }
  return modelRef
}

/** 读取模型配置摘要（供启动日志使用；不含任何密钥）。 */
export function getModelConfigSummary(): ModelConfigSummary {
  return summary
}

/** 仅测试使用：重置已加载状态与全局模型配置，便于用临时配置文件多次初始化。 */
export function resetModelConfigForTests(): void {
  initialized = false
  resetConfiguredState()
}
