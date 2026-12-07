import { useState } from 'react'
import type { ExternalIdentityAccount } from '@/modules/platform/api/identity'
import { ErrorBox } from '@/modules/platform/tenants/tenant-shared'
import { Loader2 } from 'lucide-react'
import { useI18n } from '@/lib/i18n'
import { cn } from '@/lib/utils'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'

export function bindingDescription(account: ExternalIdentityAccount) {
  return [
    account.display_name || account.external_username || account.external_id,
    account.email,
  ]
    .filter(Boolean)
    .join(' · ')
}

export function BindAccountDialog({
  account,
  error,
  saving,
  users,
  usersLoading,
  usersError,
  onSearch,
  search,
  onRetry,
  onClose,
  onBind,
}: {
  account: ExternalIdentityAccount | null
  error: string | null
  saving: boolean
  users: Array<{
    id: string
    email: string
    full_name?: string | null
    is_active?: boolean
  }>
  usersLoading: boolean
  usersError: boolean
  onSearch: (value: string) => void
  search: string
  onRetry: () => void
  onClose: () => void
  onBind: (userId: string) => void
}) {
  const { t } = useI18n()
  const [userId, setUserId] = useState('')

  return (
    <Dialog open={Boolean(account)} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className='max-h-[90vh] overflow-y-auto sm:max-w-lg'>
        <DialogHeader>
          <DialogTitle>{t('identity.accounts.bind')}</DialogTitle>
          <DialogDescription>
            {account ? bindingDescription(account) : ''}
          </DialogDescription>
        </DialogHeader>
        <p className='rounded-md bg-muted/40 p-3 text-sm text-muted-foreground'>
          {t('identity.accounts.bindNote')}
        </p>
        <div className='space-y-2'>
          <Label htmlFor='identity-user-search'>
            {t('identity.accounts.selectUser')}
          </Label>
          <Input
            id='identity-user-search'
            value={search}
            onChange={(event) => {
              setUserId('')
              onSearch(event.target.value)
            }}
            placeholder={t('identity.accounts.searchUsers')}
          />
          {usersError && (
            <div className='space-y-2'>
              <ErrorBox message={t('identity.accounts.loadFailed')} />
              <Button variant='outline' size='sm' onClick={onRetry}>
                {t('common.retry')}
              </Button>
            </div>
          )}
          {usersLoading ? (
            <div className='space-y-2' role='status'>
              <div className='h-10 animate-pulse rounded bg-muted' />
              <div className='h-10 animate-pulse rounded bg-muted' />
            </div>
          ) : users.length === 0 ? (
            <p className='rounded-md bg-muted/30 p-3 text-sm text-muted-foreground'>
              {t('identity.accounts.noUsers')}
            </p>
          ) : (
            <div
              className='max-h-56 space-y-1 overflow-y-auto rounded-md border p-1'
              role='listbox'
              aria-label={t('identity.accounts.selectUser')}
            >
              {users.map((user) => (
                <button
                  key={user.id}
                  type='button'
                  role='option'
                  aria-selected={userId === user.id}
                  className={cn(
                    'flex w-full flex-col items-start rounded px-3 py-2 text-start text-sm hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring',
                    userId === user.id && 'bg-muted font-medium'
                  )}
                  onClick={() => setUserId(user.id)}
                >
                  <span className='font-medium'>
                    {user.full_name || user.email}
                  </span>
                  <span className='text-xs text-muted-foreground'>
                    {user.email}
                  </span>
                </button>
              ))}
            </div>
          )}
        </div>
        {error && <ErrorBox message={error} />}
        <DialogFooter className='flex-col-reverse gap-2 sm:flex-row'>
          <Button
            type='button'
            variant='outline'
            disabled={saving}
            onClick={onClose}
          >
            {t('common.cancel')}
          </Button>
          <Button
            type='button'
            disabled={!userId || saving}
            onClick={() => onBind(userId)}
          >
            {saving && (
              <Loader2
                className='me-2 size-4 animate-spin'
                aria-hidden='true'
              />
            )}
            {saving ? t('common.saving') : t('identity.accounts.bind')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
