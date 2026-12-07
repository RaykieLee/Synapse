import { panelClass } from '@/modules/platform/tenants/tenant-shared'
import { Loader2, Plus } from 'lucide-react'
import type { DictionaryTypePublic } from '@/api/generated'
import { useI18n } from '@/lib/i18n'
import { cn } from '@/lib/utils'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'

export function DictionaryTypeList({
  types,
  loading,
  keyword,
  activeTypeId,
  canCreate,
  onKeywordChange,
  onSelect,
  onCreate,
}: {
  types: DictionaryTypePublic[]
  loading: boolean
  keyword: string
  activeTypeId: string | null
  canCreate: boolean
  onKeywordChange: (value: string) => void
  onSelect: (typeId: string) => void
  onCreate: () => void
}) {
  const { t } = useI18n()
  return (
    <section className={cn(panelClass, 'p-4')}>
      <div className='space-y-3'>
        <div className='flex items-center justify-between gap-2'>
          <h2 className='text-sm font-semibold'>
            {t('configuration.dictionaries.title')}
          </h2>
          {canCreate && (
            <Button
              type='button'
              variant='ghost'
              size='icon'
              className='size-7'
              aria-label={t('configuration.dictionaries.createType')}
              onClick={onCreate}
            >
              <Plus className='size-4' aria-hidden='true' />
            </Button>
          )}
        </div>
        <input
          className='h-8 w-full rounded-md border border-input bg-transparent px-2.5 text-sm'
          placeholder={t('configuration.dictionaries.typeSearchPlaceholder')}
          aria-label={t('configuration.dictionaries.typeSearchPlaceholder')}
          value={keyword}
          onChange={(event) => onKeywordChange(event.target.value)}
        />
        {loading ? (
          <div className='flex items-center gap-2 p-3 text-xs text-muted-foreground'>
            <Loader2 className='size-3.5 animate-spin' aria-hidden='true' />
            {t('common.loading')}
          </div>
        ) : types.length === 0 ? (
          <p className='p-3 text-xs text-muted-foreground'>
            {keyword
              ? t('tenants.table.emptyFiltered')
              : t('configuration.dictionaries.noTypes')}
          </p>
        ) : (
          <ul className='space-y-1'>
            {types.map((type) => {
              const active = type.id === activeTypeId
              return (
                <li key={type.id}>
                  <button
                    type='button'
                    className={cn(
                      'flex w-full min-w-0 items-center justify-between gap-2 rounded-md px-2.5 py-2 text-left text-sm hover:bg-muted',
                      active && 'bg-muted font-medium'
                    )}
                    onClick={() => onSelect(type.id)}
                  >
                    <span className='min-w-0 flex-1'>
                      <span className='block truncate'>{type.name}</span>
                      <span className='block truncate font-mono text-xs text-muted-foreground'>
                        {type.code}
                      </span>
                    </span>
                    {type.is_active === false && (
                      <Badge variant='secondary' className='shrink-0 text-xs'>
                        {t('tenants.common.disabled')}
                      </Badge>
                    )}
                  </button>
                </li>
              )
            })}
          </ul>
        )}
      </div>
    </section>
  )
}
