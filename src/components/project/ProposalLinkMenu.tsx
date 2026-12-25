/**
 * Proposal 卡片上的「复制链接」菜单：
 * - 复制页面链接：当前站点的稳定 URL（`/projects/<projectId>?tab=proposals&proposal=<id>`）；
 * - 复制 Markdown 链接：`[标题](workingplane://workspace/<workspaceId>/proposal/<id>)`；
 * - 复制 Proposal URI：`workingplane://workspace/<workspaceId>/proposal/<id>`（供 Agent 之间引用）。
 */
import { useState } from 'react'
import { Check, Copy, FileText, Link2 } from 'lucide-react'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { proposalUri, type Proposal } from '@/domain/proposal'
import { useT } from '@/i18n'
import { proposalMarkdownLink, proposalWebUrl } from '@/lib/proposalLink'
import { copyToClipboard } from '@/lib/taskLink'
import { cn } from '@/lib/utils'

type CopyKind = 'web' | 'markdown' | 'uri'

/** 复制提案链接菜单属性。 */
export interface ProposalLinkMenuProps {
  proposal: Proposal
  workspaceId: string
  className?: string
}

/** 提案卡片的复制链接菜单按钮。 */
export function ProposalLinkMenu({ proposal, workspaceId, className }: ProposalLinkMenuProps) {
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
          title={t('复制提案链接')}
          aria-label={t('复制提案链接 {{title}}', { title: proposal.title })}
          onClick={(event) => event.stopPropagation()}
          className={cn(
            'flex size-7 items-center justify-center rounded-md text-muted-foreground/70 transition-colors hover:bg-accent hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/40 focus-visible:outline-none',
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
          onSelect={() => copy('web', proposalWebUrl(proposal.projectId, proposal.id))}
        >
          <Link2 />
          {t('复制页面链接')}
        </DropdownMenuItem>
        <DropdownMenuItem
          onSelect={() => copy('markdown', proposalMarkdownLink(proposal, workspaceId))}
        >
          <FileText />
          {t('复制 Markdown 链接')}
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={() => copy('uri', proposalUri(workspaceId, proposal.id))}>
          <Copy />
          {t('复制 Proposal URI')}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
