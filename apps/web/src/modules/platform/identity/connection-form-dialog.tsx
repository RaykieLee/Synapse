import { useState } from 'react'
import type { SocialClient } from '@/modules/platform/api/identity'
import { ErrorBox } from '@/modules/platform/tenants/tenant-shared'
import { Loader2, ShieldAlert } from 'lucide-react'
import { useI18n } from '@/lib/i18n'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { Textarea } from '@/components/ui/textarea'
import { type ConnectionDraft, toDraft } from './connection-shared'

type FormTab = 'basic' | 'login' | 'sync'

export function ConnectionFormDialog({
  open,
  client,
  error,
  saving,
  onOpenChange,
  onSave,
}: {
  open: boolean
  client: SocialClient | null
  error: string | null
  saving: boolean
  onOpenChange: (open: boolean) => void
  onSave: (draft: ConnectionDraft) => void
}) {
  const { t } = useI18n()
  const [activeTab, setActiveTab] = useState<FormTab>('basic')
  const [draft, setDraft] = useState<ConnectionDraft>(() =>
    toDraft(client ?? undefined)
  )
  const [currentPassword, setCurrentPassword] = useState('')

  const update = <K extends keyof ConnectionDraft>(
    key: K,
    value: ConnectionDraft[K]
  ) => setDraft((previous) => ({ ...previous, [key]: value }))

  const hasExistingLoginSecret = Boolean(client?.client_secret)
  const hasExistingSyncSecret = Boolean(client?.sync_client_secret)
  const isRotatingSecret = Boolean(
    client &&
    (draft.client_secret.trim() ||
      (!draft.sync_use_login_credentials && draft.sync_client_secret.trim()))
  )

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className='max-h-[92vh] overflow-y-auto sm:max-w-2xl'>
        <DialogHeader>
          <DialogTitle>
            {t(
              client ? 'identity.form.editTitle' : 'identity.form.createTitle'
            )}
          </DialogTitle>
        </DialogHeader>

        <form
          onSubmit={(event) => {
            event.preventDefault()
            onSave({
              ...draft,
              current_password: currentPassword,
            })
          }}
          className='space-y-4'
        >
          {error && <ErrorBox message={error} />}

          <Tabs
            value={activeTab}
            onValueChange={(value) => setActiveTab(value as FormTab)}
            className='space-y-4'
          >
            <TabsList className='grid h-auto w-full grid-cols-3'>
              <TabsTrigger value='basic'>
                {t('identity.form.tabs.basic')}
              </TabsTrigger>
              <TabsTrigger value='login'>
                {t('identity.form.tabs.login')}
              </TabsTrigger>
              <TabsTrigger value='sync'>
                {t('identity.form.tabs.sync')}
              </TabsTrigger>
            </TabsList>

            <TabsContent value='basic' className='space-y-4'>
              <div className='grid gap-4 sm:grid-cols-2'>
                <div className='space-y-1.5'>
                  <Label htmlFor='identity-name'>
                    {t('identity.form.name')} *
                  </Label>
                  <Input
                    id='identity-name'
                    required
                    maxLength={100}
                    value={draft.name}
                    onChange={(event) => update('name', event.target.value)}
                  />
                </div>
                <div className='space-y-1.5'>
                  <Label htmlFor='identity-code'>
                    {t('identity.form.code')} *
                  </Label>
                  <Input
                    id='identity-code'
                    required
                    maxLength={64}
                    placeholder='e.g. oa-keycloak'
                    value={draft.code}
                    onChange={(event) => update('code', event.target.value)}
                  />
                </div>
                <div className='space-y-1.5'>
                  <Label htmlFor='identity-type'>
                    {t('identity.connections.sourceType')} *
                  </Label>
                  <Input
                    id='identity-type'
                    required
                    maxLength={50}
                    value={draft.social_type}
                    onChange={(event) =>
                      update('social_type', event.target.value)
                    }
                  />
                </div>
                <div className='space-y-1.5'>
                  <Label htmlFor='identity-client-id'>
                    {t('identity.form.clientId')} *
                  </Label>
                  <Input
                    id='identity-client-id'
                    required
                    maxLength={255}
                    value={draft.client_id}
                    onChange={(event) =>
                      update('client_id', event.target.value)
                    }
                  />
                </div>
              </div>

              <label
                className='flex min-h-11 items-center justify-between gap-3 rounded-lg border px-3 py-2 text-sm'
                htmlFor='identity-active'
              >
                <span>{t('identity.form.isActive')}</span>
                <Switch
                  id='identity-active'
                  checked={draft.is_active}
                  onCheckedChange={(value) => update('is_active', value)}
                />
              </label>

              <div className='space-y-1.5'>
                <Label htmlFor='identity-remark'>
                  {t('identity.form.remark')}
                </Label>
                <Input
                  id='identity-remark'
                  maxLength={255}
                  value={draft.remark}
                  onChange={(event) => update('remark', event.target.value)}
                />
              </div>
            </TabsContent>

            <TabsContent value='login' className='space-y-4'>
              <div className='grid gap-3 sm:grid-cols-2'>
                <label
                  className='flex min-h-11 items-center justify-between gap-3 rounded-lg border px-3 py-2 text-sm'
                  htmlFor='identity-login-enabled'
                >
                  <span>{t('identity.form.loginEnabled')}</span>
                  <Switch
                    id='identity-login-enabled'
                    checked={draft.login_enabled}
                    onCheckedChange={(value) => update('login_enabled', value)}
                  />
                </label>
                <label
                  className='flex min-h-11 items-center justify-between gap-3 rounded-lg border px-3 py-2 text-sm'
                  htmlFor='identity-provision'
                >
                  <span>{t('identity.form.autoProvision')}</span>
                  <Switch
                    id='identity-provision'
                    checked={draft.auto_provision}
                    onCheckedChange={(value) => update('auto_provision', value)}
                  />
                </label>
              </div>

              <div className='grid gap-4 sm:grid-cols-2'>
                <div className='space-y-1.5'>
                  <Label htmlFor='identity-issuer'>
                    {t('identity.form.issuer')}
                  </Label>
                  <Input
                    id='identity-issuer'
                    type='url'
                    value={draft.issuer}
                    onChange={(event) => update('issuer', event.target.value)}
                  />
                </div>
                <div className='space-y-1.5'>
                  <Label htmlFor='identity-discovery'>
                    {t('identity.form.discovery')}
                  </Label>
                  <Input
                    id='identity-discovery'
                    type='url'
                    value={draft.discovery_url}
                    onChange={(event) =>
                      update('discovery_url', event.target.value)
                    }
                  />
                </div>
                <div className='space-y-1.5'>
                  <Label htmlFor='identity-redirect'>
                    {t('identity.form.redirect')}
                  </Label>
                  <Input
                    id='identity-redirect'
                    type='url'
                    value={draft.redirect_uri}
                    onChange={(event) =>
                      update('redirect_uri', event.target.value)
                    }
                  />
                </div>
                <div className='space-y-1.5'>
                  <Label htmlFor='identity-frontend-url'>
                    {t('identity.form.frontendUrl')}
                  </Label>
                  <Input
                    id='identity-frontend-url'
                    type='url'
                    value={draft.frontend_login_url}
                    onChange={(event) =>
                      update('frontend_login_url', event.target.value)
                    }
                  />
                </div>
                <div className='space-y-1.5'>
                  <Label htmlFor='identity-scopes'>
                    {t('identity.form.scopes')}
                  </Label>
                  <Input
                    id='identity-scopes'
                    value={draft.scopes}
                    onChange={(event) => update('scopes', event.target.value)}
                  />
                </div>
                <div className='space-y-1.5'>
                  <Label htmlFor='identity-source'>
                    {t('identity.form.requiredSource')}
                  </Label>
                  <Input
                    id='identity-source'
                    maxLength={64}
                    value={draft.required_source}
                    onChange={(event) =>
                      update('required_source', event.target.value)
                    }
                  />
                </div>
                <div className='space-y-1.5 sm:col-span-2'>
                  <Label htmlFor='identity-secret'>
                    {t('identity.form.clientSecret')}
                  </Label>
                  {hasExistingLoginSecret && (
                    <p className='text-xs text-muted-foreground'>
                      {t('identity.form.secretConfigured')}
                    </p>
                  )}
                  <Input
                    id='identity-secret'
                    type='password'
                    autoComplete='new-password'
                    placeholder={
                      hasExistingLoginSecret
                        ? t('identity.form.replaceSecret')
                        : undefined
                    }
                    value={draft.client_secret}
                    onChange={(event) =>
                      update('client_secret', event.target.value)
                    }
                  />
                </div>
                <div className='space-y-1.5 sm:col-span-2'>
                  <Label htmlFor='identity-claims'>
                    {t('identity.form.claimMapping')}
                  </Label>
                  <Textarea
                    id='identity-claims'
                    rows={4}
                    value={draft.claim_mapping}
                    onChange={(event) =>
                      update('claim_mapping', event.target.value)
                    }
                    className='font-mono text-xs'
                    spellCheck={false}
                  />
                </div>
              </div>

              <p className='rounded-md bg-muted/40 p-3 text-xs text-muted-foreground'>
                {t('identity.detail.scopeNote')}
              </p>
            </TabsContent>

            <TabsContent value='sync' className='space-y-4'>
              <div className='grid gap-3'>
                <label
                  className='flex min-h-11 items-center justify-between gap-3 rounded-lg border px-3 py-2 text-sm'
                  htmlFor='identity-sync-enabled'
                >
                  <span>{t('identity.form.syncEnabled')}</span>
                  <Switch
                    id='identity-sync-enabled'
                    checked={draft.sync_enabled}
                    onCheckedChange={(value) => update('sync_enabled', value)}
                  />
                </label>
                <label
                  className='flex min-h-11 items-center justify-between gap-3 rounded-lg border px-3 py-2 text-sm'
                  htmlFor='identity-reuse-login'
                >
                  <span>{t('identity.form.reuseLogin')}</span>
                  <Switch
                    id='identity-reuse-login'
                    checked={draft.sync_use_login_credentials}
                    onCheckedChange={(value) =>
                      update('sync_use_login_credentials', value)
                    }
                  />
                </label>
                <label
                  className='flex min-h-11 items-center justify-between gap-3 rounded-lg border px-3 py-2 text-sm'
                  htmlFor='identity-schedule-enabled'
                >
                  <span>{t('identity.form.syncScheduleEnabled')}</span>
                  <Switch
                    id='identity-schedule-enabled'
                    checked={draft.sync_schedule_enabled}
                    onCheckedChange={(value) =>
                      update('sync_schedule_enabled', value)
                    }
                  />
                </label>
              </div>

              <div className='grid gap-4 sm:grid-cols-2'>
                <div className='space-y-1.5 sm:col-span-2'>
                  <Label htmlFor='identity-sync-interval'>
                    {t('identity.form.syncInterval')}
                  </Label>
                  <Input
                    id='identity-sync-interval'
                    type='number'
                    min={60}
                    max={86400}
                    value={draft.sync_interval_seconds}
                    onChange={(event) =>
                      update('sync_interval_seconds', event.target.value)
                    }
                  />
                </div>
                {!draft.sync_use_login_credentials && (
                  <>
                    <div className='space-y-1.5'>
                      <Label htmlFor='identity-sync-client'>
                        {t('identity.form.syncClientId')} *
                      </Label>
                      <Input
                        id='identity-sync-client'
                        value={draft.sync_client_id}
                        onChange={(event) =>
                          update('sync_client_id', event.target.value)
                        }
                      />
                    </div>
                    <div className='space-y-1.5'>
                      <Label htmlFor='identity-sync-secret'>
                        {t('identity.form.syncClientSecret')}
                      </Label>
                      {hasExistingSyncSecret && (
                        <p className='text-xs text-muted-foreground'>
                          {t('identity.form.secretConfigured')}
                        </p>
                      )}
                      <Input
                        id='identity-sync-secret'
                        type='password'
                        autoComplete='new-password'
                        placeholder={
                          hasExistingSyncSecret
                            ? t('identity.form.replaceSecret')
                            : undefined
                        }
                        value={draft.sync_client_secret}
                        onChange={(event) =>
                          update('sync_client_secret', event.target.value)
                        }
                      />
                    </div>
                  </>
                )}
              </div>

              <p className='rounded-md bg-muted/40 p-3 text-xs text-muted-foreground'>
                {t('identity.detail.sourceNote')}
              </p>
            </TabsContent>
          </Tabs>

          {isRotatingSecret && (
            <div className='space-y-2 rounded-lg border border-amber-200 bg-amber-50/70 p-3 dark:border-amber-900 dark:bg-amber-950/40'>
              <div className='flex items-start gap-2 text-xs text-amber-900 dark:text-amber-200'>
                <ShieldAlert className='mt-0.5 size-4 shrink-0' />
                <span>{t('identity.form.secretRotationHint')}</span>
              </div>
              <div className='space-y-1'>
                <Label htmlFor='identity-current-password'>
                  {t('identity.form.currentPassword')} *
                </Label>
                <Input
                  id='identity-current-password'
                  type='password'
                  autoComplete='current-password'
                  required
                  value={currentPassword}
                  onChange={(event) => setCurrentPassword(event.target.value)}
                />
              </div>
            </div>
          )}

          <DialogFooter className='flex-col-reverse gap-2 sm:flex-row'>
            <Button
              type='button'
              variant='outline'
              disabled={saving}
              onClick={() => onOpenChange(false)}
            >
              {t('common.cancel')}
            </Button>
            <Button type='submit' disabled={saving} aria-busy={saving}>
              {saving && (
                <Loader2
                  className='me-2 size-4 animate-spin'
                  aria-hidden='true'
                />
              )}
              {saving ? t('identity.form.saving') : t('identity.form.save')}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
