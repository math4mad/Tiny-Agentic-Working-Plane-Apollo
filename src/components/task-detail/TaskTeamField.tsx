/**
 * 任务详情里的 Team 角色配置：一次更新写入整组 role / assignee / kind。
 */
import { useState, type FormEvent } from 'react'
import { Plus, Users, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { useT } from '@/i18n'
import type { ActorKind } from '@/domain/activity'
import type { TeamRole } from '@/domain/team'

/** Team 字段属性。 */
export interface TaskTeamFieldProps {
  team: TeamRole[]
  onChange: (team: TeamRole[]) => void
}

/** 渲染任务卡上的多角色 Team 配置与新增表单。 */
export function TaskTeamField({ team, onChange }: TaskTeamFieldProps) {
  const { t } = useT()
  const [role, setRole] = useState('worker')
  const [assignee, setAssignee] = useState('')
  const [kind, setKind] = useState<ActorKind>('human')
  const [modelId, setModelId] = useState('')
  const [error, setError] = useState<string | null>(null)

  function handleAdd(event: FormEvent<HTMLFormElement>): void {
    event.preventDefault()
    const nextRole = role.trim()
    const nextAssignee = assignee.trim()
    if (nextRole.length === 0 || nextAssignee.length === 0) {
      setError(t('角色名和执行者不能为空'))
      return
    }
    if (team.some((item) => item.role.toLowerCase() === nextRole.toLowerCase())) {
      setError(t('角色名已存在'))
      return
    }
    setError(null)
    onChange([
      ...team,
      {
        role: nextRole,
        assignee: nextAssignee,
        kind,
        modelId: kind === 'agent' && modelId.trim().length > 0 ? modelId.trim() : null,
      },
    ])
    setAssignee('')
    setModelId('')
  }

  return (
    <div className="flex min-w-0 flex-1 flex-col gap-1.5">
      {team.length === 0 ? (
        <span className="flex items-center gap-1 text-[11.5px] text-muted-foreground/70">
          <Users className="size-3.5" />
          {t('未配置 Team 角色')}
        </span>
      ) : (
        <ul className="flex flex-col gap-1">
          {team.map((item) => (
            <li
              key={item.role}
              className="flex min-w-0 items-center gap-1.5 rounded-md border border-border/70 bg-background/50 px-1.5 py-1 text-[11.5px]"
            >
              <span className="shrink-0 font-medium text-foreground/90">{item.role}</span>
              <span className="min-w-0 flex-1 truncate text-muted-foreground">
                {item.assignee}
                {item.modelId ? ` · ${item.modelId}` : ''}
              </span>
              <span className="shrink-0 rounded bg-muted px-1 text-[10px] text-muted-foreground">
                {item.kind}
              </span>
              <button
                type="button"
                aria-label={t('移除角色')}
                className="shrink-0 rounded p-0.5 text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
                onClick={() => onChange(team.filter((roleItem) => roleItem.role !== item.role))}
              >
                <X className="size-3" />
              </button>
            </li>
          ))}
        </ul>
      )}

      <form onSubmit={handleAdd} className="flex min-w-0 flex-wrap items-center gap-1">
        <Input
          value={role}
          onChange={(event) => setRole(event.target.value)}
          aria-label={t('角色名')}
          placeholder="plan / worker / reviewer"
          className="h-6 w-24 min-w-0 px-1.5 text-[11px]"
          list="team-role-suggestions"
        />
        <datalist id="team-role-suggestions">
          <option value="plan" />
          <option value="worker" />
          <option value="reviewer" />
        </datalist>
        <Input
          value={assignee}
          onChange={(event) => setAssignee(event.target.value)}
          aria-label={t('执行者')}
          placeholder={t('执行者')}
          className="h-6 w-24 min-w-0 px-1.5 text-[11px]"
        />
        <select
          value={kind}
          onChange={(event) => setKind(event.target.value as ActorKind)}
          aria-label={t('类型')}
          className="h-6 rounded-md border border-input bg-background px-1 text-[11px]"
        >
          <option value="human">human</option>
          <option value="agent">agent</option>
        </select>
        {kind === 'agent' && (
          <Input
            value={modelId}
            onChange={(event) => setModelId(event.target.value)}
            aria-label={t('模型标识')}
            placeholder="modelId"
            className="h-6 w-24 min-w-0 px-1.5 text-[11px]"
          />
        )}
        <Button type="submit" variant="ghost" size="xs" className="h-6 shrink-0 gap-1 px-1.5">
          <Plus className="size-3" />
          {t('添加')}
        </Button>
      </form>
      {error !== null && <p className="text-[11px] text-destructive">{error}</p>}
    </div>
  )
}
