import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { listWorkspaces } from '@/modules/platform/api/workspaces'
import { useAuthStore } from '@/stores/auth-store'
import { apiRequest } from '@/lib/api-client'
import { useI18n } from '@/lib/i18n'
import { synapseQueryKey } from '@/lib/query-keys'
import { Button } from '@/components/ui/button'

export function MailWorkspaceGrants({ accountId }: { accountId: string }) {
  const { t } = useI18n()
  const actor = useAuthStore((state) => state.user?.id)
  const tenant = useAuthStore((state) => state.tenantId)
  const key = synapseQueryKey(
    actor,
    tenant,
    null,
    'mail-workspace-grants',
    accountId
  )
  const api = `/mail/accounts/${accountId}/workspace-grants`
  const client = useQueryClient()
  const [workspace, setWorkspace] = useState('')
  const grants = useQuery({
    queryKey: [...key, api],
    queryFn: () => apiRequest<string[]>(api),
  })
  const workspaces = useQuery({
    queryKey: [...key, 'workspaces'],
    queryFn: () => listWorkspaces(),
  })
  const change = useMutation({
    mutationFn: ({ id, grant }: { id: string; grant: boolean }) =>
      apiRequest<void>(`${api}/${id}`, { method: grant ? 'PUT' : 'DELETE' }),
    onSuccess: async () => {
      setWorkspace('')
      await client.invalidateQueries({ queryKey: key })
    },
  })
  const active = workspaces.data?.items ?? []
  return (
    <fieldset className='min-w-0 space-y-2 rounded border p-3'>
      <legend className='px-1 text-sm font-medium'>
        {t('mail.imap.grants.title')}
      </legend>
      {(grants.isError || workspaces.isError) && (
        <p role='alert'>{t('mail.imap.grants.loadError')}</p>
      )}
      {(grants.isPending || workspaces.isPending) && (
        <p role='status'>{t('mail.imap.grants.loading')}</p>
      )}
      {grants.isSuccess && !grants.data.length && (
        <p>{t('mail.imap.grants.empty')}</p>
      )}
      {grants.data?.map((id) => (
        <div
          key={id}
          className='flex flex-wrap items-center justify-between gap-2'
        >
          <span>
            {active.find((item) => item.id === id)?.name ??
              t('mail.imap.grants.unavailable')}
          </span>
          <Button
            type='button'
            variant='outline'
            size='sm'
            disabled={change.isPending}
            onClick={() => change.mutate({ id, grant: false })}
          >
            {t('mail.imap.grants.revoke')}
          </Button>
        </div>
      ))}
      <div className='flex flex-wrap items-center gap-2'>
        <select
          aria-label={t('mail.imap.grants.select')}
          className='rounded border bg-background p-2'
          value={workspace}
          onChange={(event) => setWorkspace(event.target.value)}
        >
          <option value=''>{t('mail.imap.grants.select')}</option>
          {active
            .filter((item) => !grants.data?.includes(item.id))
            .map((item) => (
              <option value={item.id} key={item.id}>
                {item.name}
              </option>
            ))}
        </select>
        <Button
          type='button'
          variant='outline'
          disabled={!workspace || change.isPending}
          onClick={() => change.mutate({ id: workspace, grant: true })}
        >
          {t('mail.imap.grants.apply')}
        </Button>
      </div>
      {change.isError && (
        <p role='alert'>{t('mail.imap.grants.changeError')}</p>
      )}
    </fieldset>
  )
}
