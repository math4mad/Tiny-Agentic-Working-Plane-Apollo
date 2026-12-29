import { describe, expect, it } from 'vitest'
import {
  PROJECT_CAPABILITIES,
  PROJECT_ROLES,
  capabilitiesForRole,
  hasProjectCapability,
  isProjectRole,
  normalizeProjectMemberStored,
  normalizeProjectRole,
  resolveEffectiveProjectRole,
  type ProjectAccessSnapshot,
} from '../../src/domain/projectAccess'

function snapshot(overrides: Partial<ProjectAccessSnapshot> = {}): ProjectAccessSnapshot {
  return {
    userId: 'u2',
    workspaceRole: 'member',
    isAgent: false,
    memberships: [],
    hasGuestMembership: false,
    ...overrides,
  }
}

describe('Project access domain', () => {
  it('normalizes roles and stored memberships', () => {
    expect(PROJECT_ROLES).toEqual(['admin', 'contributor', 'commenter', 'guest'])
    expect(isProjectRole('contributor')).toBe(true)
    expect(isProjectRole('owner')).toBe(false)
    expect(normalizeProjectRole('admin')).toBe('admin')
    expect(() => normalizeProjectRole('bad')).toThrow('项目角色不合法')
    expect(
      normalizeProjectMemberStored({
        projectId: 'p1',
        userId: 'u2',
        role: 'commenter',
        createdAt: '2026-01-01T00:00:00Z',
        createdBy: 'u1',
      }),
    ).toMatchObject({ projectId: 'p1', userId: 'u2', role: 'commenter', createdBy: 'u1' })
    expect(normalizeProjectMemberStored({ projectId: 'p1', userId: 'u2', role: 'bad' })).toBeNull()
    expect(normalizeProjectMemberStored({ projectId: 'p1' })).toBeNull()
  })

  it('resolves inherited, explicit, legacy, guest-scoped and agent roles', () => {
    expect(resolveEffectiveProjectRole(null, 'p1')).toBe('legacy-member')
    expect(
      resolveEffectiveProjectRole(snapshot({ workspaceRole: 'owner', memberships: [] }), 'p1'),
    ).toBe('workspace-admin')
    expect(
      resolveEffectiveProjectRole(snapshot({ workspaceRole: 'admin', memberships: [] }), 'p1'),
    ).toBe('workspace-admin')
    expect(resolveEffectiveProjectRole(snapshot(), 'p1')).toBe('legacy-member')
    expect(
      resolveEffectiveProjectRole(
        snapshot({ memberships: [{ projectId: 'p1', role: 'contributor' }] }),
        'p1',
      ),
    ).toBe('contributor')
    expect(
      resolveEffectiveProjectRole(
        snapshot({ memberships: [{ projectId: 'p1', role: 'admin' }] }),
        'p1',
      ),
    ).toBe('project-admin')
    expect(
      resolveEffectiveProjectRole(
        snapshot({ memberships: [{ projectId: 'p1', role: 'commenter' }] }),
        'p1',
      ),
    ).toBe('commenter')
    // guest 作用域：未登记项目无权限。
    expect(
      resolveEffectiveProjectRole(
        snapshot({
          memberships: [
            { projectId: 'p1', role: 'guest' },
            { projectId: 'p2', role: 'contributor' },
          ],
          hasGuestMembership: true,
        }),
        'p3',
      ),
    ).toBeNull()
    expect(
      resolveEffectiveProjectRole(
        snapshot({ memberships: [{ projectId: 'p1', role: 'guest' }], hasGuestMembership: true }),
        'p1',
      ),
    ).toBe('guest')
    // 工作区级资源（projectId=null）：guest 作用域无权限；显式成员取最高工作区级角色。
    expect(
      resolveEffectiveProjectRole(
        snapshot({ memberships: [{ projectId: 'p1', role: 'guest' }], hasGuestMembership: true }),
        null,
      ),
    ).toBeNull()
    expect(
      resolveEffectiveProjectRole(
        snapshot({ memberships: [{ projectId: 'p1', role: 'commenter' }] }),
        null,
      ),
    ).toBe('commenter')
    expect(
      resolveEffectiveProjectRole(
        snapshot({
          memberships: [
            { projectId: 'p1', role: 'commenter' },
            { projectId: 'p2', role: 'contributor' },
          ],
        }),
        null,
      ),
    ).toBe('contributor')
    expect(
      resolveEffectiveProjectRole(snapshot({ isAgent: true, userId: null, workspaceRole: null }), 'p1'),
    ).toBe('legacy-member')
    expect(
      resolveEffectiveProjectRole(snapshot({ userId: null, workspaceRole: null }), 'p1'),
    ).toBeNull()
  })

  it('enforces the capability matrix per role', () => {
    expect(PROJECT_CAPABILITIES).toContain('comment_task')
    expect(hasProjectCapability('guest', 'view_task')).toBe(true)
    expect(hasProjectCapability('guest', 'comment_task')).toBe(false)
    expect(hasProjectCapability('commenter', 'view_task')).toBe(true)
    expect(hasProjectCapability('commenter', 'comment_task')).toBe(true)
    expect(hasProjectCapability('commenter', 'write_task')).toBe(false)
    expect(hasProjectCapability('commenter', 'review_task')).toBe(false)
    expect(hasProjectCapability('commenter', 'accept_task')).toBe(false)
    expect(hasProjectCapability('commenter', 'write_activity')).toBe(false)
    expect(hasProjectCapability('commenter', 'write_saved_view')).toBe(false)
    expect(hasProjectCapability('contributor', 'write_task')).toBe(true)
    expect(hasProjectCapability('contributor', 'write_project_content')).toBe(true)
    expect(hasProjectCapability('contributor', 'manage_project_members')).toBe(false)
    expect(hasProjectCapability('project-admin', 'manage_project_members')).toBe(true)
    expect(hasProjectCapability('workspace-admin', 'manage_project_members')).toBe(true)
    expect(hasProjectCapability('legacy-member', 'write_task')).toBe(true)
    expect(hasProjectCapability('legacy-member', 'manage_project_members')).toBe(false)
    expect(hasProjectCapability(null, 'view_task')).toBe(false)
    expect(capabilitiesForRole('guest')).toEqual(['view_project', 'view_task'])
    expect(capabilitiesForRole('workspace-admin')).toEqual([...PROJECT_CAPABILITIES])
  })
})
