/**
 * Research 报告上的「复制链接」菜单：
 * - 复制页面链接：当前站点的稳定 URL（`/projects/<projectId>?tab=research&research=<id>`）；
 * - 复制 Markdown 链接：`[标题](workingplane://workspace/<workspaceId>/research/<id>)`；
 * - 复制 Research URI：`workingplane://workspace/<workspaceId>/research/<id>`（Human / Agent 引用）。
 */
import { useState } from 'react'
import { Check, Copy, FileText, Link2 } from 'lucide-react'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { researchUri } from '@/domain/research'
import { useT } from '@/i18n'
import { researchMarkdownLink, researchWebUrl } from '@/lib/researchLink'
import { copyToClipboard } from '@/lib/taskLink'
import { cn } from '@/lib/utils'

type CopyKind = 'web' | 'markdown' | 'uri'

/** 复制 Research 链接菜单属性。 */
export interface ResearchLinkMenuProps {
  research: { id: string; title: string }
  projectId: string
  workspaceId: string
  className?: string
}

/** 研究报告的复制链接菜单按钮。 */
export function ResearchLinkMenu({
  research,
  projectId,
  workspaceId,
  className,
}: ResearchLinkMenuProps) {
  const { t } = useT()
  const [copied, setCopied] = useState<CopyKind | null>(null)

  const copy = (kind: CopyKind, text: string): void => {
    void copyToClipboard(text).then((ok) => {
      if (!ok) return
      setCopied(kind)
      window.setTimeout(() => setCopied((current) => (current === kind ? null : current)), 1500)
    })
  }

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          title={t('复制报告链接')}
          aria-label={t('复制报告链接 {{title}}', { title: research.title })}
          onClick={(event) => event.stopPropagation()}
          className={cn(
            'flex size-7 shrink-0 items-center justify-center rounded-md text-muted-foreground/60 transition-colors hover:bg-accent hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/40 focus-visible:outline-none',
            className,
          )}
        >
          {copied !== null ? (
            <Check className="size-3.5 text-emerald-600" />
          ) : (
            <Link2 className="size-3.5" />
          )}
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-52">
        <DropdownMenuItem
          onSelect={() => copy('web', researchWebUrl(projectId, research.id))}
        >
          <Link2 />
          {t('复制页面链接')}
        </DropdownMenuItem>
        <DropdownMenuItem
          onSelect={() => copy('markdown', researchMarkdownLink(research, workspaceId))}
        >
          <FileText />
          {t('复制 Markdown 链接')}
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={() => copy('uri', researchUri(workspaceId, research.id))}>
          <Copy />
          {t('复制 Research URI')}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
