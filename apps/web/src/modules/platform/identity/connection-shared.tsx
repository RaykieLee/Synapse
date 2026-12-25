import type {
  IdentityCheckResult,
  IdentityTestResult,
  SocialClient,
  SocialClientInput,
} from '@/modules/platform/api/identity'
import {
  CheckCircle2,
  CircleAlert,
  Clock3,
  Loader2,
  XCircle,
} from 'lucide-react'
import { useI18n } from '@/lib/i18n'
import { cn } from '@/lib/utils'
import { Badge } from '@/components/ui/badge'
import { getIdentityErrorMessage } from './identity-helpers'

export interface ConnectionDraft {
  name: string
  code: string
  social_type: string
  client_id: string
  client_secret: string
  issuer: string
  discovery_url: string
  redirect_uri: string
  frontend_login_url: string
  scopes: string
  claim_mapping: string
  required_source: string
  login_enabled: boolean
  auto_provision: boolean
  is_active: boolean
  sync_client_id: string
  sync_client_secret: string
  sync_use_login_credentials: boolean
  sync_enabled: boolean
  sync_schedule_enabled: boolean
  sync_interval_seconds: string
  remark: string
  current_password?: string
}

export const SOURCE_TYPE_PRESETS = [
  'keycloak',
  'oidc',
  'feishu',
  'dingtalk',
  'wecom',
] as const

export function emptyDraft(): ConnectionDraft {
  return {
    name: '',
    code: '',
    social_type: 'keycloak',
    client_id: '',
    client_secret: '',
    issuer: '',
    discovery_url: '',
    redirect_uri: '',
    frontend_login_url: '',
    scopes: 'openid profile email',
    claim_mapping: '{}',
    required_source: '',
    login_enabled: false,
    auto_provision: false,
    is_active: true,
    sync_client_id: '',
    sync_client_secret: '',
    sync_use_login_credentials: true,
    sync_enabled: false,
    sync_schedule_enabled: false,
    sync_interval_seconds: '900',
    remark: '',
  }
}

export function toDraft(client?: SocialClient | null): ConnectionDraft {
  if (!client) return emptyDraft()
  return {
    name: client.name,
    code: client.code ?? '',
    social_type: client.social_type,
    client_id: client.client_id,
    client_secret: '',
    issuer: client.issuer ?? '',
    discovery_url: client.discovery_url ?? '',
    redirect_uri: client.redirect_uri ?? '',
    frontend_login_url: client.frontend_login_url ?? '',
    scopes: client.scopes,
    claim_mapping: JSON.stringify(client.claim_mapping ?? {}, null, 2),
    required_source: client.required_source ?? '',
    login_enabled: client.login_enabled,
    auto_provision: client.auto_provision,
    is_active: client.is_active,
    sync_client_id: client.sync_client_id ?? '',
    sync_client_secret: '',
    sync_use_login_credentials: client.sync_use_login_credentials,
    sync_enabled: client.sync_enabled,
    sync_schedule_enabled: client.sync_schedule_enabled,
    sync_interval_seconds: String(client.sync_interval_seconds ?? 900),
    remark: client.remark ?? '',
  }
}

export function buildConnectionPayload(
  draft: ConnectionDraft,
  client: SocialClient | null
): Partial<SocialClientInput> {
  let mapping: unknown
  try {
    mapping = JSON.parse(draft.claim_mapping || '{}')
  } catch {
    throw new Error('CLAIM_MAPPING_INVALID')
  }
  if (!mapping || Array.isArray(mapping) || typeof mapping !== 'object') {
    throw new Error('CLAIM_MAPPING_INVALID')
  }
  const interval = Number(draft.sync_interval_seconds)
  if (!Number.isInteger(interval) || interval < 60 || interval > 86400) {
    throw new Error('SYNC_INTERVAL_INVALID')
  }
  if (
    draft.sync_enabled &&
    !draft.sync_use_login_credentials &&
    (!draft.sync_client_id.trim() ||
      (!client?.sync_client_secret && !draft.sync_client_secret.trim()))
  ) {
    throw new Error('SYNC_SECRET_REQUIRED')
  }
  if (
    draft.login_enabled &&
    !draft.client_secret.trim() &&
    !client?.client_secret
  ) {
    throw new Error('LOGIN_SECRET_REQUIRED')
  }

  const body: Partial<SocialClientInput> = {
    name: draft.name.trim(),
    code: draft.code.trim(),
    social_type: draft.social_type.trim(),
    protocol: 'oidc',
    user_type: 'admin',
    client_id: draft.client_id.trim(),
    is_active: draft.is_active,
    remark: draft.remark.trim() || null,
    issuer: draft.issuer.trim() || null,
    discovery_url: draft.discovery_url.trim() || null,
    redirect_uri: draft.redirect_uri.trim() || null,
    frontend_login_url: draft.frontend_login_url.trim() || null,
    scopes: draft.scopes.trim(),
    login_enabled: draft.login_enabled,
    auto_provision: draft.auto_provision,
    required_source: draft.required_source.trim() || null,
    claim_mapping: mapping as Record<string, unknown>,
    sync_client_id: draft.sync_use_login_credentials
      ? null
      : draft.sync_client_id.trim() || null,
    sync_use_login_credentials: draft.sync_use_login_credentials,
    sync_enabled: draft.sync_enabled,
    sync_schedule_enabled: draft.sync_schedule_enabled,
    sync_interval_seconds: interval,
  }
  if (draft.client_secret.trim()) {
    body.client_secret = draft.client_secret.trim()
  }
  if (draft.sync_client_secret.trim() && !draft.sync_use_login_credentials) {
    body.sync_client_secret = draft.sync_client_secret.trim()
  }
  if (
    client &&
    (draft.client_secret.trim() || draft.sync_client_secret.trim())
  ) {
    if (!draft.current_password?.trim()) {
      throw new Error('CURRENT_PASSWORD_REQUIRED')
    }
    body.current_password = draft.current_password.trim()
  }
  return body
}

