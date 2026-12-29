import { describe, expect, it } from 'vitest'
import {
  INTAKE_FIELD_TYPES,
  buildPublicIntakeFormData,
  isIntakeFieldType,
  isValidIntakeTokenShape,
  normalizeIntakeFormFields,
  normalizeIntakeFormStored,
  validateIntakeFormTitle,
  validateIntakeSubmission,
  type IntakeForm,
} from '../../src/domain/intakeForm'

function makeForm(overrides: Partial<IntakeForm> = {}): IntakeForm {
  return {
    id: 'form-1',
    workspaceId: 'ws-secret',
    projectId: 'project-secret',
    token: 'abcdefghijklmnopqrstuvwxyz012345',
    title: 'Bug Intake',
    description: 'Submit a bug report',
    fields: [
      {
        key: 'email',
        label: '邮箱',
        type: 'email',
        required: true,
        placeholder: 'you@example.com',
        options: [],
        maxLength: 254,
        showIf: null,
      },
      {
        key: 'severity',
        label: '严重度',
        type: 'select',
        required: true,
        placeholder: null,
        options: ['low', 'high'],
        maxLength: 100,
        showIf: null,
      },
      {
        key: 'details',
        label: '详细描述',
        type: 'textarea',
        required: false,
        placeholder: null,
        options: [],
        maxLength: 50,
        showIf: null,
      },
      {
        key: 'consent',
        label: '同意联系',
        type: 'checkbox',
        required: true,
        placeholder: null,
        options: [],
        maxLength: 0,
        showIf: null,
      },
    ],
    confirmationMessage: '提交成功',
    branding: { accentColor: null, backgroundColor: null, logoText: null },
    embedEnabled: false,
    enabled: true,
    turnstileRequired: false,
    createdAt: '2026-01-01T00:00:00.000Z',
    createdBy: 'u1',
    updatedAt: '2026-01-01T00:00:00.000Z',
    version: 1,
    submitCount: 0,
    lastSubmittedAt: null,
    ...overrides,
  }
}

