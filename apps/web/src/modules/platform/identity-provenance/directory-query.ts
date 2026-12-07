import { useQuery } from '@tanstack/react-query'
import {
  getDirectoryMetadata,
  type DirectoryObjectType,
} from '@/modules/platform/api/directory'
import { synapseQueryKey } from '@/lib/query-keys'

export function normalizeDirectoryIds(internalIds: string[]): string[] {
  return [...new Set(internalIds)].sort()
}

export function directoryMetadataKey(
  actorId: string | null | undefined,
  tenantId: string | null | undefined,
  objectType: DirectoryObjectType,
  internalIds: string[]
) {
  return synapseQueryKey(
    actorId,
    tenantId,
    null,
    'directory-metadata',
    objectType,
    normalizeDirectoryIds(internalIds).join(',')
  )
}

export function splitDirectoryIds(
  internalIds: string[],
  batchSize = 200
): string[][] {
  const batches: string[][] = []
  for (let offset = 0; offset < internalIds.length; offset += batchSize) {
    batches.push(internalIds.slice(offset, offset + batchSize))
  }
  return batches
}

export function useDirectoryMetadata(
  actorId: string | null | undefined,
  tenantId: string | null | undefined,
  objectType: DirectoryObjectType,
  internalIds: string[],
  enabled: boolean
) {
  const normalizedIds = normalizeDirectoryIds(internalIds)

  return useQuery({
    queryKey: directoryMetadataKey(
      actorId,
      tenantId,
      objectType,
      normalizedIds
    ),
    queryFn: async () => {
      const pages = await Promise.all(
        splitDirectoryIds(normalizedIds).map((ids) =>
          getDirectoryMetadata(objectType, ids)
        )
      )
      return pages.flatMap((page) => page.items)
    },
    enabled: enabled && normalizedIds.length > 0,
    retry: false,
    staleTime: 60_000,
  })
}
