import { afterEach, describe, expect, it, vi } from 'vitest'
import { createUuid } from './uuid'

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('createUuid', () => {
  it('uses randomUUID when the secure-context API is available', () => {
    const randomUUID = vi.fn(() => '11111111-2222-4333-8444-555555555555')
    vi.stubGlobal('crypto', { randomUUID })

    expect(createUuid()).toBe('11111111-2222-4333-8444-555555555555')
    expect(randomUUID).toHaveBeenCalledOnce()
  })

  it('builds an RFC 4122 v4 UUID from getRandomValues over plain HTTP', () => {
    const getRandomValues = vi.fn(<T extends ArrayBufferView>(bytes: T): T => {
      new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength).fill(
        0xab
      )
      return bytes
    })
    vi.stubGlobal('crypto', { getRandomValues })

    expect(createUuid()).toBe('abababab-abab-4bab-abab-abababababab')
    expect(getRandomValues).toHaveBeenCalledOnce()
  })
})
