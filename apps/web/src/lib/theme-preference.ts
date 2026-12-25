import { getCookie, setCookie, removeCookie } from '@/lib/cookies'

export type Theme = 'dark' | 'light' | 'system'
export type ThemeCookieStage = { rollback: () => boolean }

export const DEFAULT_THEME: Theme = 'system'
export const THEME_CYCLE_ORDER: readonly Theme[] = ['light', 'dark', 'system']
export const THEME_COOKIE_NAME = 'synapse-theme'

export function getNextTheme(current: Theme): Theme {
  switch (current) {
    case 'light':
      return 'dark'
    case 'dark':
      return 'system'
    case 'system':
    default:
      return 'light'
  }
}
const THEME_COOKIE_MAX_AGE = 60 * 60 * 24 * 365

type ThemeCookieFailure = Error & {
  cause?: unknown
  rollbackConfirmed: boolean
  writeAttempted: boolean
}

function readValidThemeCookie(storageKey: string): Theme | undefined {
  const savedTheme = getCookie(storageKey)
  return savedTheme === 'system' ||
    savedTheme === 'light' ||
    savedTheme === 'dark'
    ? savedTheme
    : undefined
}

export function readThemeCookie(storageKey: string): Theme | undefined {
  try {
    return readValidThemeCookie(storageKey)
  } catch {
    return undefined
  }
}

function restoreThemeCookie(storageKey: string, theme: string | undefined) {
  try {
    if (theme === undefined) removeCookie(storageKey)
    else setCookie(storageKey, theme, THEME_COOKIE_MAX_AGE)
    return getCookie(storageKey) === theme
  } catch {
    return false
  }
}

export function stageThemeCookie(
  storageKey: string,
  theme: Theme
): ThemeCookieStage {
  let previousTheme: string | undefined
  let writeAttempted = false

  try {
    previousTheme = getCookie(storageKey)
    writeAttempted = true
    setCookie(storageKey, theme, THEME_COOKIE_MAX_AGE)
    if (getCookie(storageKey) !== theme) {
      throw new Error('Theme cookie write was not confirmed.')
    }
  } catch (cause) {
    const rollbackConfirmed = writeAttempted
      ? restoreThemeCookie(storageKey, previousTheme)
      : false
    const failure = new Error(
      'Theme cookie write could not be confirmed.'
    ) as ThemeCookieFailure
    Object.assign(failure, { cause, rollbackConfirmed, writeAttempted })
    throw failure
  }

  return { rollback: () => restoreThemeCookie(storageKey, previousTheme) }
}

export function resetThemeCookie(storageKey: string): void {
  // Persist the default theme explicitly in the theme cookie.
  stageThemeCookie(storageKey, DEFAULT_THEME)
}
