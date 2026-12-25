import { describe, expect, it } from 'vitest'
import { resolveAssetUrl } from '@/lib/api-client'
import {
  AVATAR_MAX_SIZE_BYTES,
  validateAvatarFile,
} from '@/modules/platform/api/users'

describe('profile avatar validation and asset URL resolution', () => {
  it('accepts valid image files within the 5 MB size limit', () => {
    expect(
      validateAvatarFile({ name: 'avatar.png', type: 'image/png', size: 1024 }),
    ).toBeNull()
    expect(
      validateAvatarFile({
        name: 'PORTRAIT.JPG',
        type: 'image/jpeg',
        size: AVATAR_MAX_SIZE_BYTES,
      }),
    ).toBeNull()
    expect(
      validateAvatarFile({
        name: 'photo.webp',
        type: 'image/webp',
        size: 512_000,
      }),
    ).toBeNull()
    expect(
      validateAvatarFile({ name: 'anim.gif', type: 'image/gif', size: 2048 }),
    ).toBeNull()
  })

  it('rejects empty, unsupported, and oversized avatar files', () => {
    expect(
      validateAvatarFile({ name: 'empty.png', type: 'image/png', size: 0 }),
    ).toBe('empty')
    expect(
      validateAvatarFile({ name: 'doc.pdf', type: 'application/pdf', size: 500 }),
    ).toBe('type')
    expect(
      validateAvatarFile({ name: 'icon.svg', type: 'image/svg+xml', size: 500 }),
    ).toBe('type')
    expect(
      validateAvatarFile({
        name: 'spoof.png',
        type: 'text/plain',
        size: 500,
      }),
    ).toBe('type')
    expect(
      validateAvatarFile({
        name: 'huge.png',
        type: 'image/png',
        size: AVATAR_MAX_SIZE_BYTES + 1,
      }),
    ).toBe('size')
  })

  it('resolves avatar URLs across same-origin, cross-origin, and absolute forms', () => {
    expect(resolveAssetUrl(null)).toBeUndefined()
    expect(resolveAssetUrl('   ')).toBeUndefined()
    expect(
      resolveAssetUrl('/api/v1/files/abc/download', '/api/v1'),
    ).toBe('/api/v1/files/abc/download')
    expect(
      resolveAssetUrl(
        '/api/v1/files/abc/download',
        'https://api.synapse.local/api/v1',
      ),
    ).toBe('https://api.synapse.local/api/v1/files/abc/download')
    expect(
      resolveAssetUrl('https://cdn.example.com/a.png', '/api/v1'),
    ).toBe('https://cdn.example.com/a.png')
    expect(resolveAssetUrl('blob:http://localhost/123')).toBe(
      'blob:http://localhost/123',
    )
  })
})
