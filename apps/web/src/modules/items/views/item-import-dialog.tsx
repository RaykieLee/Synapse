import { useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { ErrorBox } from '@/modules/platform/tenants/tenant-shared'
import { Loader2 } from 'lucide-react'
import { toast } from 'sonner'
import { useAuthStore } from '@/stores/auth-store'
import { useI18n } from '@/lib/i18n'
import { synapseQueryKey } from '@/lib/query-keys'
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
import { importWorkspaceItems } from '../api/items'
import { getItemsErrorMessage } from './item-helpers'

type ImportResult = {
  errors: Array<{ row: number; error: string }>
  failed: number
  success: number
  total: number
}

export function ItemImportDialog({
  open,
  workspaceId,
  onClose,
}: {
  open: boolean
  workspaceId: string
  onClose: () => void
}) {
  const { t } = useI18n()
  const queryClient = useQueryClient()
  const actorId = useAuthStore((s) => s.user?.id)
  const tenantId = useAuthStore((s) => s.tenantId)
  const [file, setFile] = useState<File | null>(null)
  const [formError, setFormError] = useState<string | null>(null)
  const [result, setResult] = useState<ImportResult | null>(null)

  const importMutation = useMutation({
    mutationFn: () => {
      if (!file) throw new Error('NO_FILE')
      return importWorkspaceItems({ workspaceId, file })
    },
    onSuccess: async (data) => {
      await queryClient.invalidateQueries({
        queryKey: synapseQueryKey(actorId, tenantId, workspaceId, 'items'),
      })
      setResult(data)
      toast.success(
        t('items.importResult', { success: data.success, failed: data.failed })
      )
    },
    onError: (error) => {
      if (error instanceof Error && error.message === 'NO_FILE') {
        setFormError(t('items.importNoFile'))
        return
      }
      setFormError(getItemsErrorMessage(error, t))
    },
  })

  return (
    <Dialog
      open={open}
      onOpenChange={(nextOpen) => {
        if (!nextOpen) {
          setFile(null)
          setFormError(null)
          setResult(null)
          onClose()
        }
      }}
    >
      <DialogContent className='max-h-[90vh] min-w-0 overflow-y-auto sm:max-w-2xl'>
        <DialogHeader className='min-w-0'>
          <DialogTitle>{t('items.importTitle')}</DialogTitle>
          <DialogDescription>{t('items.importDesc')}</DialogDescription>
        </DialogHeader>
        <form
          className='min-w-0 space-y-4'
          onSubmit={(event) => {
            event.preventDefault()
            setFormError(null)
            importMutation.mutate()
          }}
        >
          {formError && <ErrorBox message={formError} />}
          <div className='space-y-1.5'>
            <Label htmlFor='item-import-file'>CSV</Label>
            <Input
              id='item-import-file'
              type='file'
              accept='.csv,text/csv'
              onChange={(event) => setFile(event.target.files?.[0] ?? null)}
            />
          </div>
          {result && result.errors.length > 0 && (
            <div className='min-w-0 rounded-lg border'>
              <p className='border-b px-3 py-2 text-xs font-medium'>
                {t('items.importErrors')}
              </p>
              <ul className='max-h-48 min-w-0 overflow-auto p-3 text-xs'>
                {result.errors.map((entry) => (
                  <li key={`${entry.row}-${entry.error}`} className='py-0.5'>
                    {t('items.importRow', { row: entry.row })}: {entry.error}
                  </li>
                ))}
              </ul>
            </div>
          )}
          <DialogFooter>
            <Button type='button' variant='outline' onClick={onClose}>
              {t('common.cancel')}
            </Button>
            <Button type='submit' disabled={importMutation.isPending || !file}>
              {importMutation.isPending && (
                <Loader2
                  className='me-1.5 size-4 animate-spin'
                  aria-hidden='true'
                />
              )}
              {t('items.import')}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
