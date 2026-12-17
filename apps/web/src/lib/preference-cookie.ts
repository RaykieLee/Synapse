import { getCookie, removeCookie, setCookie } from '@/lib/cookies'

export type PreferenceCookieStage = { rollback: () => boolean }

type PreferenceCookieFailure = Error & {
  cause?: unknown
  rollbackConfirmed: boolean
  writeAttempted: boolean
}

function restorePreferenceCookie(
  name: string,
  previousValue: string | undefined,
  maxAge: number
): boolean {
  try {
    if (previousValue === undefined) removeCookie(name)
    else setCookie(name, previousValue, maxAge)
    return getCookie(name) === previousValue
  } catch {
    return false
  }
}

export function stagePreferenceCookie(
  name: string,
  value: string,
  maxAge: number
): PreferenceCookieStage {
  let previousValue: string | undefined
  let writeAttempted = false

  try {
    previousValue = getCookie(name)
    writeAttempted = true
    setCookie(name, value, maxAge)
    if (getCookie(name) !== value) {
      throw new Error('Preference cookie write was not confirmed.')
    }
  } catch (cause) {
    const rollbackConfirmed = writeAttempted
      ? restorePreferenceCookie(name, previousValue, maxAge)
      : false
    const failure = new Error(
      'Preference cookie write could not be confirmed.'
    ) as PreferenceCookieFailure
    Object.assign(failure, { cause, rollbackConfirmed, writeAttempted })
    throw failure
  }

  return {
    rollback: () => restorePreferenceCookie(name, previousValue, maxAge),
  }
}
