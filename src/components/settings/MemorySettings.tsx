/**
 * 设置 → 记忆与规则：工作区共享规则 + 专家 Notes（Background / Lessons / Done）管理入口。
 */
import { useQuery } from '@apollo/client/react'
import { EXPERTS_QUERY } from '@/apollo/expertsGraphql'
import { ME_QUERY } from '@/apollo/authGraphql'
import { WORKSPACE_QUERY } from '@/apollo/workspaceGraphql'
import { MY_WORKSPACES_QUERY } from '@/apollo/workspacesGraphql'
import type { ExpertView } from '@/api/experts'
import { useT } from '@/i18n'
import { MemoryPanel } from './MemoryPanel'

interface MeData {
  me: { id: string } | null
}

interface WorkspaceData {
  workspace: { workspaceId: string; name: string }
}

interface MyWorkspacesData {
  myWorkspaces: Array<{ id: string; ownerId: string; admins?: string[] }>
}

interface ExpertsData {
  experts: ExpertView[]
}

export function MemorySettings() {
  const { t } = useT()
  const { data: meData } = useQuery<MeData>(ME_QUERY, { fetchPolicy: 'cache-first' })
  const { data: workspaceData } = useQuery<WorkspaceData>(WORKSPACE_QUERY, {
    fetchPolicy: 'cache-first',
  })
  const { data: workspacesData } = useQuery<MyWorkspacesData>(MY_WORKSPACES_QUERY, {
    fetchPolicy: 'cache-first',
  })
  const { data: expertsData } = useQuery<ExpertsData>(EXPERTS_QUERY, {
    fetchPolicy: 'network-only',
  })
  const currentWorkspaceId = workspaceData?.workspace?.workspaceId ?? null
  const currentRecord =
    workspacesData?.myWorkspaces.find((item) => item.id === currentWorkspaceId) ?? null
  const myId = meData?.me?.id ?? null
  const isWorkspaceOwner = currentRecord !== null && currentRecord.ownerId === myId
  const isWorkspaceAdmin =
    currentRecord !== null && myId !== null && (currentRecord.admins ?? []).includes(myId)
  const canManageWorkspace = isWorkspaceOwner || isWorkspaceAdmin

  return (
    <div className="space-y-4">
      <p className="text-[11px] leading-relaxed text-muted-foreground">
        {t(
          '工作区共享规则对所有成员生效；专家 Notes 仅作用于该专家的运行。常驻规则始终注入，Background / Lessons / Done 按需检索并遵守预算；Agent 运行默认不可改写长期规则。',
        )}
      </p>
      <MemoryPanel
        mode="all"
        experts={expertsData?.experts ?? []}
        canManageWorkspace={canManageWorkspace}
      />
    </div>
  )
}