describe('Intake form domain', () => {
  it('validates field types, title, token and normalized stored forms', () => {
    expect(INTAKE_FIELD_TYPES).toContain('email')
    expect(isIntakeFieldType('textarea')).toBe(true)
    expect(isIntakeFieldType('bogus')).toBe(false)
    expect(isValidIntakeTokenShape('abcdefghijklmnopqrstuvwxyz012345')).toBe(true)
    expect(isValidIntakeTokenShape('short')).toBe(false)
    expect(validateIntakeFormTitle('  Bug   Intake  ')).toBe('Bug Intake')
    expect(() => validateIntakeFormTitle('   ')).toThrow('表单标题不能为空')
    expect(() => validateIntakeFormTitle('a'.repeat(121))).toThrow('不能超过 120')

    const fields = normalizeIntakeFormFields([
      { key: 'email', label: ' 邮箱 ', type: 'email', required: true },
      { key: 'severity', label: '严重度', type: 'select', options: ['low', 'low', 'high'] },
      { key: 'ok', label: '同意', type: 'checkbox' },
      { key: 'count', label: '数量', type: 'number', maxLength: 10 },
    ])
    expect(fields[0]).toMatchObject({
      key: 'email',
      label: '邮箱',
      type: 'email',
      required: true,
      maxLength: 254,
      showIf: null,
    })
    expect(fields[1]?.options).toEqual(['low', 'high'])
    expect(fields[2]).toMatchObject({ type: 'checkbox', maxLength: 0 })
    expect(fields[3]).toMatchObject({ type: 'number', maxLength: 10 })

    expect(() => normalizeIntakeFormFields([{ key: 'title', label: 'X' }])).toThrow('保留字')
    expect(() => normalizeIntakeFormFields([{ key: '1bad', label: 'X' }])).toThrow('key 不合法')
    expect(() =>
      normalizeIntakeFormFields([
        { key: 'A', label: 'One' },
        { key: 'a', label: 'Two' },
      ]),
    ).toThrow('重复')
    expect(() =>
      normalizeIntakeFormFields([{ key: 'severity', label: '严重度', type: 'select', options: [] }]),
    ).toThrow('至少需要一个选项')
    expect(() =>
      normalizeIntakeFormFields([{ key: 'x', label: 'X', type: 'bogus' }]),
    ).toThrow('类型不合法')
  })

  it('sanitizes public form data and never exposes internal ids / token / stats', () => {
    const form = makeForm({ submitCount: 7, lastSubmittedAt: '2026-02-02T00:00:00.000Z' })
    const publicData = buildPublicIntakeFormData(form)
    expect(publicData).toEqual({
      title: 'Bug Intake',
      description: 'Submit a bug report',
      fields: form.fields,
      confirmationMessage: '提交成功',
      branding: { accentColor: null, backgroundColor: null, logoText: null },
      turnstileRequired: false,
    })
    const serialized = JSON.stringify(publicData)
    expect(serialized).not.toContain('ws-secret')
    expect(serialized).not.toContain('project-secret')
    expect(serialized).not.toContain(form.token)
    expect(serialized).not.toContain('submitCount')
    expect(serialized).not.toContain('createdBy')

    const stored = normalizeIntakeFormStored({
      ...form,
      token: 'abcdefghijklmnopqrstuvwxyz012345',
    })
    expect(stored?.title).toBe('Bug Intake')
    expect(stored?.submitCount).toBe(7)
    expect(normalizeIntakeFormStored({ ...form, token: 'bad' })).toBeNull()
  })

  it('validates submissions, honors required / type / option / length checks and composes notes', () => {
    const form = makeForm()
    const wrong = validateIntakeSubmission(form, {
      title: 'Login broken',
      fields: {
        email: 'not-an-email',
        severity: 'urgent',
        details: 'x'.repeat(51),
        consent: false,
        extra: 'nope',
      },
    })
    expect(wrong.ok).toBe(false)
    if (!wrong.ok) {
      expect(wrong.error).toBe('validation_failed')
      expect(wrong.fieldErrors?.email).toContain('邮箱')
      expect(wrong.fieldErrors?.severity).toContain('有效选项')
      expect(wrong.fieldErrors?.details).toContain('长度')
      expect(wrong.fieldErrors?.consent).toContain('必填')
      expect(wrong.fieldErrors?.extra).toContain('未定义')
    }

    const spam = validateIntakeSubmission(form, {
      title: 'Spam',
      website: 'https://spam.example',
      fields: {},
    })
    expect(spam).toMatchObject({ ok: false, error: 'spam_detected' })

    const ok = validateIntakeSubmission(form, {
      title: '  Login   broken  ',
      notes: 'Steps attached',
      fields: {
        email: 'reporter@example.com',
        severity: 'high',
        details: 'Line 1\nLine 2',
        consent: 'true',
      },
    })
    expect(ok.ok).toBe(true)
    if (ok.ok) {
      expect(ok.value.title).toBe('Login broken')
      expect(ok.value.answers).toHaveLength(4)
      expect(ok.value.notes).toContain('## Intake Form 提交')
      expect(ok.value.notes).toContain('- 表单：Bug Intake')
      expect(ok.value.notes).toContain('Steps attached')
      expect(ok.value.notes).toContain('- **邮箱**：reporter@example.com')
      expect(ok.value.notes).toContain('- **详细描述**：Line 1\n  Line 2')
      expect(ok.value.notes).not.toContain('project-secret')
      expect(ok.value.notes).not.toContain('ws-secret')
    }

    const missingTitle = validateIntakeSubmission(form, {
      fields: { email: 'a@b.co', severity: 'low', consent: true },
    })
    expect(missingTitle.ok).toBe(false)
    if (!missingTitle.ok) expect(missingTitle.fieldErrors?.title).toContain('标题')

    const tooLongNotes = validateIntakeSubmission(form, {
      title: 'Long',
      notes: 'n'.repeat(4001),
      fields: { email: 'a@b.co', severity: 'low', consent: true },
    })
    expect(tooLongNotes.ok).toBe(false)
    if (!tooLongNotes.ok) expect(tooLongNotes.fieldErrors?.notes).toContain('备注')
  })
})
