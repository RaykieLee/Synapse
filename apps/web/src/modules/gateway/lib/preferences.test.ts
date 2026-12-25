import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { readContextLook, saveContextLook } from './preferences'

const preferences = new Map<string, string>()
const currentKey = 'synapse.gateway.contextLook'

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
  it('reads and writes the context look in the Synapse namespace', () => {
    saveContextLook('grid')
    expect(preferences.get(currentKey)).toBe('grid')
    expect(readContextLook()).toBe('grid')
    saveContextLook('map')
    expect(preferences.get(currentKey)).toBe('map')
    expect(readContextLook()).toBe('map')
  })

  it('defaults to map when the preference is absent or invalid', () => {
    expect(readContextLook()).toBe('map')
    preferences.set(currentKey, 'invalid')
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
