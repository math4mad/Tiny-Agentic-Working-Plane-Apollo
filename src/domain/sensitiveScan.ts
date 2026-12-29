/**
 * Plane P2-6a：敏感数据只读扫描领域规则（Argus 式轻量 MVP）。
 *
 * - 仅做模式匹配与脱敏预览，不保存/不返回原始敏感值；
 * - 支持规则级 allowlist 与值哈希忽略（允许误报抑制而不保存原文）；
 * - 覆盖密钥/Token/私钥、常见 key=value 凭证、邮箱/手机号/银行卡（Luhn 校验）。
 */
export type SensitiveCategory = 'secret' | 'private_key' | 'pii' | 'financial'
export type SensitiveSeverity = 'high' | 'medium' | 'low'

export interface SensitiveRule {
  id: string
  category: SensitiveCategory
  severity: SensitiveSeverity
  description: string
  pattern: RegExp
  /** 可选校验器（如 Luhn）；返回 false 则跳过匹配。 */
  validate?: (value: string) => boolean
}

export interface SensitiveScanSource {
  sourceKind: string
  sourceId: string
  field: string
  text: string
}

export interface SensitiveFinding {
  id: string
  ruleId: string
  category: SensitiveCategory
  severity: SensitiveSeverity
  description: string
  sourceKind: string
  sourceId: string
  field: string
  line: number
  redactedPreview: string
  valueHash: string
}

export interface SensitiveScanAllowlist {
  ruleIds: string[]
  valueHashes: string[]
}

export const DEFAULT_SENSITIVE_SCAN_ALLOWLIST: SensitiveScanAllowlist = {
  ruleIds: [],
  valueHashes: [],
}

export function luhnValid(raw: string): boolean {
  const digits = raw.replace(/[^0-9]/g, '')
  if (digits.length < 13 || digits.length > 19) return false
  let sum = 0
  let double = false
  for (let i = digits.length - 1; i >= 0; i -= 1) {
    let n = Number.parseInt(digits[i], 10)
    if (double) {
      n *= 2
      if (n > 9) n -= 9
    }
    sum += n
    double = !double
  }
  return sum % 10 === 0
}

const RULES: readonly SensitiveRule[] = [
  {
    id: 'wp_agent_token',
    category: 'secret',
    severity: 'high',
    description: 'Working Plane Agent Token',
    pattern: /\bwp_agent_[A-Za-z0-9_-]{12,}\b/g,
  },
  {
    id: 'webhook_secret',
    category: 'secret',
    severity: 'high',
    description: 'Webhook secret (whsec_)',
    pattern: /\bwhsec_[A-Za-z0-9_-]{8,}\b/g,
  },
  {
    id: 'openai_style_key',
    category: 'secret',
    severity: 'high',
    description: 'API key (sk- style)',
    pattern: /\bsk-[A-Za-z0-9_-]{20,}\b/g,
  },
  {
    id: 'aws_access_key',
    category: 'secret',
    severity: 'high',
    description: 'AWS Access Key ID',
    pattern: /\bAKIA[0-9A-Z]{16}\b/g,
  },
  {
    id: 'github_token',
    category: 'secret',
    severity: 'high',
    description: 'GitHub Token',
    pattern: /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{20,}\b/g,
  },
  {
    id: 'private_key',
    category: 'private_key',
    severity: 'high',
    description: 'PEM 私钥块',
    pattern: /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g,
  },
  {
    id: 'bearer_token',
    category: 'secret',
    severity: 'high',
    description: 'Bearer Token',
    pattern: /\bBearer\s+[A-Za-z0-9._~+/=-]{12,}/g,
  },
  {
    id: 'credential_assignment',
    category: 'secret',
    severity: 'medium',
    description: 'password / secret / token / apiKey 赋值',
    pattern:
      /\b(?:password|passwd|secret|token|api[_-]?key|authorization|cookie)\s*[:=]\s*(?:"[^"\n]{4,}"|'[^'\n]{4,}'|[^\s,;]{4,})/gi,
  },
  {
    id: 'email',
    category: 'pii',
    severity: 'medium',
    description: '电子邮箱',
    pattern: /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g,
  },
  {
    id: 'phone',
    category: 'pii',
    severity: 'low',
    description: '手机号（宽松匹配）',
    pattern: /(?<!\d)(?:\+?86[- ]?)?1[3-9]\d{9}(?!\d)/g,
  },
  {
    id: 'credit_card',
    category: 'financial',
    severity: 'high',
    description: '银行卡号（Luhn 校验）',
    pattern: /\b(?:\d[ -]*?){13,19}\b/g,
    validate: luhnValid,
  },
]

