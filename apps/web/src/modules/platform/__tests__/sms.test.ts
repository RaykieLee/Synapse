import {
  extractSmsTemplateVariables,
  smsChannelToDraft,
  smsStatusTone,
  validateSmsChannelDraft,
} from '@/modules/platform/sms/sms-helpers'
import { describe, expect, it } from 'vitest'

describe('sms-helpers', () => {
  it('extracts sms template variables', () => {
    expect(
      extractSmsTemplateVariables(
        'Your code is {{code}}, expires in {{ttl}} min'
      )
    ).toEqual(['code', 'ttl'])
    expect(extractSmsTemplateVariables('plain text')).toEqual([])
  })

  it('maps sms status tones', () => {
    expect(smsStatusTone('success')).toContain('emerald')
    expect(smsStatusTone('delivered')).toContain('emerald')
    expect(smsStatusTone('failed')).toContain('rose')
    expect(smsStatusTone('pending')).toContain('slate')
  })

  it('converts channel to draft without leaking the secret', () => {
    const draft = smsChannelToDraft({
      name: 'Main',
      code: 'main',
      provider: 'aliyun',
      signature: 'Synapse',
      api_key: 'ak',
      api_secret: '******',
      is_default: true,
      is_active: false,
    })
    expect(draft.api_secret).toBe('')
    expect(draft.api_key).toBe('ak')
    expect(draft.is_active).toBe(false)
    expect(draft.is_default).toBe(true)
  })

  it('validates sms channel drafts', () => {
    const base = { name: 'Main', code: 'main', signature: 'Synapse' }
    expect(validateSmsChannelDraft(base)).toBeNull()
    expect(validateSmsChannelDraft({ ...base, name: '' })).toBe('NAME_REQUIRED')
    expect(validateSmsChannelDraft({ ...base, code: '' })).toBe('CODE_REQUIRED')
    expect(validateSmsChannelDraft({ ...base, signature: ' ' })).toBe(
      'SIGNATURE_REQUIRED'
    )
  })
})
