import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { readContextLook, saveContextLook } from './preferences'

const preferences = new Map<string, string>()
const currentKey = 'synapse.gateway.contextLook'
const legacyKey = 'magpie.ctxLook'

beforeEach(() => {
  preferences.clear()
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => preferences.get(key) ?? null,
    setItem: (key: string, value: string) => preferences.set(key, value),
  })
})

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('Synapse gateway context view preferences', () => {
  it('keeps the legacy grid preference on first load', () => {
    preferences.set(legacyKey, 'grid')
    expect(readContextLook()).toBe('grid')
    saveContextLook(readContextLook())
    expect(preferences.get(currentKey)).toBe('grid')
  })

  it('prefers the new namespace when the legacy choice differs', () => {
    preferences.set(currentKey, 'map')
    preferences.set(legacyKey, 'grid')
    expect(readContextLook()).toBe('map')
  })

  it('writes future changes only to the Synapse namespace', () => {
    preferences.set(legacyKey, 'grid')
    saveContextLook('map')
    expect(readContextLook()).toBe('map')
    expect(preferences.get(legacyKey)).toBe('grid')
  })

  it('falls back from invalid values to a valid legacy preference', () => {
    preferences.set(currentKey, 'invalid')
    preferences.set(legacyKey, 'grid')
    expect(readContextLook()).toBe('grid')
  })

  it('defaults to map when both preferences are absent or invalid', () => {
    expect(readContextLook()).toBe('map')
    preferences.set(currentKey, 'invalid')
    preferences.set(legacyKey, 'invalid')
    expect(readContextLook()).toBe('map')
  })

  it('keeps the page usable when browser storage is blocked', () => {
    vi.stubGlobal('localStorage', {
      getItem: () => {
        throw new Error('Storage unavailable')
      },
      setItem: () => {
        throw new Error('Storage unavailable')
      },
    })
    expect(readContextLook()).toBe('map')
    expect(() => saveContextLook('grid')).not.toThrow()
  })
})
