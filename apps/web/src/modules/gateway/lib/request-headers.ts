import type { ProviderRequestHeader } from '@/modules/gateway/api/gateway'

export function normalizeProviderRequestHeaders(
  headers: ProviderRequestHeader[],
): ProviderRequestHeader[] {
  return headers
    .map((header) => ({
      name: header.name.trim(),
      value: header.value.trim(),
    }))
    .filter((header) => header.name.length > 0)
}
