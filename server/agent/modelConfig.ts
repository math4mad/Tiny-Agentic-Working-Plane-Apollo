/**
 * 服务端模型配置加载（model-config.txt / 环境变量）。
 *
 * 优先级（高 → 低）：
 * 1. 显式 Task.team.modelId 覆盖；
 * 2. 角色环境变量 `WORKING_PLANE_AGENT_MODEL_<ROLE>`；
 * 3. 全局环境变量 `WORKING_PLANE_AGENT_MODEL`；
 * 4. 本模块从 `model-config.txt` 解析出的默认模型；
 * 5. `server/agent/config.ts` 内置默认模型（opencode-go/deepseek-v4.1-flash）。
 *
 * `model-config.txt` 查找顺序：`WORKING_PLANE_MODEL_CONFIG` 指定路径 →
 * `WORKING_PLANE_ROOT/model-config.txt` → `process.cwd()/model-config.txt`。
 * 支持两种写法：
 * - 人类可读格式（当前仓库使用的格式）：
 *     model: DeepSeek V4.1 Flash 1214
 *     Key:   oc_sk_...
 *     curl ... https://opencode.ai/inference/go/openai/v1/chat/completions ...
 *   模型展示名会通过 `${baseUrl}/models` 解析为模型 id；
 * - dotenv 风格：`OPENCODE_API_KEY=...`、`WORKING_PLANE_AGENT_MODEL=opencode-go/deepseek-v4.1-flash`。
 *
 * 安全：API Key 只写入服务端进程环境变量，不写入日志、不返回给浏览器。
 */
import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { setConfiguredDefaultModel, setConfiguredDefaultProvider } from './config'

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

let initialized = false
let summary: ModelConfigSummary = {
  source: 'default',
  configPath: null,
  provider: null,
  model: null,
  apiKeyEnv: null,
  detail: 'built-in default model',
}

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

/** 启动时加载模型配置（幂等；在服务开始监听前调用）。 */
export async function initModelConfig(): Promise<void> {
  if (initialized) return
  initialized = true

  const explicitConfig = process.env.WORKING_PLANE_MODEL_CONFIG?.trim()
  const configPath =
    explicitConfig !== undefined && explicitConfig.length > 0
      ? resolve(explicitConfig)
      : resolve(
          process.env.WORKING_PLANE_ROOT?.trim() || process.cwd(),
          'model-config.txt',
        )
  const parsed = parseModelConfigFile(configPath)

  if (parsed !== null) {
    for (const [name, value] of Object.entries(parsed.env)) {
      if (!process.env[name]?.trim()) process.env[name] = value
    }
  }

  // 显式环境变量优先：已设置全局模型时不再用文件里的展示名覆盖。
  const envModel = process.env.WORKING_PLANE_AGENT_MODEL?.trim()
  if (envModel !== undefined && envModel.length > 0) {
    const slash = envModel.indexOf('/')
    summary = {
      source: 'env',
      configPath: parsed?.path ?? null,
      provider: slash > 0 ? envModel.slice(0, slash) : null,
      model: envModel,
      apiKeyEnv: null,
      detail: `WORKING_PLANE_AGENT_MODEL=${envModel}`,
    }
    return
  }

  if (parsed === null) {
    summary = {
      source: 'default',
      configPath,
      provider: null,
      model: null,
      apiKeyEnv: null,
      detail: `no model config file at ${configPath}; using built-in default`,
    }
    return
  }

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

  if (modelRef !== null) {
    setConfiguredDefaultModel(modelRef)
    const slash = modelRef.indexOf('/')
    if (slash > 0) setConfiguredDefaultProvider(modelRef.slice(0, slash))
    summary = {
      source: 'file',
      configPath: parsed.path,
      provider: slash > 0 ? modelRef.slice(0, slash) : provider,
      model: modelRef,
      apiKeyEnv,
      detail: `${parsed.path} → ${modelRef} (API key env: ${apiKeyEnv})`,
    }
    return
  }

  summary = {
    source: 'default',
    configPath: parsed.path,
    provider,
    model: null,
    apiKeyEnv,
    detail: `parsed ${parsed.path} but could not resolve model id; using built-in default`,
  }
}

/** 读取模型配置摘要（供启动日志使用；不含任何密钥）。 */
export function getModelConfigSummary(): ModelConfigSummary {
  return summary
}
