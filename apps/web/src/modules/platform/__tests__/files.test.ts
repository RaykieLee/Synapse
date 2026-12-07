import {
  formatFileSize,
  joinAllowedExtensions,
  parseAllowedExtensions,
  parseFilesSearch,
  storageChannelToDraft,
  validateUploadConfig,
} from '@/modules/platform/files/file-helpers'
import { describe, expect, it } from 'vitest'

describe('file-helpers', () => {
  it('formats file sizes in human readable units', () => {
    expect(formatFileSize(0)).toBe('0 B')
    expect(formatFileSize(512)).toBe('512 B')
    expect(formatFileSize(2048)).toBe('2.0 KB')
    expect(formatFileSize(5 * 1024 * 1024)).toBe('5.0 MB')
  })

  it('parses and joins allowed extensions', () => {
    expect(parseAllowedExtensions('jpg, PNG , pdf')).toEqual([
      'jpg',
      'png',
      'pdf',
    ])
    expect(parseAllowedExtensions('')).toEqual([])
    expect(joinAllowedExtensions(['jpg', 'png', 'jpg', ''])).toBe('jpg,png')
  })

  it('parses files search params', () => {
    expect(
      parseFilesSearch({
        keyword: ' report ',
        storage_provider: 's3',
        is_public: true,
      })
    ).toEqual({ keyword: 'report', storage_provider: 's3', is_public: true })
    expect(parseFilesSearch({ keyword: '', is_public: 'true' })).toEqual({})
  })

  it('validates upload config ranges', () => {
    const base = {
      max_size_mb: 10,
      presigned_url_expire_seconds: 600,
      allowed_extensions: 'jpg,png',
    }
    expect(validateUploadConfig(base)).toBeNull()
    expect(validateUploadConfig({ ...base, max_size_mb: 0 })).toBe(
      'MAX_SIZE_RANGE'
    )
    expect(validateUploadConfig({ ...base, max_size_mb: 2000 })).toBe(
      'MAX_SIZE_RANGE'
    )
    expect(
      validateUploadConfig({ ...base, presigned_url_expire_seconds: 10 })
    ).toBe('EXPIRE_RANGE')
    expect(validateUploadConfig({ ...base, allowed_extensions: ' ' })).toBe(
      'EXTENSIONS_REQUIRED'
    )
  })

  it('converts channel to draft without leaking the secret', () => {
    const draft = storageChannelToDraft({
      name: 'Main',
      code: 'main',
      provider: 's3',
      endpoint_url: 'https://example.test',
      region: null,
      bucket: 'synapse',
      access_key_id: 'ak',
      secret_access_key: '******',
      object_prefix: null,
      addressing_style: 'auto',
      auto_create_bucket: false,
      is_default: true,
      is_active: false,
      remark: null,
    })
    expect(draft.secret_access_key).toBe('')
    expect(draft.bucket).toBe('synapse')
    expect(draft.is_active).toBe(false)
    expect(draft.is_default).toBe(true)
  })
})
