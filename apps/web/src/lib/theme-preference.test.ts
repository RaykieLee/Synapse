import { beforeEach, describe, expect, it, vi } from 'vitest'
import { getCookie, setCookie, removeCookie } from '@/lib/cookies'
import {
  THEME_COOKIE_NAME,
  THEME_CYCLE_ORDER,
  getNextTheme,
  readThemeCookie,
  resetThemeCookie,
  stageThemeCookie,
} from '@/lib/theme-preference'

vi.mock('@/lib/cookies')

const cookies = new Map<string, string>()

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

describe('Synapse theme preference', () => {
  it('reads a valid saved theme without writing during initialization', () => {
    cookies.set(THEME_COOKIE_NAME, 'dark')
    expect(readThemeCookie(THEME_COOKIE_NAME)).toBe('dark')
    expect(setCookie).not.toHaveBeenCalled()
  })

  it('ignores invalid or missing preferences', () => {
    expect(readThemeCookie(THEME_COOKIE_NAME)).toBeUndefined()
    cookies.set(THEME_COOKIE_NAME, 'invalid')
    expect(readThemeCookie(THEME_COOKIE_NAME)).toBeUndefined()
    expect(setCookie).not.toHaveBeenCalled()
  })

  it('isolates an explicitly customized storage key', () => {
    cookies.set(THEME_COOKIE_NAME, 'dark')
    expect(readThemeCookie('custom-theme')).toBeUndefined()
    stageThemeCookie('custom-theme', 'light')
    expect(readThemeCookie('custom-theme')).toBe('light')
    expect(readThemeCookie(THEME_COOKIE_NAME)).toBe('dark')
  })

  it('rolls a staged selection back to its previous value', () => {
    cookies.set(THEME_COOKIE_NAME, 'light')
    const staged = stageThemeCookie(THEME_COOKIE_NAME, 'dark')
    expect(cookies.get(THEME_COOKIE_NAME)).toBe('dark')
    expect(staged.rollback()).toBe(true)
    expect(cookies.get(THEME_COOKIE_NAME)).toBe('light')
  })

  it('removes a staged cookie on rollback when none existed previously', () => {
    const staged = stageThemeCookie(THEME_COOKIE_NAME, 'dark')
    expect(staged.rollback()).toBe(true)
    expect(cookies.has(THEME_COOKIE_NAME)).toBe(false)
    expect(readThemeCookie(THEME_COOKIE_NAME)).toBeUndefined()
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

  it('resets the theme cookie back to system', () => {
    cookies.set(THEME_COOKIE_NAME, 'dark')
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
