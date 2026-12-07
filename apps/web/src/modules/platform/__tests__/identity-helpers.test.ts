import {
  externalAccountsKey,
  externalAccountsPrefixKey,
  identityListKey,
  identityListPrefixKey,
  identityRunsKey,
  identityRunsPrefixKey,
  mergeIdentitySearch,
  type ExternalAccountsSearchParams,
  type IdentitySearchParams,
} from '@/modules/platform/identity/identity-helpers'
import { describe, expect, it } from 'vitest'

describe('identity query key prefixes and search normalization', () => {
  it('builds prefix keys that match filtered query keys for TanStack invalidation', () => {
    const listPrefix = identityListPrefixKey('actor-1', 'tenant-1')
    const listFull = identityListKey('actor-1', 'tenant-1', {
      keyword: 'kc',
      page: 2,
    })
    expect(listPrefix).toEqual([
      'synapse',
      'actor-1',
      'tenant-1',
      'tenant',
      'external-identity-connections',
    ])
    expect(listFull.slice(0, listPrefix.length)).toEqual([...listPrefix])

    const runsPrefix = identityRunsPrefixKey('actor-1', 'tenant-1', 'conn-1')
    const runsFull = identityRunsKey('actor-1', 'tenant-1', 'conn-1', 3)
    expect(runsFull.slice(0, runsPrefix.length)).toEqual([...runsPrefix])

    const accountsPrefix = externalAccountsPrefixKey('actor-1', 'tenant-1')
    const accountsFull = externalAccountsKey('actor-1', 'tenant-1', {
      status: 'linked',
      page: 2,
    })
    expect(accountsFull.slice(0, accountsPrefix.length)).toEqual([
      ...accountsPrefix,
    ])
  })

  it('isolates query prefixes by actor and tenant', () => {
    expect(identityListPrefixKey('actor-1', 'tenant-1')).not.toEqual(
      identityListPrefixKey('actor-2', 'tenant-1')
    )
    expect(identityListPrefixKey('actor-1', 'tenant-1')).not.toEqual(
      identityListPrefixKey('actor-1', 'tenant-2')
    )
  })

  it('resets page=1 and strips blank filters when merging search params', () => {
    const next = mergeIdentitySearch<IdentitySearchParams>(
      { keyword: '  old  ', social_type: 'keycloak', page: 3 },
      { keyword: '   ', page: 1 }
    )
    expect(next).toEqual({ social_type: 'keycloak' })

    const accountsNext = mergeIdentitySearch<ExternalAccountsSearchParams>(
      { status: 'linked', page: 2 },
      { status: undefined, page: 1 }
    )
    expect(accountsNext).toEqual({})
  })
})
