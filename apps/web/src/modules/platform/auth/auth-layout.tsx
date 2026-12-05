import { Layers } from 'lucide-react'
import { useI18n } from '@/lib/i18n'
import { LanguageSwitch } from '@/components/language-switch'
import { ThemeSwitch } from '@/components/theme-switch'

export function AuthLayout({ children }: { children: React.ReactNode }) {
  const { t } = useI18n()

  return (
    <div className='relative flex min-h-svh w-full flex-col bg-muted/30'>
      <header className='flex items-center justify-between px-4 py-3 sm:px-6'>
        <div className='flex items-center gap-2 font-semibold'>
          <div className='flex size-8 items-center justify-center rounded-lg bg-primary text-primary-foreground'>
            <Layers className='size-4' aria-hidden='true' />
          </div>
          <span>{t('app.name')}</span>
        </div>
        <div className='flex items-center gap-1'>
          <LanguageSwitch className='h-11 w-11' />
          <ThemeSwitch />
        </div>
      </header>

      <main
        id='content'
        className='flex flex-1 items-center justify-center px-4 py-6 sm:px-6'
      >
        <div className='w-full max-w-[440px]'>{children}</div>
      </main>
    </div>
  )
}
