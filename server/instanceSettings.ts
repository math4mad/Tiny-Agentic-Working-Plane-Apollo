/**
 * 实例级设置：注册策略与默认工作区自动加入开关。
 *
 * 存储布局：`~/.agentworking-plane/instance-settings.json`。
 * 文件缺失时使用向后兼容默认值：开放注册 + 自动加入默认工作区。
 */
import { homedir } from 'node:os'
import { join } from 'node:path'
import { appendAuditEvent, auditActorFromUser } from './audit'
import type { PublicUser } from './auth'
import { enqueue, readJsonOrNull, writeTextAtomic } from './storage'

const SETTINGS_FILE = join(homedir(), '.agentworking-plane', 'instance-settings.json')

/** 注册策略：开放注册或关闭注册（仅现有账号可登录）。 */
export type RegistrationMode = 'open' | 'closed'

/** 实例级设置。 */
export interface InstanceSettings {
  registration: RegistrationMode
  autoJoinDefaultWorkspace: boolean
}

/** 默认设置：保持历史行为兼容。 */
export const DEFAULT_INSTANCE_SETTINGS: InstanceSettings = {
  registration: 'open',
  autoJoinDefaultWorkspace: true,
}

function normalizeSettings(value: unknown): InstanceSettings {
  const raw = value as Partial<InstanceSettings> | null
  if (raw === null || typeof raw !== 'object') return { ...DEFAULT_INSTANCE_SETTINGS }
  return {
    registration: raw.registration === 'closed' ? 'closed' : 'open',
    autoJoinDefaultWorkspace:
      typeof raw.autoJoinDefaultWorkspace === 'boolean'
        ? raw.autoJoinDefaultWorkspace
        : DEFAULT_INSTANCE_SETTINGS.autoJoinDefaultWorkspace,
  }
}

/** 读取实例设置（只读，不加写队列）。 */
export async function getInstanceSettings(): Promise<InstanceSettings> {
  return normalizeSettings(await readJsonOrNull(SETTINGS_FILE))
}

/** 更新实例设置（仅实例所有者）；写审计日志。 */
export async function updateInstanceSettings(
  patch: { registration?: RegistrationMode | null; autoJoinDefaultWorkspace?: boolean | null },
  actor: PublicUser,
): Promise<InstanceSettings> {
  if (actor.role !== 'instance_owner') {
    throw new Error('只有实例所有者可以修改实例设置')
  }
  if (
    patch.registration !== undefined &&
    patch.registration !== null &&
    patch.registration !== 'open' &&
    patch.registration !== 'closed'
  ) {
    throw new Error('注册策略只能是 open 或 closed')
  }
  if (
    patch.autoJoinDefaultWorkspace !== undefined &&
    patch.autoJoinDefaultWorkspace !== null &&
    typeof patch.autoJoinDefaultWorkspace !== 'boolean'
  ) {
    throw new Error('自动加入默认工作区开关必须是布尔值')
  }
  const next = await enqueue(async () => {
    const current = await getInstanceSettings()
    const merged: InstanceSettings = {
      registration:
        patch.registration !== undefined && patch.registration !== null
          ? patch.registration
          : current.registration,
      autoJoinDefaultWorkspace:
        patch.autoJoinDefaultWorkspace !== undefined && patch.autoJoinDefaultWorkspace !== null
          ? patch.autoJoinDefaultWorkspace
          : current.autoJoinDefaultWorkspace,
    }
    await writeTextAtomic(SETTINGS_FILE, `${JSON.stringify(merged, null, 2)}\n`)
    return merged
  })
  await appendAuditEvent({
    actor: auditActorFromUser(actor),
    action: 'instance.settings_updated',
    targetType: 'instance_settings',
    targetId: 'instance',
    detail: `registration=${next.registration}; autoJoinDefaultWorkspace=${String(next.autoJoinDefaultWorkspace)}`,
  })
  return next
}