export function listSensitiveRules(): Array<Pick<SensitiveRule, 'id' | 'category' | 'severity' | 'description'>> {
  return RULES.map((rule) => ({
    id: rule.id,
    category: rule.category,
    severity: rule.severity,
    description: rule.description,
  }))
}

function fnv1aHash(value: string): string {
  let hash = 0x811c9dc5
  for (let i = 0; i < value.length; i += 1) {
    hash ^= value.charCodeAt(i)
    hash = Math.imul(hash, 0x01000193) >>> 0
  }
  return `fnv1a-${hash.toString(16).padStart(8, '0')}`
}

/** 生成脱敏预览：保留少量首尾字符，其余掩码；短值完全掩码。 */
export function maskSensitivePreview(value: string): string {
  const normalized = value.replace(/\s+/g, ' ').trim()
  if (normalized.length <= 4) return '[REDACTED]'
  if (normalized.length <= 10) return `${normalized.slice(0, 1)}…${normalized.slice(-1)}`
  return `${normalized.slice(0, 3)}…${normalized.slice(-3)}`
}

export function normalizeSensitiveAllowlist(raw: unknown): SensitiveScanAllowlist {
  if (typeof raw !== 'object' || raw === null) return { ...DEFAULT_SENSITIVE_SCAN_ALLOWLIST }
  const item = raw as Record<string, unknown>
  const unique = (values: unknown, max: number): string[] =>
    Array.isArray(values)
      ? [
          ...new Set(
            values
              .filter((v): v is string => typeof v === 'string')
              .map((v) => v.trim())
              .filter((v) => v.length > 0)
              .slice(0, max),
          ),
        ]
      : []
  return {
    ruleIds: unique(item.ruleIds, 100),
    valueHashes: unique(item.valueHashes, 1000),
  }
}

/** 扫描一段文本；只返回脱敏预览与哈希，绝不携带原始匹配值。 */
export function scanTextForSensitive(
  source: SensitiveScanSource,
  allowlist: SensitiveScanAllowlist = DEFAULT_SENSITIVE_SCAN_ALLOWLIST,
  options: { maxFindings?: number } = {},
): SensitiveFinding[] {
  const findings: SensitiveFinding[] = []
  const maxFindings = options.maxFindings ?? 200
  const seen = new Set<string>()
  for (const rule of RULES) {
    if (allowlist.ruleIds.includes(rule.id)) continue
    rule.pattern.lastIndex = 0
    let match: RegExpExecArray | null
    while ((match = rule.pattern.exec(source.text)) !== null) {
      const rawValue = match[0]
      if (rawValue.length === 0) {
        rule.pattern.lastIndex += 1
        continue
      }
      if (rule.validate && !rule.validate(rawValue)) continue
      const valueHash = fnv1aHash(`${rule.id}:${rawValue}`)
      if (allowlist.valueHashes.includes(valueHash)) continue
      const start = match.index
      const line = source.text.slice(0, start).split('\n').length
      const key = `${rule.id}:${source.sourceKind}:${source.sourceId}:${source.field}:${start}`
      if (seen.has(key)) continue
      seen.add(key)
      findings.push({
        id: `${source.sourceKind}:${source.sourceId}:${source.field}:${rule.id}:${start}`,
        ruleId: rule.id,
        category: rule.category,
        severity: rule.severity,
        description: rule.description,
        sourceKind: source.sourceKind,
        sourceId: source.sourceId,
        field: source.field,
        line,
        redactedPreview: maskSensitivePreview(rawValue),
        valueHash,
      })
      if (findings.length >= maxFindings) return findings
      if (match[0].length === 0) rule.pattern.lastIndex += 1
    }
  }
  return findings
}

export function scanSourcesForSensitive(
  sources: readonly SensitiveScanSource[],
  allowlist: SensitiveScanAllowlist = DEFAULT_SENSITIVE_SCAN_ALLOWLIST,
  options: { maxFindings?: number } = {},
): SensitiveFinding[] {
  const maxFindings = options.maxFindings ?? 200
  const findings: SensitiveFinding[] = []
  for (const source of sources) {
    if (findings.length >= maxFindings) break
    const remaining = maxFindings - findings.length
    findings.push(...scanTextForSensitive(source, allowlist, { maxFindings: remaining }))
  }
  return findings
}
