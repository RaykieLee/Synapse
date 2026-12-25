import type { BuildManifest } from './build-manifest'

export type ManifestCompatibilityStatus = 'match' | 'soft_drift' | 'critical'

export interface ManifestCompatibilityReport {
  status: ManifestCompatibilityStatus
  reasons: string[]
  compiledEdition: string
  runtimeEdition: string
  compiledContractVersion: number
  runtimeContractVersion: number
  compiledDigest: string
  runtimeDigest: string
  compiledRevision: string
  runtimeRevision: string
  missingModules: string[]
  driftedModules: string[]
}

export function compareBuildManifests(
  compiled: BuildManifest,
  runtime: BuildManifest,
): ManifestCompatibilityReport {
  const criticalReasons: string[] = []
  const driftReasons: string[] = []
  const missingModules: string[] = []
  const driftedModules: string[] = []

  if (compiled.platform_contract_version !== runtime.platform_contract_version) {
    criticalReasons.push(
      `Platform contract version mismatch (client v${compiled.platform_contract_version} vs server v${runtime.platform_contract_version})`,
    )
  }

  if (compiled.edition !== runtime.edition) {
    criticalReasons.push(
      `Edition mismatch (client "${compiled.edition}" vs server "${runtime.edition}")`,
    )
  }

  const runtimeModuleMap = new Map(
    runtime.modules.map((mod) => [mod.code, mod] as const),
  )

  for (const clientMod of compiled.modules) {
    const serverMod = runtimeModuleMap.get(clientMod.code)
    if (!serverMod) {
      missingModules.push(clientMod.code)
      criticalReasons.push(`Required module "${clientMod.code}" is missing on server`)
    } else if (clientMod.openapi_sha256 !== serverMod.openapi_sha256) {
      driftedModules.push(clientMod.code)
      driftReasons.push(`Module "${clientMod.code}" OpenAPI schema hash changed`)
    }
  }

  if (compiled.manifest_digest !== runtime.manifest_digest) {
    driftReasons.push('Build manifest digest differs from runtime server')
  }

  if (compiled.source_revision !== runtime.source_revision) {
    driftReasons.push('Source revision differs from runtime server')
  }

  const status: ManifestCompatibilityStatus =
    criticalReasons.length > 0
      ? 'critical'
      : driftReasons.length > 0
        ? 'soft_drift'
        : 'match'

  return {
    status,
    reasons: [...criticalReasons, ...driftReasons],
    compiledEdition: compiled.edition,
    runtimeEdition: runtime.edition,
    compiledContractVersion: compiled.platform_contract_version,
    runtimeContractVersion: runtime.platform_contract_version,
    compiledDigest: compiled.manifest_digest,
    runtimeDigest: runtime.manifest_digest,
    compiledRevision: compiled.source_revision,
    runtimeRevision: runtime.source_revision,
    missingModules,
    driftedModules,
  }
}
