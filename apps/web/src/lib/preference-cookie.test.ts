import { beforeEach, describe, expect, it, vi } from 'vitest'
import { getCookie, removeCookie, setCookie } from '@/lib/cookies'
import { stagePreferenceCookie } from '@/lib/preference-cookie'

vi.mock('@/lib/cookies')

const cookies = new Map<string, string>()
const cookieName = 'layout_variant'
const maxAge = 60 * 60 * 24 * 7

beforeEach(() => {
  vi.resetAllMocks()
  cookies.clear()
  vi.mocked(getCookie).mockImplementation((key) => cookies.get(key))
  vi.mocked(setCookie).mockImplementation((key, value) => {
    cookies.set(key, value)
  })
  vi.mocked(removeCookie).mockImplementation((key) => {
    cookies.delete(key)
  })
})

describe('stagePreferenceCookie', () => {
  it('writes and confirms a value, then rolls back to the previous value', () => {
    cookies.set(cookieName, 'inset')
    const staged = stagePreferenceCookie(cookieName, 'floating', maxAge)
    expect(cookies.get(cookieName)).toBe('floating')
    expect(setCookie).toHaveBeenCalledWith(cookieName, 'floating', maxAge)
    expect(staged.rollback()).toBe(true)
    expect(cookies.get(cookieName)).toBe('inset')
  })

  it('removes a newly written cookie on rollback when none existed', () => {
    const staged = stagePreferenceCookie(cookieName, 'floating', maxAge)
    expect(cookies.get(cookieName)).toBe('floating')
    expect(staged.rollback()).toBe(true)
    expect(cookies.has(cookieName)).toBe(false)
  })

  it('reports a refused write with rollback evidence', () => {
    cookies.set(cookieName, 'inset')
    vi.mocked(setCookie).mockImplementation(() => {})
    expect(() => stagePreferenceCookie(cookieName, 'floating', maxAge)).toThrow(
      expect.objectContaining({
        rollbackConfirmed: true,
        writeAttempted: true,
      })
    )
    expect(cookies.get(cookieName)).toBe('inset')
  })

  it('does not attempt a write when the previous value cannot be read', () => {
    vi.mocked(getCookie).mockImplementation(() => {
      throw new Error('Cookies unavailable')
    })
    expect(() => stagePreferenceCookie(cookieName, 'floating', maxAge)).toThrow(
      expect.objectContaining({
        rollbackConfirmed: false,
        writeAttempted: false,
      })
    )
    expect(setCookie).not.toHaveBeenCalled()
  })

  it('reports an unconfirmed rollback when the previous value cannot be restored', () => {
    cookies.set(cookieName, 'inset')
    const staged = stagePreferenceCookie(cookieName, 'floating', maxAge)
    vi.mocked(setCookie).mockImplementation(() => {})
    expect(staged.rollback()).toBe(false)
    expect(cookies.get(cookieName)).toBe('floating')
  })
})
