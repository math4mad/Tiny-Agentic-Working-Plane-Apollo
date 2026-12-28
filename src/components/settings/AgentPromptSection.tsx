/**
 * Agent 提示词：给其他 Agent 复制使用的说明，包含当前工作区名称与 workspaceId。
 */
import { useMemo, useState } from 'react'
import { useQuery } from '@apollo/client/react'
import { Check, Copy } from 'lucide-react'
import { WORKSPACE_QUERY } from '@/apollo/workspaceGraphql'
import { Button } from '@/components/ui/button'
import {
  AGENT_PROMPT_HISTORY,
  buildAgentPrompt,
  CURRENT_AGENT_PROMPT,
} from '@/domain/agentPrompt'
import { useT } from '@/i18n'
import type { WorkspaceInfo } from '@/shared/workspaceApi'
import { SettingsSection } from './SettingsShared'

interface WorkspaceData {
  workspace: WorkspaceInfo
}

/** Agent 提示词设置分区。 */
export function AgentPromptSection() {
  const { t } = useT()
  const { data } = useQuery<WorkspaceData>(WORKSPACE_QUERY, { fetchPolicy: 'network-only' })
  const prompts = useMemo(() => {
    const options = {
      origin: typeof window === 'undefined' ? '' : window.location.origin,
      publicOrigin: data?.workspace?.publicUrl ?? null,
    }
    return {
      zh: buildAgentPrompt(data?.workspace ?? null, { ...options, lang: 'zh' as const }),
      en: buildAgentPrompt(data?.workspace ?? null, { ...options, lang: 'en' as const }),
    }
  }, [data?.workspace])
  const [copied, setCopied] = useState<'zh' | 'en' | null>(null)

  async function copyPrompt(lang: 'zh' | 'en'): Promise<void> {
    try {
      await navigator.clipboard.writeText(prompts[lang])
      setCopied(lang)
      window.setTimeout(() => setCopied((current) => (current === lang ? null : current)), 1500)
    } catch {
      // 剪贴板不可用时用户仍可手动复制下方文本。
    }
  }

  return (
    <SettingsSection
      title={t('Agent 提示词')}
      hint={`${t('供其他 Agent 复制使用；提示词会带上当前工作区名称与 workspaceId。')} ${t(
        '提示词版本 {{version}} · 修改者 {{by}} · {{date}}',
        {
          version: `v${CURRENT_AGENT_PROMPT.version}`,
          by: CURRENT_AGENT_PROMPT.updatedBy,
          date: CURRENT_AGENT_PROMPT.updatedAt,
        },
      )}`}
      scope="workspace"
    >
      {(['zh', 'en'] as const).map((lang) => (
        <div
          key={lang}
          className="overflow-hidden rounded-xl border border-border/80 bg-card"
        >
          <div className="flex items-center justify-between gap-2 border-b border-border/60 bg-muted/25 px-3 py-1.5">
            <span className="text-[11.5px] font-medium">
              {lang === 'zh' ? t('中文提示词') : t('英文提示词')}
            </span>
            <Button
              variant="outline"
              size="xs"
              className="h-6 gap-1 px-2"
              onClick={() => void copyPrompt(lang)}
            >
              {copied === lang ? <Check className="size-3" /> : <Copy className="size-3" />}
              {copied === lang ? t('已复制') : t('复制提示词')}
            </Button>
          </div>
          <pre className="max-h-80 overflow-auto p-3 font-mono text-[11px] leading-relaxed whitespace-pre-wrap text-foreground/85">
            {prompts[lang]}
          </pre>
        </div>
      ))}
      <details className="rounded-xl border border-border/70 bg-muted/20 px-3 py-2 text-[11.5px] text-muted-foreground">
        <summary className="cursor-pointer select-none font-medium text-foreground/80">
          {t('提示词版本历史（{{count}} 个版本）', { count: AGENT_PROMPT_HISTORY.length })}
        </summary>
        <ul className="mt-2 space-y-1.5">
          {[...AGENT_PROMPT_HISTORY].reverse().map((entry) => (
            <li key={entry.version} className="flex flex-wrap items-baseline gap-x-2">
              <span className="font-mono text-foreground/85">v{entry.version}</span>
              <span>{entry.updatedAt}</span>
              <span>{entry.updatedBy}</span>
              <span>
                · {t('{{count}} 项', { count: entry.itemCount })} · {entry.summary}
              </span>
            </li>
          ))}
        </ul>
      </details>
    </SettingsSection>
  )
}
