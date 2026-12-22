import { beforeEach, describe, expect, it, vi } from 'vitest'
import { getCookie, setCookie, removeCookie } from '@/lib/cookies'
import {
  THEME_COOKIE_NAME,
  THEME_CYCLE_ORDER,
  getNextTheme,
  migrateLegacyThemeCookie,
  readThemeCookie,
  resetThemeCookie,
  stageThemeCookie,
} from '@/lib/theme-preference'

vi.mock('@/lib/cookies')

const cookies = new Map<string, string>()
const legacyKey = 'vite-ui-theme'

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

describe('Synapse theme preference compatibility', () => {
  it('reads the legacy theme without writing during initialization', () => {
    cookies.set(legacyKey, 'dark')
    expect(readThemeCookie(THEME_COOKIE_NAME)).toBe('dark')
    expect(setCookie).not.toHaveBeenCalled()
  })

  it('migrates a valid legacy preference after confirming the new cookie', () => {
    cookies.set(legacyKey, 'dark')
    migrateLegacyThemeCookie(THEME_COOKIE_NAME)
    expect(cookies.get(THEME_COOKIE_NAME)).toBe('dark')
    expect(cookies.has(legacyKey)).toBe(false)
    expect(readThemeCookie(THEME_COOKIE_NAME)).toBe('dark')
  })

  it('keeps a newer Synapse choice when an old preference differs', () => {
    cookies.set(THEME_COOKIE_NAME, 'light')
    cookies.set(legacyKey, 'dark')
    migrateLegacyThemeCookie(THEME_COOKIE_NAME)
    expect(readThemeCookie(THEME_COOKIE_NAME)).toBe('light')
    expect(setCookie).not.toHaveBeenCalled()
  })

  it('recovers a valid legacy theme when the new cookie is invalid', () => {
    cookies.set(THEME_COOKIE_NAME, 'invalid')
    cookies.set(legacyKey, 'system')
    expect(readThemeCookie(THEME_COOKIE_NAME)).toBe('system')
    migrateLegacyThemeCookie(THEME_COOKIE_NAME)
    expect(cookies.get(THEME_COOKIE_NAME)).toBe('system')
  })

  it('ignores invalid preferences', () => {
    cookies.set(legacyKey, 'invalid')
    expect(readThemeCookie(THEME_COOKIE_NAME)).toBeUndefined()
    migrateLegacyThemeCookie(THEME_COOKIE_NAME)
    expect(setCookie).not.toHaveBeenCalled()
  })

  it('retains the legacy preference when migration writes are blocked', () => {
    cookies.set(legacyKey, 'dark')
    vi.mocked(setCookie).mockImplementation(() => {})
    expect(() => migrateLegacyThemeCookie(THEME_COOKIE_NAME)).not.toThrow()
    expect(cookies.has(THEME_COOKIE_NAME)).toBe(false)
    expect(cookies.get(legacyKey)).toBe('dark')
    expect(readThemeCookie(THEME_COOKIE_NAME)).toBe('dark')
  })

  it('isolates an explicitly customized storage key', () => {
    cookies.set(legacyKey, 'dark')
    expect(readThemeCookie('custom-theme')).toBeUndefined()
    migrateLegacyThemeCookie('custom-theme')
    expect(setCookie).not.toHaveBeenCalled()
    stageThemeCookie('custom-theme', 'light')
    expect(readThemeCookie('custom-theme')).toBe('light')
    expect(cookies.has(THEME_COOKIE_NAME)).toBe(false)
  })

  it('rolls a staged selection back to its previous value', () => {
    cookies.set(THEME_COOKIE_NAME, 'light')
    const staged = stageThemeCookie(THEME_COOKIE_NAME, 'dark')
    expect(cookies.get(THEME_COOKIE_NAME)).toBe('dark')
    expect(staged.rollback()).toBe(true)
    expect(cookies.get(THEME_COOKIE_NAME)).toBe('light')
  })

  it('removes a staged cookie on rollback when none existed previously', () => {
    cookies.set(legacyKey, 'light')
    const staged = stageThemeCookie(THEME_COOKIE_NAME, 'dark')
    expect(staged.rollback()).toBe(true)
    expect(cookies.has(THEME_COOKIE_NAME)).toBe(false)
    expect(readThemeCookie(THEME_COOKIE_NAME)).toBe('light')
  })

  it('reports a refused write with rollback evidence', () => {
    cookies.set(THEME_COOKIE_NAME, 'light')
    vi.mocked(setCookie).mockImplementation(() => {})
    expect(() => stageThemeCookie(THEME_COOKIE_NAME, 'dark')).toThrow(
      expect.objectContaining({
        rollbackConfirmed: true,
        writeAttempted: true,
      })
    )
    expect(cookies.get(THEME_COOKIE_NAME)).toBe('light')
  })

  it('handles unreadable cookies without attempting an unsafe write', () => {
    vi.mocked(getCookie).mockImplementation(() => {
      throw new Error('Cookies unavailable')
    })
    expect(readThemeCookie(THEME_COOKIE_NAME)).toBeUndefined()
    expect(() => stageThemeCookie(THEME_COOKIE_NAME, 'dark')).toThrow(
      expect.objectContaining({
        rollbackConfirmed: false,
        writeAttempted: false,
      })
    )
    expect(setCookie).not.toHaveBeenCalled()
  })

  it('resets to system without resurrecting a retained legacy preference', () => {
    cookies.set(legacyKey, 'dark')
    resetThemeCookie(THEME_COOKIE_NAME)
    expect(readThemeCookie(THEME_COOKIE_NAME)).toBe('system')
  })

  it('cycles saved theme modes in light -> dark -> system -> light order', () => {
    expect(THEME_CYCLE_ORDER).toEqual(['light', 'dark', 'system'])
    expect(getNextTheme('light')).toBe('dark')
    expect(getNextTheme('dark')).toBe('system')
    expect(getNextTheme('system')).toBe('light')

    let current: 'light' | 'dark' | 'system' = 'light'
    const visited: Array<'light' | 'dark' | 'system'> = []
    for (let i = 0; i < 4; i += 1) {
      visited.push(current)
      current = getNextTheme(current)
    }
    expect(visited).toEqual(['light', 'dark', 'system', 'light'])
  })
})