export function resolveConnectionFormError(
  error: unknown,
  translate: (key: string) => string
): string {
  if (error instanceof Error) {
    switch (error.message) {
      case 'CLAIM_MAPPING_INVALID':
        return translate('identity.form.jsonInvalid')
      case 'SYNC_INTERVAL_INVALID':
        return translate('identity.form.syncIntervalInvalid')
      case 'CURRENT_PASSWORD_REQUIRED':
        return translate('identity.form.secretPasswordRequired')
      case 'SYNC_SECRET_REQUIRED':
        return translate('identity.form.syncSecretRequired')
      case 'LOGIN_SECRET_REQUIRED':
        return translate('identity.form.loginSecretRequired')
    }
  }
  return getIdentityErrorMessage(error, translate)
}

export function getTestCheckResult(
  result: IdentityTestResult | undefined,
  capability: 'login' | 'sync'
): IdentityCheckResult | undefined {
  if (!result) return undefined
  const nested = result[capability]
  if (nested && typeof nested === 'object' && 'ok' in nested) {
    return nested as IdentityCheckResult
  }
  if ('ok' in result && typeof result.ok === 'boolean') {
    return result as unknown as IdentityCheckResult
  }
  return undefined
}

export function CapabilityBadge({
  enabled,
  label,
}: {
  enabled: boolean
  label: string
}) {
  const { t } = useI18n()
  return (
    <Badge
      variant={enabled ? 'outline' : 'secondary'}
      className={cn(
        'gap-1.5 font-normal',
        enabled
          ? 'border-emerald-200 bg-emerald-50/70 text-emerald-700 dark:border-emerald-900 dark:bg-emerald-950/60 dark:text-emerald-300'
          : 'text-muted-foreground'
      )}
    >
      <span
        className={cn(
          'size-1.5 rounded-full',
          enabled ? 'bg-emerald-500' : 'bg-muted-foreground/50'
        )}
        aria-hidden='true'
      />
      <span>
        {label}:{' '}
        {enabled
          ? t('identity.connections.enabled')
          : t('identity.connections.disabled')}
      </span>
    </Badge>
  )
}

export function SyncStatusBadge({ status }: { status: string }) {
  const { t } = useI18n()
  const key = `identity.sync.status.${status}`
  const label = t(key) === key ? status : t(key)

  const icon =
    status === 'succeeded' ? (
      <CheckCircle2 className='size-3 text-emerald-600 dark:text-emerald-400' />
    ) : status === 'partial' ? (
      <CircleAlert className='size-3 text-amber-600 dark:text-amber-400' />
    ) : status === 'failed' ? (
      <XCircle className='size-3 text-destructive' />
    ) : status === 'running' ||
      status === 'collecting' ||
      status === 'applying' ? (
      <Loader2 className='size-3 animate-spin text-sky-600 dark:text-sky-400' />
    ) : (
      <Clock3 className='size-3 text-muted-foreground' />
    )

  return (
    <Badge
      variant={status === 'failed' ? 'destructive' : 'outline'}
      className={cn(
        'gap-1 font-normal',
        status === 'succeeded' &&
          'border-emerald-200 bg-emerald-50/70 text-emerald-700 dark:border-emerald-900 dark:bg-emerald-950/60 dark:text-emerald-300',
        status === 'partial' &&
          'border-amber-200 bg-amber-50/70 text-amber-800 dark:border-amber-900 dark:bg-amber-950/60 dark:text-amber-300'
      )}
    >
      <span aria-hidden='true'>{icon}</span>
      <span>{label}</span>
    </Badge>
  )
}
