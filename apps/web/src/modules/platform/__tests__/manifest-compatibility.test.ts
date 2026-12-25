import { describe, expect, it } from 'vitest'
import type { BuildManifest } from '@/modules/build-manifest'
import { compareBuildManifests } from '@/modules/manifest-compatibility'

const baseManifest: BuildManifest = {
  schema_version: 2,
  edition: 'items',
  source_revision: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
  platform_contract_version: 1,
  platform_version: '1.0.0',
  modules: [
    {
      code: 'platform',
      version: '1.0.0',
      migration_namespace: 'platform',
      migration_heads: ['head1'],
      openapi_sha256: 'sha256:platform-a',
    },
    {
      code: 'items',
      version: '1.0.0',
      migration_namespace: 'items',
      migration_heads: ['items1'],
      openapi_sha256: 'sha256:items-a',
    },
  ],
  manifest_digest: 'sha256:digest-a',
}

describe('compareBuildManifests', () => {
  it('returns match when compiled and runtime manifests are identical', () => {
    const report = compareBuildManifests(baseManifest, { ...baseManifest })
    expect(report.status).toBe('match')
    expect(report.reasons).toHaveLength(0)
  })

  it('returns soft_drift when digest or openapi hash changes within same contract/edition', () => {
    const runtime: BuildManifest = {
      ...baseManifest,
      manifest_digest: 'sha256:digest-b',
      modules: [
        baseManifest.modules[0],
        { ...baseManifest.modules[1], openapi_sha256: 'sha256:items-b' },
      ],
    }
    const report = compareBuildManifests(baseManifest, runtime)
    expect(report.status).toBe('soft_drift')
    expect(report.driftedModules).toEqual(['items'])
  })

  it('returns critical on contract version, edition, or missing module mismatch', () => {
    const contractMismatch = compareBuildManifests(baseManifest, {
      ...baseManifest,
      platform_contract_version: 2,
    })
    expect(contractMismatch.status).toBe('critical')

    const editionMismatch = compareBuildManifests(baseManifest, {
      ...baseManifest,
      edition: 'core',
    })
    expect(editionMismatch.status).toBe('critical')

    const missingModule = compareBuildManifests(baseManifest, {
      ...baseManifest,
      modules: [baseManifest.modules[0]],
    })
    expect(missingModule.status).toBe('critical')
    expect(missingModule.missingModules).toEqual(['items'])
  })
})
