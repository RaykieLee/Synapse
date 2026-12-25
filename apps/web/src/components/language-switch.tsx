import { useLayoutEffect } from 'react'
import { Languages } from 'lucide-react'
import { useI18n, syncLocaleFromStorage } from '@/lib/i18n'
import { Button } from '@/components/ui/button'

export function LanguageSwitch({ className }: { className?: string }) {
  const { locale, setLocale, t } = useI18n()

  useLayoutEffect(() => {
    syncLocaleFromStorage()
  }, [])

  return (
    <Button
      type='button'
      variant='ghost'
      size='icon'
      className={className}
      aria-label={
        locale === 'zh-CN' ? 'Switch to English' : '切换为简体中文'
      }
      title={t('common.switchLanguage')}
      onClick={() => setLocale(locale === 'zh-CN' ? 'en-US' : 'zh-CN')}
    >
      <Languages className='size-[1.15rem]' aria-hidden='true' />
    </Button>
  )
}
