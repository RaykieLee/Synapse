import { Link, useRouter } from '@tanstack/react-router'
import { useI18n } from '@/lib/i18n'
import { Button } from '@/components/ui/button'

export function NotFoundError() {
  const { t } = useI18n()
  const { history } = useRouter()
  return (
    <main className='flex min-h-svh w-full flex-col items-center justify-center gap-3 px-6 text-center'>
      <h1 className='text-5xl font-bold'>404</h1>
      <p className='max-w-md text-muted-foreground'>
        Page not found or no longer available.
      </p>
      <div className='mt-3 flex flex-wrap justify-center gap-3'>
        <Button variant='outline' onClick={() => history.go(-1)}>
          {t('common.back')}
        </Button>
        <Button asChild>
          <Link to='/dashboard'>{t('common.goDashboard')}</Link>
        </Button>
      </div>
    </main>
  )
}

export function GeneralError() {
  const { t } = useI18n()
  const { history } = useRouter()
  return (
    <main className='flex min-h-svh w-full flex-col items-center justify-center gap-3 px-6 text-center'>
      <h1 className='text-5xl font-bold'>500</h1>
      <p className='max-w-md text-muted-foreground'>
        An unexpected error occurred. Please reload or return to the dashboard.
      </p>
      <div className='mt-3 flex flex-wrap justify-center gap-3'>
        <Button variant='outline' onClick={() => history.go(-1)}>
          {t('common.back')}
        </Button>
        <Button onClick={() => window.location.reload()}>
          {t('common.reloadApp')}
        </Button>
      </div>
    </main>
  )
}
