import {
  extractMailTemplateVariables,
  isMailSendStatus,
  mailAccountToDraft,
  mailStatusTone,
  validateMailAccountDraft,
} from '@/modules/platform/mail/mail-helpers'
import { describe, expect, it } from 'vitest'

describe('mail-helpers', () => {
  it('extracts mail template variables', () => {
    expect(
      extractMailTemplateVariables(
        'Hi {{name}}, your code is {{code}}. Thanks {{name}}!'
      )
    ).toEqual(['name', 'code'])
    expect(extractMailTemplateVariables('no vars')).toEqual([])
  })

  it('validates mail send statuses and tones', () => {
    expect(isMailSendStatus('success')).toBe(true)
    expect(isMailSendStatus('queued')).toBe(false)
    expect(mailStatusTone('success')).toContain('emerald')
    expect(mailStatusTone('failed')).toContain('rose')
  })

  it('converts account to draft without leaking the password', () => {
    const draft = mailAccountToDraft({
      name: 'Main',
      code: 'main',
      email: 'noreply@example.test',
      password: '******',
      host: 'smtp.example.test',
      port: 465,
      is_default: true,
      is_active: false,
    })
    expect(draft.password).toBe('')
    expect(draft.port).toBe('465')
    expect(draft.is_default).toBe(true)
    expect(draft.is_active).toBe(false)
  })

  it('validates mail account drafts', () => {
    const base = {
      name: 'Main',
      code: 'main',
      email: 'noreply@example.test',
      host: 'smtp.example.test',
      port: '465',
    }
    expect(validateMailAccountDraft(base)).toBeNull()
    expect(validateMailAccountDraft({ ...base, name: ' ' })).toBe(
      'NAME_REQUIRED'
    )
    expect(validateMailAccountDraft({ ...base, code: '' })).toBe(
      'CODE_REQUIRED'
    )
    expect(validateMailAccountDraft({ ...base, email: 'bad' })).toBe(
      'EMAIL_INVALID'
    )
    expect(validateMailAccountDraft({ ...base, host: '' })).toBe(
      'HOST_REQUIRED'
    )
    expect(
      validateMailAccountDraft({ ...base, host: 'https://smtp.example.test' })
    ).toBe('HOST_INVALID')
    expect(
      validateMailAccountDraft({ ...base, host: 'smtp.example.test/path' })
    ).toBe('HOST_INVALID')
    expect(validateMailAccountDraft({ ...base, port: '0' })).toBe('PORT_RANGE')
    expect(validateMailAccountDraft({ ...base, port: '70000' })).toBe(
      'PORT_RANGE'
    )
  })
})
