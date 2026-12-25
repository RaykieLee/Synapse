import {
  directoryMetadataKey,
  normalizeDirectoryIds,
  splitDirectoryIds,
} from '@/modules/platform/identity-provenance/directory-query'
import { describe, expect, it } from 'vitest'

describe('directory provenance query scope', () => {
  it('sorts and deduplicates ids for stable cache keys', () => {
    expect(normalizeDirectoryIds(['dept-b', 'dept-a', 'dept-b'])).toEqual([
      'dept-a',
      'dept-b',
    ])
    expect(
      directoryMetadataKey('actor-1', 'tenant-1', 'department', [
        'dept-b',
        'dept-a',
        'dept-a',
      ])
    ).toEqual([
      'synapse',
      'actor-1',
      'tenant-1',
      'tenant',
      'directory-metadata',
      'department',
      'dept-a,dept-b',
    ])
  })

  it('isolates metadata by actor, tenant, and object type', () => {
    const baseKey = directoryMetadataKey('actor-1', 'tenant-1', 'user', ['u-1'])
    expect(
      directoryMetadataKey('actor-2', 'tenant-1', 'user', ['u-1'])
    ).not.toEqual(baseKey)
    expect(
      directoryMetadataKey('actor-1', 'tenant-2', 'user', ['u-1'])
    ).not.toEqual(baseKey)
    expect(
      directoryMetadataKey('actor-1', 'tenant-1', 'post', ['u-1'])
    ).not.toEqual(baseKey)
  })

  it('chunks ids within the directory API limit', () => {
    const ids = Array.from({ length: 401 }, (_, index) => `object-${index}`)
    const batches = splitDirectoryIds(ids)
    expect(batches.map((batch) => batch.length)).toEqual([200, 200, 1])
    expect(batches.flat()).toEqual(ids)
    expect(splitDirectoryIds([])).toEqual([])
  })
})
