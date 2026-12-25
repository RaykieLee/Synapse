import {
  isSensitiveSettingKey,
  maskSettingValue,
  mergeSettingsSearch,
  parseSettingsSearch,
  settingToDraft,
  validateSettingDraft,
} from '@/modules/platform/configuration/configuration-helpers'
import { describe, expect, it } from 'vitest'

describe('configuration-helpers', () => {
  it('parses settings search params and drops blanks', () => {
    expect(
      parseSettingsSearch({ keyword: ' mail ', group: ' security ', page: 2 })
    ).toEqual({ keyword: 'mail', group: 'security' })
    expect(parseSettingsSearch({ keyword: '', group: '   ' })).toEqual({})
  })

  it('merges settings search and removes empty filters', () => {
    const merged = mergeSettingsSearch(
      { keyword: 'a', group: 'basic' },
      { group: '' }
    )
    expect(merged).toEqual({ keyword: 'a' })
    expect(
      mergeSettingsSearch({ keyword: 'a' }, { keyword: undefined })
    ).toEqual({})
  })

  it('converts a setting row into an editable draft', () => {
    expect(
      settingToDraft({
        name: 'Site name',
        value: 'Synapse',
        value_type: 'string',
        group: 'basic',
        description: null,
        is_public: true,
      })
    ).toEqual({
      name: 'Site name',
      value: 'Synapse',
      value_type: 'string',
      group: 'basic',
      description: '',
      is_public: true,
    })
  })

  it('validates json / number / boolean drafts', () => {
    const base = {
      name: 'x',
      value: '',
      value_type: 'string',
      group: 'basic',
      description: '',
      is_public: false,
    }
    expect(
      validateSettingDraft({ ...base, value_type: 'json', value: '{bad' })
    ).toBe('VALUE_INVALID_JSON')
    expect(
      validateSettingDraft({ ...base, value_type: 'json', value: '{"a":1}' })
    ).toBeNull()
    expect(
      validateSettingDraft({ ...base, value_type: 'number', value: 'abc' })
    ).toBe('VALUE_INVALID_NUMBER')
    expect(
      validateSettingDraft({ ...base, value_type: 'number', value: '12.5' })
    ).toBeNull()
    expect(
      validateSettingDraft({ ...base, value_type: 'boolean', value: 'yes' })
    ).toBe('VALUE_INVALID_BOOLEAN')
    expect(
      validateSettingDraft({ ...base, value_type: 'boolean', value: 'TRUE' })
    ).toBeNull()
    expect(validateSettingDraft({ ...base, name: '   ' })).toBe('NAME_REQUIRED')
  })

  it('detects sensitive keys and masks their values', () => {
    expect(isSensitiveSettingKey('mail.password')).toBe(true)
    expect(isSensitiveSettingKey('sms.access_key_secret')).toBe(true)
    expect(isSensitiveSettingKey('site.name')).toBe(false)
    expect(
      maskSettingValue({
        is_public: false,
        is_system: true,
        key: 'mail.password',
        value: 'hunter2',
      })
    ).toBe('••••••••')
    expect(
      maskSettingValue({
        is_public: true,
        is_system: false,
        key: 'site.name',
        value: 'Synapse',
      })
    ).toBe('Synapse')
  })
})
