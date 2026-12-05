import type { TenantMembershipPublic, Token } from '@/api/generated'
import { apiRequest } from '@/lib/api-client'

export function getMyTenants(): Promise<TenantMembershipPublic[]> {
  return apiRequest<TenantMembershipPublic[]>('/tenants/me')
}

export function switchTenant(tenantId: string): Promise<Token> {
  return apiRequest<Token>('/tenants/switch', {
    method: 'POST',
    body: { tenant_id: tenantId },
  })
}
