import { type SVGProps, useLayoutEffect, useState } from 'react'
import { ChevronDownIcon } from '@radix-ui/react-icons'
import { Item, Root as Radio } from '@radix-ui/react-radio-group'
import { AlertCircle, CircleCheck, Languages, RotateCcw } from 'lucide-react'
import { toast } from 'sonner'
import { IconDir } from '@/assets/custom/icon-dir'
import { IconLayoutCompact } from '@/assets/custom/icon-layout-compact'
import { IconLayoutDefault } from '@/assets/custom/icon-layout-default'
import { IconLayoutFull } from '@/assets/custom/icon-layout-full'
import { IconSidebarFloating } from '@/assets/custom/icon-sidebar-floating'
import { IconSidebarInset } from '@/assets/custom/icon-sidebar-inset'
import { IconSidebarSidebar } from '@/assets/custom/icon-sidebar-sidebar'
import { IconThemeDark } from '@/assets/custom/icon-theme-dark'
import { IconThemeLight } from '@/assets/custom/icon-theme-light'
import { IconThemeSystem } from '@/assets/custom/icon-theme-system'
import { fonts } from '@/config/fonts'
import { getCookie } from '@/lib/cookies'
import { type Locale, syncLocaleFromStorage, useI18n } from '@/lib/i18n'
import { type Theme } from '@/lib/theme-preference'
import { cn } from '@/lib/utils'
import { type Direction, useDirection } from '@/context/direction-provider'
import { useFont } from '@/context/font-provider'
import { type Collapsible, useLayout } from '@/context/layout-provider'
import { useTheme } from '@/context/theme-provider'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button, buttonVariants } from '@/components/ui/button'
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card'
import { Label } from '@/components/ui/label'
import { Separator } from '@/components/ui/separator'
import { useSidebar } from '@/components/ui/sidebar'
import { LocalizedNativeSelect } from '@/components/localized-native-select'

const DEFAULT_FONT = fonts[0]

const LOCALE_OPTIONS: ReadonlyArray<{
  value: Locale
  label: string
  hint: string
}> = [
  { value: 'zh-CN', label: '简体中文', hint: 'Chinese (Simplified)' },
  { value: 'en-US', label: 'English', hint: 'English (US)' },
]

function SectionHeader({
  title,
  description,
  showReset = false,
  onReset,
  resetAriaLabel,
}: {
  title: string
  description?: string
  showReset?: boolean
  onReset?: () => void
  resetAriaLabel?: string
}) {
  return (
    <div className='space-y-1'>
      <div className='flex items-center gap-2'>
        <h3 className='text-sm font-medium text-foreground'>{title}</h3>
        {showReset && onReset ? (
          <Button
            type='button'
            size='icon'
            variant='secondary'
            className='size-5 rounded-full'
            onClick={onReset}
            aria-label={resetAriaLabel}
          >
            <RotateCcw className='size-3' aria-hidden='true' />
          </Button>
        ) : null}
      </div>
      {description ? (
        <p className='text-xs text-muted-foreground'>{description}</p>
      ) : null}
    </div>
  )
}

function VisualRadioOption({
  item,
  isTheme = false,
}: {
  item: {
    value: string
    label: string
    icon: (props: SVGProps<SVGSVGElement>) => React.ReactElement
  }
  isTheme?: boolean
}) {
  return (
    <Item
      value={item.value}
      className={cn(
        'group text-start outline-none',
        'transition duration-200 ease-in',
      )}
      aria-label={item.label}
    >
      <div
        className={cn(
          'relative rounded-[6px] ring-[1px] ring-border',
          'group-data-[state=checked]:shadow-md group-data-[state=checked]:ring-2 group-data-[state=checked]:ring-primary',
          'group-focus-visible:ring-2 group-focus-visible:ring-ring',
        )}
        role='img'
        aria-hidden='true'
      >
        <CircleCheck
          className={cn(
            'size-5 fill-primary stroke-white',
            'group-data-[state=unchecked]:hidden',
            'absolute top-0 right-0 translate-x-1/2 -translate-y-1/2',
          )}
          aria-hidden='true'
        />
        <item.icon
          className={cn(
            !isTheme &&
              'fill-primary stroke-primary group-data-[state=unchecked]:fill-muted-foreground group-data-[state=unchecked]:stroke-muted-foreground',
          )}
          aria-hidden='true'
        />
      </div>
      <div className='mt-1.5 text-center text-xs font-medium text-foreground/90'>
        {item.label}
      </div>
    </Item>
  )
}

