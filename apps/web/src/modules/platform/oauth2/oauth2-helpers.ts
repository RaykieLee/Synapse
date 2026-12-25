import { ApiError } from '@/lib/api-client'
import { synapseQueryKey } from '@/lib/query-keys'

export function parseCsv(value: string | null | undefined): string[] {
  return (value ?? '')
    .split(',')
    .map((item) => item.trim())
    .filter((item) => item.length > 0)
}

export function joinCsv(values: string[]): string {
  return values
    .map((item) => item.trim())
    .filter(
      (item, index, array) => item.length > 0 && array.indexOf(item) === index
    )
    .join(',')
}

export function oauth2ClientToDraft(client: {
  client_id: string
  client_secret?: string | null
  name: string
  logo?: string | null
  description?: string | null
  access_token_validity_seconds?: number
  refresh_token_validity_seconds?: number
  authorized_grant_types?: string
  scopes?: string | null
  auto_approve_scopes?: string | null
  redirect_uris?: string | null
  authorities?: string | null
  resource_ids?: string | null
  additional_information?: string | null
  is_active?: boolean
}) {
  return {
    client_id: client.client_id,
    client_secret: '',
    name: client.name,
    logo: client.logo ?? '',
    description: client.description ?? '',
    access_token_validity_seconds: String(
      client.access_token_validity_seconds ?? 7200
    ),
    refresh_token_validity_seconds: String(
      client.refresh_token_validity_seconds ?? 2_592_000
    ),
    authorized_grant_types:
      client.authorized_grant_types ?? 'authorization_code,refresh_token',
    scopes: client.scopes ?? 'read,write',
    auto_approve_scopes: client.auto_approve_scopes ?? '',
    redirect_uris: (client.redirect_uris ?? '').split(',').join('\n'),
    authorities: client.authorities ?? '',
    resource_ids: client.resource_ids ?? '',
    additional_information: client.additional_information ?? '',
    is_active: client.is_active !== false,
  }
}

export function buildOAuth2ClientPayload(draft: {
  client_id: string
  client_secret: string
  name: string
  logo: string
  description: string
  access_token_validity_seconds: string
  refresh_token_validity_seconds: string
  authorized_grant_types: string
  scopes: string
  auto_approve_scopes: string
  redirect_uris: string
  authorities: string
  resource_ids: string
  additional_information: string
  is_active: boolean
}) {
  const payload: Record<string, unknown> = {
    client_id: draft.client_id.trim(),
    name: draft.name.trim(),
    logo: draft.logo.trim() || null,
    description: draft.description.trim() || null,
    access_token_validity_seconds:
      Number(draft.access_token_validity_seconds) || 7200,
    refresh_token_validity_seconds:
      Number(draft.refresh_token_validity_seconds) || 2_592_000,
    authorized_grant_types: draft.authorized_grant_types.trim(),
    scopes: draft.scopes.trim() || null,
    auto_approve_scopes: draft.auto_approve_scopes.trim() || null,
    redirect_uris: draft.redirect_uris
      .split('\n')
      .map((line) => line.trim())
      .filter((line) => line.length > 0)
      .join(','),
    authorities: draft.authorities.trim() || null,
    resource_ids: draft.resource_ids.trim() || null,
    additional_information: draft.additional_information.trim() || null,
    is_active: draft.is_active,
  }
  if (draft.client_secret.trim()) {
    payload.client_secret = draft.client_secret
  }
  return payload
}

export function validateOAuth2ClientDraft(draft: {
  client_id: string
  name: string
  redirect_uris: string
}): string | null {
  if (!draft.client_id.trim()) return 'CLIENT_ID_REQUIRED'
  if (!draft.name.trim()) return 'NAME_REQUIRED'
  const uris = draft.redirect_uris
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line.length > 0)
  if (uris.length === 0) return 'REDIRECT_URI_REQUIRED'
  for (const uri of uris) {
    if (!/^[a-zA-Z][a-zA-Z0-9+.-]*:\S+$/.test(uri))
      return 'REDIRECT_URI_INVALID'
  }
  return null
}

export function maskToken(token: string | null | undefined): string {
  if (!token) return '—'
  if (token.length <= 12) return `${token.slice(0, 4)}••••`
  return `${token.slice(0, 8)}••••${token.slice(-4)}`
}

export type OAuth2TokenState = 'active' | 'revoked' | 'expired'

export function resolveTokenState(
  token: { revoked_at?: string | null; expires_at: string },
  now: number
): OAuth2TokenState {
  if (token.revoked_at) return 'revoked'
  if (new Date(token.expires_at).getTime() < now) return 'expired'
  return 'active'
}

export function oauth2ClientsQueryKey(
  actorId: string | null | undefined,
  tenantId: string | null | undefined,
  params: Record<string, unknown> = {}
) {
  return synapseQueryKey(
    actorId,
    tenantId,
    null,
    'platform-oauth2-clients',
    params
  )
}

export function oauth2TokensQueryKey(
  actorId: string | null | undefined,
  tenantId: string | null | undefined,
  params: Record<string, unknown> = {}
) {
  return synapseQueryKey(
    actorId,
    tenantId,
    null,
    'platform-oauth2-tokens',
    params
  )
}

export function getOAuth2ErrorMessage(
  error: unknown,
  translate: (key: string) => string
): string {
  if (error instanceof ApiError) {
    if (error.status === 409) return translate('oauth2.error.conflict')
    if (error.status === 400 && /password/i.test(error.message)) {
      return translate('oauth2.error.passwordInvalid')
    }
    if (error.status === 400 && /redirect|uri/i.test(error.message)) {
      return translate('oauth2.error.redirectUriInvalid')
    }
    if (error.status === 403) return translate('oauth2.error.forbidden')
    if (error.status === 404) return translate('oauth2.error.notFound')
  }
  return translate('oauth2.error.generic')
}
