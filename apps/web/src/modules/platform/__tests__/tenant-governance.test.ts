import { describe, expect, it } from 'vitest'
import {
  computeQuotaPercent,
  formatBytes,
  getAllowedLifecycleActions,
  getOverrideWindowStatus,
  mergeTenantModulesSearch,
  mergeTenantPlansSearch,
  mergeTenantsListSearch,
  mergeTenantTemplatesSearch,
  parseTenantModulesSearch,
  parseTenantPlansSearch,
  parseTenantsListSearch,
  parseTenantTemplatesSearch,
} from '@/modules/platform/tenants/tenant-helpers'

describe('tenant governance search helpers', () => {
  it('parses and merges /tenants/list search params cleanly with clearing support', () => {
    const initial = parseTenantsListSearch({
      keyword: 'acme',
      lifecycle_status: 'trial',
      expiring_in_days: '30',
      page: '3',
      page_size: '50',
    })
    expect(initial).toEqual({
      keyword: 'acme',
      lifecycle_status: 'trial',
      expiring_in_days: 30,
      page: 3,
      page_size: 50,
    })

    // Clearing keyword and switching expires_before overrides expiring_in_days
    const updated = mergeTenantsListSearch(initial, {
      keyword: undefined,
      expires_before: '2026-12-31',
      page: 1,
    })
    expect(updated).toEqual({
      lifecycle_status: 'trial',
      expires_before: '2026-12-31',
      page_size: 50,
    })
  })

  it('parses and merges /tenants/plans search params', () => {
    const parsed = parseTenantPlansSearch({
      keyword: 'pro',
      is_active: 'true',
      published: '1',
      type: '0',
      page: '2',
      page_size: '10',
    })
    expect(parsed).toEqual({
      keyword: 'pro',
      is_active: true,
      published: 1,
      type: 0,
      page: 2,
      page_size: 10,
    })

    const cleared = mergeTenantPlansSearch(parsed, {
      is_active: undefined,
      published: undefined,
      type: undefined,
      page: 1,
    })
    expect(cleared).toEqual({
      keyword: 'pro',
      page_size: 10,
    })
  })

  it('parses and merges /tenants/templates search params', () => {
    const parsed = parseTenantTemplatesSearch({
      keyword: 'default',
      is_active: 'false',
      page: '1',
      page_size: '20',
    })
    expect(parsed).toEqual({
      keyword: 'default',
      is_active: false,
    })

    const cleared = mergeTenantTemplatesSearch(parsed, {
      keyword: undefined,
      is_active: undefined,
    })
    expect(cleared).toEqual({})
  })

  it('parses and merges /tenants/modules search params', () => {
    const parsed = parseTenantModulesSearch({
      tab: 'tenants',
      tenant_id: 'tenant-123',
    })
    expect(parsed).toEqual({
      tab: 'tenants',
      tenant_id: 'tenant-123',
    })

    const switched = mergeTenantModulesSearch(parsed, {
      tab: 'registry',
      tenant_id: undefined,
    })
    expect(switched).toEqual({ tab: 'registry' })
  })
})

describe('tenant governance domain helpers', () => {
  it('formats bytes and computes bounded quota percentages', () => {
    expect(formatBytes(null)).toBe('—')
    expect(formatBytes(0)).toBe('0 B')
    expect(formatBytes(1024 * 1024)).toBe('1.0 MB')
    expect(formatBytes(5 * 1024 * 1024 * 1024)).toBe('5.0 GB')

    expect(computeQuotaPercent(5, null)).toBeNull()
    expect(computeQuotaPercent(25, 100)).toBe(25)
    expect(computeQuotaPercent(150, 100)).toBe(100)
  })

  it('returns valid lifecycle transitions per status', () => {
    expect(getAllowedLifecycleActions('trial')).toEqual([
      'convert_to_formal',
      'renew',
      'freeze',
      'archive',
    ])
    expect(getAllowedLifecycleActions('frozen')).toEqual([
      'unfreeze',
      'renew',
      'archive',
    ])
    expect(getAllowedLifecycleActions('archived')).toEqual([])
  })

  it('classifies module override time windows accurately', () => {
    const now = Date.UTC(2026, 5, 15, 12, 0, 0)
    expect(
      getOverrideWindowStatus({ starts_at: null, ends_at: null }, now),
    ).toBe('active')
    expect(
      getOverrideWindowStatus(
        {
          starts_at: new Date(now + 3600_000).toISOString(),
          ends_at: new Date(now + 7200_000).toISOString(),
        },
        now,
      ),
    ).toBe('scheduled')
    expect(
      getOverrideWindowStatus(
        {
          starts_at: new Date(now - 7200_000).toISOString(),
          ends_at: new Date(now - 3600_000).toISOString(),
        },
        now,
      ),
    ).toBe('expired')
  })
})
