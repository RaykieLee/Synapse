/**
 * Canonical TanStack Query key helpers per docs/tenancy-contract.md §4:
 * ['synapse', actorUserId, tenantId ?? 'global', workspaceId ?? 'tenant', resourceType, ...normalizedParams]
 */

export type QueryScopeParam =
  | string
  | number
  | boolean
  | null
  | undefined
  | Record<string, unknown>

function normalizeParam(param: QueryScopeParam): unknown {
  if (param && typeof param === 'object' && !Array.isArray(param)) {
    return Object.fromEntries(
      Object.entries(param)
        .filter(([, value]) => value !== undefined)
        .sort(([a], [b]) => a.localeCompare(b)),
    )
  }
  return param
}

export function synapseQueryKey(
  actorUserId: string | null | undefined,
  tenantId: string | null | undefined,
  workspaceId: string | null | undefined,
  resourceType: string,
  ...params: QueryScopeParam[]
): readonly unknown[] {
  return [
    'synapse',
    actorUserId ?? 'anonymous',
    tenantId ?? 'global',
    workspaceId ?? 'tenant',
    resourceType,
    ...params.map(normalizeParam),
  ] as const
}

export function actorQueryPrefix(actorUserId: string | null | undefined) {
  return ['synapse', actorUserId ?? 'anonymous'] as const
}

export function tenantQueryPrefix(
  actorUserId: string | null | undefined,
  tenantId: string | null | undefined,
) {
  return ['synapse', actorUserId ?? 'anonymous', tenantId ?? 'global'] as const
}

export function workspaceQueryPrefix(
  actorUserId: string | null | undefined,
  tenantId: string | null | undefined,
  workspaceId: string | null | undefined,
) {
  return [
    'synapse',
    actorUserId ?? 'anonymous',
    tenantId ?? 'global',
    workspaceId ?? 'tenant',
  ] as const
}