export function AppearanceTab() {
  const { t, locale, setLocale } = useI18n()
  const { defaultTheme, theme, storageKey, stageTheme, applyTheme, resetTheme } =
    useTheme()
  const { font, stageFont, applyFont, resetFont } = useFont()
  const {
    defaultVariant,
    variant,
    setVariant,
    defaultCollapsible,
    collapsible,
    setCollapsible,
    resetLayout,
  } = useLayout()
  const { open, setOpen } = useSidebar()
  const { defaultDir, dir, setDir, resetDir } = useDirection()
  const [cookieError, setCookieError] = useState<string | null>(null)

  useLayoutEffect(() => {
    syncLocaleFromStorage()
  }, [])

  const layoutMode = open ? 'default' : collapsible

  const hasCustomSettings =
    theme !== defaultTheme ||
    font !== DEFAULT_FONT ||
    variant !== defaultVariant ||
    layoutMode !== 'default' ||
    dir !== defaultDir

  const handleThemeChange = (next: string) => {
    const nextTheme = next as Theme
    setCookieError(null)
    let rollback: (() => boolean) | undefined
    try {
      rollback = stageTheme(nextTheme).rollback
      if (getCookie(storageKey) !== nextTheme) {
        throw new Error('Theme cookie readback did not match selected value.')
      }
      applyTheme(nextTheme)
    } catch {
      try {
        rollback?.()
      } catch {
        // Ignore rollback failure and surface cookie error to user
      }
      setCookieError(t('profile.appearance.cookieError'))
    }
  }

  const handleFontChange = (nextFont: (typeof fonts)[number]) => {
    setCookieError(null)
    let rollback: (() => boolean) | undefined
    try {
      rollback = stageFont(nextFont).rollback
      if (getCookie('font') !== nextFont) {
        throw new Error('Font cookie readback did not match selected value.')
      }
      applyFont(nextFont)
    } catch {
      try {
        rollback?.()
      } catch {
        // Ignore rollback failure and surface cookie error to user
      }
      setCookieError(t('profile.appearance.cookieError'))
    }
  }

  const handleResetAll = () => {
    setCookieError(null)
    resetTheme()
    resetFont()
    setOpen(true)
    resetLayout()
    resetDir()
    toast.success(t('profile.appearance.resetToast'))
  }

  return (
    <Card>
      <CardHeader className='flex flex-row flex-wrap items-start justify-between gap-3'>
        <div className='space-y-1'>
          <CardTitle>{t('profile.appearance.title')}</CardTitle>
          <CardDescription>{t('profile.appearance.desc')}</CardDescription>
        </div>
        <Button
          type='button'
          variant='outline'
          size='sm'
          disabled={!hasCustomSettings}
          onClick={handleResetAll}
          aria-label={t('config.resetAllAria')}
        >
          <RotateCcw className='me-1.5 size-3.5' aria-hidden='true' />
          {t('profile.appearance.resetAll')}
        </Button>
      </CardHeader>

      <CardContent className='space-y-6'>
        {cookieError ? (
          <Alert variant='destructive' role='alert'>
            <AlertCircle className='size-4' aria-hidden='true' />
            <AlertDescription>{cookieError}</AlertDescription>
          </Alert>
        ) : null}

        <section
          aria-label={t('profile.appearance.displaySection')}
          className='space-y-6'
        >
          {/* Theme */}
          <div className='space-y-3'>
            <SectionHeader
              title={t('profile.appearance.theme')}
              description={t('profile.appearance.themeDesc')}
              showReset={theme !== defaultTheme}
              onReset={() => handleThemeChange(defaultTheme)}
              resetAriaLabel={t('config.themeResetAria')}
            />
            <Radio
              value={theme}
              onValueChange={handleThemeChange}
              className='grid w-full max-w-md grid-cols-3 gap-4'
              aria-label={t('profile.appearance.theme')}
            >
              {[
                {
                  value: 'system',
                  label: t('common.system'),
                  icon: IconThemeSystem,
                },
                {
                  value: 'light',
                  label: t('common.light'),
                  icon: IconThemeLight,
                },
                {
                  value: 'dark',
                  label: t('common.dark'),
                  icon: IconThemeDark,
                },
              ].map((item) => (
                <VisualRadioOption key={item.value} item={item} isTheme />
              ))}
            </Radio>
          </div>

          {/* Language & Font */}
          <div className='grid max-w-2xl gap-6 sm:grid-cols-2'>
            <div className='space-y-2.5'>
              <SectionHeader
                title={t('profile.appearance.language')}
                description={t('profile.appearance.languageDesc')}
              />
              <div
                role='radiogroup'
                aria-label={t('profile.appearance.language')}
                className='grid grid-cols-2 gap-2'
              >
                {LOCALE_OPTIONS.map((option) => {
                  const active = locale === option.value
                  return (
                    <Button
                      key={option.value}
                      type='button'
                      role='radio'
                      aria-checked={active}
                      variant={active ? 'default' : 'outline'}
                      className='h-11 justify-start gap-2'
                      onClick={() => setLocale(option.value)}
                    >
                      <Languages className='size-4 shrink-0' aria-hidden='true' />
                      <span className='truncate'>{option.label}</span>
                    </Button>
                  )
                })}
              </div>
            </div>

            <div className='space-y-2.5'>
              <div className='space-y-1'>
                <div className='flex items-center gap-2'>
                  <Label
                    htmlFor='appearance-font-select'
                    className='text-sm font-medium'
                  >
                    {t('profile.appearance.font')}
                  </Label>
                  {font !== DEFAULT_FONT ? (
                    <Button
                      type='button'
                      size='icon'
                      variant='secondary'
                      className='size-5 rounded-full'
                      onClick={() => handleFontChange(DEFAULT_FONT)}
                      aria-label={t('profile.appearance.fontResetAria')}
                    >
                      <RotateCcw className='size-3' aria-hidden='true' />
                    </Button>
                  ) : null}
                </div>
                <p className='text-xs text-muted-foreground'>
                  {t('profile.appearance.fontDesc')}
                </p>
              </div>
              <div className='relative w-full'>
                <LocalizedNativeSelect
                  id='appearance-font-select'
                  value={font}
                  onChange={(event) =>
                    handleFontChange(
                      event.target.value as (typeof fonts)[number],
                    )
                  }
                  className={cn(
                    buttonVariants({ variant: 'outline' }),
                    'h-11 w-full appearance-none pe-10 font-normal capitalize',
                    'dark:bg-background dark:hover:bg-background',
                  )}
                >
                  {fonts.map((fontOption) => (
                    <option key={fontOption} value={fontOption}>
                      {fontOption}
                    </option>
                  ))}
                </LocalizedNativeSelect>
                <ChevronDownIcon className='pointer-events-none absolute inset-e-3 top-3.5 h-4 w-4 opacity-50' />
              </div>
            </div>
          </div>
        </section>

        <Separator />

        <section
          aria-label={t('profile.appearance.layoutSection')}
          className='space-y-6'
        >
          {/* Sidebar Style */}
          <div className='space-y-3'>
            <SectionHeader
              title={t('config.sidebar')}
              description={t('config.sidebarDesc')}
              showReset={variant !== defaultVariant}
              onReset={() => setVariant(defaultVariant)}
              resetAriaLabel={t('config.sidebarResetAria')}
            />
            <Radio
              value={variant}
              onValueChange={(value) =>
                setVariant(value as typeof defaultVariant)
              }
              className='grid w-full max-w-md grid-cols-3 gap-4'
              aria-label={t('config.sidebar')}
            >
              {[
                {
                  value: 'inset',
                  label: t('config.sidebarInset'),
                  icon: IconSidebarInset,
                },
                {
                  value: 'floating',
                  label: t('config.sidebarFloating'),
                  icon: IconSidebarFloating,
                },
                {
                  value: 'sidebar',
                  label: t('config.sidebarSidebar'),
                  icon: IconSidebarSidebar,
                },
              ].map((item) => (
                <VisualRadioOption key={item.value} item={item} />
              ))}
            </Radio>
          </div>

          {/* Sidebar Collapse Mode */}
          <div className='space-y-3'>
            <SectionHeader
              title={t('config.layout')}
              description={t('config.layoutDesc')}
              showReset={layoutMode !== 'default'}
              onReset={() => {
                setOpen(true)
                setCollapsible(defaultCollapsible)
              }}
              resetAriaLabel={t('config.layoutResetAria')}
            />
            <Radio
              value={layoutMode}
              onValueChange={(value) => {
                if (value === 'default') {
                  setOpen(true)
                  return
                }
                setOpen(false)
                setCollapsible(value as Collapsible)
              }}
              className='grid w-full max-w-md grid-cols-3 gap-4'
              aria-label={t('config.layout')}
            >
              {[
                {
                  value: 'default',
                  label: t('config.layoutDefault'),
                  icon: IconLayoutDefault,
                },
                {
                  value: 'icon',
                  label: t('config.layoutCompact'),
                  icon: IconLayoutCompact,
                },
                {
                  value: 'offcanvas',
                  label: t('config.layoutFull'),
                  icon: IconLayoutFull,
                },
              ].map((item) => (
                <VisualRadioOption key={item.value} item={item} />
              ))}
            </Radio>
          </div>

          {/* Direction */}
          <div className='space-y-3'>
            <SectionHeader
              title={t('config.direction')}
              description={t('config.dirDesc')}
              showReset={dir !== defaultDir}
              onReset={() => setDir(defaultDir)}
              resetAriaLabel={t('config.dirResetAria')}
            />
            <Radio
              value={dir}
              onValueChange={(value) => setDir(value as Direction)}
              className='grid w-full max-w-md grid-cols-3 gap-4'
              aria-label={t('config.direction')}
            >
              {[
                {
                  value: 'ltr',
                  label: t('config.dirLtr'),
                  icon: (props: SVGProps<SVGSVGElement>) => (
                    <IconDir dir='ltr' {...props} />
                  ),
                },
                {
                  value: 'rtl',
                  label: t('config.dirRtl'),
                  icon: (props: SVGProps<SVGSVGElement>) => (
                    <IconDir dir='rtl' {...props} />
                  ),
                },
              ].map((item) => (
                <VisualRadioOption key={item.value} item={item} />
              ))}
            </Radio>
          </div>
        </section>
      </CardContent>
    </Card>
  )
}
