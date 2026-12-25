import { useEffect, useState } from 'react'
import { Laptop, Moon, Sun } from 'lucide-react'
import { toast } from 'sonner'
import { useI18n } from '@/lib/i18n'
import { getNextTheme, type Theme } from '@/lib/theme-preference'
import { cn } from '@/lib/utils'
import { useTheme } from '@/context/theme-provider'
import { Button } from '@/components/ui/button'

const THEME_LABEL_KEYS: Record<Theme, string> = {
  light: 'common.light',
  dark: 'common.dark',
  system: 'common.system',
}

export function ThemeSwitch({ className }: { className?: string }) {
  const { t } = useI18n()
  const { theme, resolvedTheme, setTheme } = useTheme()
  const [announcement, setAnnouncement] = useState('')

  const nextTheme = getNextTheme(theme)
  const actionLabel = t('common.themeCycleAria', {
    current: t(THEME_LABEL_KEYS[theme]),
    next: t(THEME_LABEL_KEYS[nextTheme]),
  })

  /* Update theme-color meta tag when resolved theme changes */
  useEffect(() => {
    const themeColor = resolvedTheme === 'dark' ? '#020817' : '#fff'
    const metaThemeColor = document.querySelector("meta[name='theme-color']")
    if (metaThemeColor) metaThemeColor.setAttribute('content', themeColor)
  }, [resolvedTheme])

  const handleCycleTheme = () => {
    try {
      setTheme(nextTheme)
      setAnnouncement(
        t('common.themeSwitched', { mode: t(THEME_LABEL_KEYS[nextTheme]) }),
      )
    } catch {
      toast.error(t('profile.appearance.cookieError'))
    }
  }

  return (
    <>
      <Button
        type='button'
        variant='ghost'
        size='icon'
        className={cn('scale-95 rounded-full', className)}
        aria-label={actionLabel}
        title={actionLabel}
        data-theme-mode={theme}
        onClick={handleCycleTheme}
      >
        {theme === 'light' ? (
          <Sun className='size-[1.2rem]' aria-hidden='true' />
        ) : theme === 'dark' ? (
          <Moon className='size-[1.2rem]' aria-hidden='true' />
        ) : (
          <Laptop className='size-[1.2rem]' aria-hidden='true' />
        )}
      </Button>
      <span
        role='status'
        aria-live='polite'
        aria-atomic='true'
        className='sr-only'
      >
        {announcement}
      </span>
    </>
  )
}
