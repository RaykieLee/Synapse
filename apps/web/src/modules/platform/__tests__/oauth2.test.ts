import {
  joinCsv,
  maskToken,
  oauth2ClientToDraft,
  parseCsv,
  resolveTokenState,
  validateOAuth2ClientDraft,
} from '@/modules/platform/oauth2/oauth2-helpers'
import { describe, expect, it } from 'vitest'

describe('oauth2-helpers', () => {
  it('parses and joins csv values', () => {
    expect(parseCsv('authorization_code, refresh_token,,')).toEqual([
      'authorization_code',
      'refresh_token',
    ])
    expect(parseCsv(null)).toEqual([])
    expect(joinCsv(['read', 'write', 'read', ''])).toBe('read,write')
  })

  it('converts client to draft with blank secret and multi-line redirect uris', () => {
    const draft = oauth2ClientToDraft({
      client_id: 'demo',
      client_secret: '******',
      name: 'Demo',
      redirect_uris: 'https://a.test/cb,app://cb',
      is_active: false,
    })
    expect(draft.client_secret).toBe('')
    expect(draft.redirect_uris).toBe('https://a.test/cb\napp://cb')
    expect(draft.is_active).toBe(false)
  })

  it('validates oauth2 client drafts', () => {
    const base = {
      client_id: 'demo',
      name: 'Demo',
      redirect_uris: 'https://a.test/cb',
    }
    expect(validateOAuth2ClientDraft(base)).toBeNull()
    expect(validateOAuth2ClientDraft({ ...base, client_id: '' })).toBe(
      'CLIENT_ID_REQUIRED'
    )
    expect(validateOAuth2ClientDraft({ ...base, name: '' })).toBe(
      'NAME_REQUIRED'
    )
    expect(validateOAuth2ClientDraft({ ...base, redirect_uris: '' })).toBe(
      'REDIRECT_URI_REQUIRED'
    )
    expect(
      validateOAuth2ClientDraft({ ...base, redirect_uris: 'not-a-uri' })
    ).toBe('REDIRECT_URI_INVALID')
    expect(
      validateOAuth2ClientDraft({ ...base, redirect_uris: 'app://cb' })
    ).toBeNull()
  })

  it('masks tokens', () => {
    expect(maskToken(null)).toBe('—')
    expect(maskToken('abc')).toBe('abc••••')
    expect(maskToken('abcdefghijklmnop')).toBe('abcdefgh••••mnop')
  })

  it('resolves token states against a fixed now', () => {
    const now = Date.UTC(2026, 11, 7, 12, 0, 0)
    expect(
      resolveTokenState(
        { expires_at: '2026-12-07T13:00:00Z', revoked_at: null },
        now
      )
    ).toBe('active')
    expect(
      resolveTokenState(
        { expires_at: '2026-12-07T11:00:00Z', revoked_at: null },
        now
      )
    ).toBe('expired')
    expect(
      resolveTokenState(
        {
          expires_at: '2026-12-07T13:00:00Z',
          revoked_at: '2026-12-06T00:00:00Z',
        },
        now
      )
    ).toBe('revoked')
  })
})
