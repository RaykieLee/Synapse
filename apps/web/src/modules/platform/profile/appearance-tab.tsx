import { useEffect, useRef, useState, type ReactNode } from 'react'
import { z } from 'zod'
import { useForm } from 'react-hook-form'
import { ChevronDownIcon } from '@radix-ui/react-icons'
import { zodResolver } from '@hookform/resolvers/zod'
import { fonts } from '@/config/fonts'
import { RotateCcw } from 'lucide-react'
import { toast } from 'sonner'
import { IconDir } from '@/assets/custom/icon-dir'
import { IconLayoutCompact } from '@/assets/custom/icon-layout-compact'
import { IconLayoutDefault } from '@/assets/custom/icon-layout-default'
import { IconLayoutFull } from '@/assets/custom/icon-layout-full'
import { IconSidebarFloating } from '@/assets/custom/icon-sidebar-floating'
import { IconSidebarInset } from '@/assets/custom/icon-sidebar-inset'
import { IconSidebarSidebar } from '@/assets/custom/icon-sidebar-sidebar'
import { getCookie } from '@/lib/cookies'
import { useI18n } from '@/lib/i18n'
import { stagePreferenceCookie } from '@/lib/preference-cookie'
import { DEFAULT_THEME } from '@/lib/theme-preference'
import { cn } from '@/lib/utils'
import {
  DEFAULT_DIRECTION,
  useDirection,
  type Direction,
} from '@/context/direction-provider'
import { useFont } from '@/context/font-provider'
import {
  DEFAULT_VARIANT,
  useLayout,
  type Collapsible,
  type LayoutVariant,
} from '@/context/layout-provider'
import { useTheme } from '@/context/theme-provider'
import { Button, buttonVariants } from '@/components/ui/button'
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card'
import {
  Form,
  FormControl,
  FormDescription,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from '@/components/ui/form'
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group'
import { useSidebar } from '@/components/ui/sidebar'
import { LocalizedNativeSelect } from '@/components/localized-native-select'

const SIDEBAR_STATE_COOKIE_NAME = 'sidebar_state'
const SIDEBAR_STATE_COOKIE_MAX_AGE = 60 * 60 * 24 * 7 // 7 days

const appearanceFormSchema = z.object({
  theme: z.enum(['system', 'light', 'dark']),
  font: z.enum(fonts),
  sidebarVariant: z.enum(['inset', 'floating', 'sidebar']),
  layoutMode: z.enum(['default', 'icon', 'offcanvas']),
  direction: z.enum(['ltr', 'rtl']),
})

type AppearanceFormValues = z.infer<typeof appearanceFormSchema>
type LayoutMode = AppearanceFormValues['layoutMode']
type PreferenceKey =
  | 'theme'
  | 'font'
  | 'sidebarVariant'
  | 'direction'
  | 'collapsible'
  | 'sidebarOpen'
type RollbackStatus = 'restored' | 'unconfirmed' | 'unreadable'

type CookieFailure = {
  rollbackConfirmed: boolean
  writeAttempted?: boolean
}

const RESTORE_DEFAULTS: AppearanceFormValues = {
  theme: DEFAULT_THEME,
  font: fonts[0],
  sidebarVariant: DEFAULT_VARIANT,
  layoutMode: 'default',
  direction: DEFAULT_DIRECTION,
}

const PREFERENCE_ORDER: PreferenceKey[] = [
  'theme',
  'font',
  'sidebarVariant',
  'direction',
  'collapsible',
  'sidebarOpen',
]

const PREFERENCE_LABEL_KEYS: Record<PreferenceKey, string> = {
  theme: 'profile.appearance.theme',
  font: 'profile.appearance.font',
  sidebarVariant: 'config.sidebar',
  direction: 'config.direction',
  collapsible: 'config.layout',
  sidebarOpen: 'profile.appearance.sidebarOpen',
}

const ROLLBACK_STATUS_KEYS: Record<RollbackStatus, string> = {
  restored: 'profile.appearance.rollbackRestored',
  unconfirmed: 'profile.appearance.rollbackUnconfirmed',
  unreadable: 'profile.appearance.rollbackUnreadable',
}

const themeOptions = [
  {
    value: 'system',
    labelKey: 'common.system',
    preview: 'bg-muted',
    mock: 'border-border bg-background',
    bar: 'bg-muted-foreground/40',
  },
  {
    value: 'light',
    labelKey: 'common.light',
    preview: 'bg-white',
    mock: 'border-slate-200 bg-white',
    bar: 'bg-slate-300',
  },
  {
    value: 'dark',
    labelKey: 'common.dark',
    preview: 'bg-slate-950',
    mock: 'border-slate-700 bg-slate-900',
    bar: 'bg-slate-600',
  },
] as const

const sidebarOptions = [
  {
    value: 'inset',
    labelKey: 'config.sidebarInset',
    Icon: IconSidebarInset,
  },
  {
    value: 'floating',
    labelKey: 'config.sidebarFloating',
    Icon: IconSidebarFloating,
  },
  {
    value: 'sidebar',
    labelKey: 'config.sidebarSidebar',
    Icon: IconSidebarSidebar,
  },
] as const

const layoutOptions = [
  {
    value: 'default',
    labelKey: 'config.layoutDefault',
    Icon: IconLayoutDefault,
  },
  {
    value: 'icon',
    labelKey: 'config.layoutCompact',
    Icon: IconLayoutCompact,
  },
  {
    value: 'offcanvas',
    labelKey: 'config.layoutFull',
    Icon: IconLayoutFull,
  },
] as const

const directionOptions = [
  { value: 'ltr', labelKey: 'config.dirLtr', dir: 'ltr' },
  { value: 'rtl', labelKey: 'config.dirRtl', dir: 'rtl' },
] as const

function readLayoutMode(open: boolean, collapsible: Collapsible): LayoutMode {
  if (open) return 'default'
  return collapsible === 'offcanvas' ? 'offcanvas' : 'icon'
}

function readCookieFailure(error: unknown): CookieFailure | undefined {
  if (!error || typeof error !== 'object' || !('rollbackConfirmed' in error)) {
    return undefined
  }
  const failure = error as {
    rollbackConfirmed: unknown
    writeAttempted?: unknown
  }
  return {
    rollbackConfirmed: failure.rollbackConfirmed === true,
    writeAttempted:
      typeof failure.writeAttempted === 'boolean'
        ? failure.writeAttempted
        : undefined,
  }
}

function stageSidebarOpenCookie(open: boolean) {
  return stagePreferenceCookie(
    SIDEBAR_STATE_COOKIE_NAME,
    String(open),
    SIDEBAR_STATE_COOKIE_MAX_AGE
  )
}

function OptionCard({
  id,
  value,
  label,
  previewClassName,
  children,
}: {
  id: string
  value: string
  label: string
  previewClassName?: string
  children: ReactNode
}) {
  return (
    <label
      htmlFor={id}
      className={cn(
        'flex cursor-pointer flex-col gap-2 rounded-md border-2 border-muted p-1 transition-colors hover:border-accent',
        '[&:has([data-state=checked])]:border-primary',
        '[&:has(:focus-visible)]:ring-2 [&:has(:focus-visible)]:ring-ring [&:has(:focus-visible)]:ring-offset-2'
      )}
    >
      <RadioGroupItem
        id={id}
        value={value}
        className='sr-only'
        aria-label={label}
      />
      <div
        className={cn(
          'flex h-20 w-full items-center justify-center overflow-hidden rounded-sm p-2 text-foreground',
          previewClassName ?? 'bg-muted/40'
        )}
      >
        {children}
      </div>
      <span className='block w-full px-1 pt-2 pb-1 text-center text-sm leading-tight font-normal'>
        {label}
      </span>
    </label>
  )
}

export function AppearanceTab() {
  const { t, locale } = useI18n()
  const { font, stageFont, applyFont } = useFont()
  const { theme, storageKey, stageTheme, applyTheme } = useTheme()
  const {
    variant,
    collapsible,
    stageVariant,
    applyVariant,
    stageCollapsible,
    applyCollapsible,
  } = useLayout()
  const { dir, stageDir, applyDir } = useDirection()
  const { open: sidebarOpen, setOpen: setSidebarOpen } = useSidebar()
  const [status, setStatus] = useState<'idle' | 'saving' | 'error'>('idle')
  const [failureDetails, setFailureDetails] = useState<string | null>(null)

  const initialVariant: LayoutVariant =
    variant === 'inset' || variant === 'floating' || variant === 'sidebar'
      ? variant
      : DEFAULT_VARIANT
  const initialDirection: Direction = dir === 'rtl' ? 'rtl' : DEFAULT_DIRECTION

  const form = useForm<AppearanceFormValues>({
    resolver: zodResolver(appearanceFormSchema),
    defaultValues: {
      theme,
      font,
      sidebarVariant: initialVariant,
      layoutMode: readLayoutMode(sidebarOpen, collapsible),
      direction: initialDirection,
    },
  })

  const liveLayoutMode = readLayoutMode(sidebarOpen, collapsible)
  const previousLiveLayoutMode = useRef(liveLayoutMode)

  useEffect(() => {
    if (previousLiveLayoutMode.current === liveLayoutMode) return
    previousLiveLayoutMode.current = liveLayoutMode
    if (!form.getFieldState('layoutMode').isDirty) {
      form.setValue('layoutMode', liveLayoutMode, { shouldDirty: false })
    }
  }, [form, liveLayoutMode])

  function handleRestoreDefaults() {
    form.reset(RESTORE_DEFAULTS)
    form.setValue('layoutMode', RESTORE_DEFAULTS.layoutMode, {
      shouldDirty: true,
    })
    setFailureDetails(null)
    setStatus('idle')
  }

  function onSubmit(data: AppearanceFormValues) {
    setStatus('saving')
    setFailureDetails(null)

    const rollbacks: Partial<Record<PreferenceKey, () => boolean>> = {}
    let activeKey: PreferenceKey = 'theme'
    let succeeded = false

    try {
      activeKey = 'theme'
      rollbacks.theme = stageTheme(data.theme).rollback
      activeKey = 'font'
      rollbacks.font = stageFont(data.font).rollback
      activeKey = 'sidebarVariant'
      rollbacks.sidebarVariant = stageVariant(data.sidebarVariant).rollback
      activeKey = 'direction'
      rollbacks.direction = stageDir(data.direction).rollback
      if (data.layoutMode !== 'default') {
        activeKey = 'collapsible'
        rollbacks.collapsible = stageCollapsible(data.layoutMode).rollback
      }
      activeKey = 'sidebarOpen'
      rollbacks.sidebarOpen = stageSidebarOpenCookie(
        data.layoutMode === 'default'
      ).rollback

      if (
        getCookie(storageKey) !== data.theme ||
        getCookie('font') !== data.font
      ) {
        throw new Error(
          'Appearance cookie readback did not match the selected values.'
        )
      }

      applyTheme(data.theme)
      applyFont(data.font)
      applyVariant(data.sidebarVariant)
      applyDir(data.direction)
      if (data.layoutMode !== 'default') {
        applyCollapsible(data.layoutMode)
      }
      setSidebarOpen(data.layoutMode === 'default')
      succeeded = true
    } catch (error) {
      const failure = readCookieFailure(error)
      const results: Partial<Record<PreferenceKey, RollbackStatus>> = {}

      for (const key of [...PREFERENCE_ORDER].reverse()) {
        const rollback = rollbacks[key]
        if (!rollback) continue
        let confirmed: boolean
        try {
          confirmed = rollback()
        } catch {
          confirmed = false
        }
        results[key] = confirmed ? 'restored' : 'unconfirmed'
      }

      if (!rollbacks[activeKey]) {
        results[activeKey] = failure
          ? failure.writeAttempted === false
            ? 'unreadable'
            : failure.rollbackConfirmed
              ? 'restored'
              : 'unconfirmed'
          : 'unconfirmed'
      }

      const partial = Object.values(results).some(
        (result) => result === 'unconfirmed' || result === 'unreadable'
      )
      const separator = locale === 'zh-CN' ? '；' : '; '
      const details = PREFERENCE_ORDER.flatMap((key) => {
        const result = results[key]
        if (!result) return []
        return `${t(PREFERENCE_LABEL_KEYS[key])}: ${t(ROLLBACK_STATUS_KEYS[result])}`
      }).join(separator)

      setFailureDetails(
        t(
          partial
            ? 'profile.appearance.failurePartial'
            : 'profile.appearance.failureNotApplied',
          { details }
        )
      )
    } finally {
      setStatus(succeeded ? 'idle' : 'error')
    }

    if (!succeeded) return
    form.reset(data)
    toast.success(t('profile.appearance.appliedToast'))
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>{t('profile.appearance.title')}</CardTitle>
        <CardDescription>{t('profile.appearance.desc')}</CardDescription>
      </CardHeader>
      <CardContent>
        <Form {...form}>
          <form
            onSubmit={form.handleSubmit(onSubmit)}
            className='space-y-8'
            aria-busy={status === 'saving'}
            noValidate
          >
            <FormField
              control={form.control}
              name='font'
              render={({ field }) => (
                <FormItem>
                  <FormLabel>{t('profile.appearance.font')}</FormLabel>
                  <div className='relative w-full sm:w-max'>
                    <FormControl>
                      <LocalizedNativeSelect
                        className={cn(
                          buttonVariants({ variant: 'outline' }),
                          'h-11 w-full appearance-none pe-10 font-normal capitalize sm:w-50',
                          'dark:bg-background dark:hover:bg-background'
                        )}
                        {...field}
                      >
                        {fonts.map((fontOption) => (
                          <option key={fontOption} value={fontOption}>
                            {fontOption}
                          </option>
                        ))}
                      </LocalizedNativeSelect>
                    </FormControl>
                    <ChevronDownIcon className='pointer-events-none absolute inset-e-3 top-3.5 h-4 w-4 opacity-50' />
                  </div>
                  <FormDescription>
                    {t('profile.appearance.fontDesc')}
                  </FormDescription>
                  <FormMessage />
                </FormItem>
              )}
            />

            <FormField
              control={form.control}
              name='theme'
              render={({ field }) => (
                <FormItem>
                  <FormLabel>{t('profile.appearance.theme')}</FormLabel>
                  <FormDescription>
                    {t('profile.appearance.themeDesc')}
                  </FormDescription>
                  <FormControl>
                    <RadioGroup
                      value={field.value}
                      onValueChange={field.onChange}
                      className='grid max-w-md grid-cols-1 gap-4 pt-2 sm:grid-cols-3'
                      aria-label={t('profile.appearance.theme')}
                    >
                      {themeOptions.map((option) => (
                        <OptionCard
                          key={option.value}
                          id={`appearance-theme-${option.value}`}
                          value={option.value}
                          label={t(option.labelKey)}
                          previewClassName={option.preview}
                        >
                          <div
                            className={cn(
                              'w-full space-y-2 rounded-md border p-2 shadow-xs',
                              option.mock
                            )}
                          >
                            <div
                              className={cn('h-2 w-20 rounded-lg', option.bar)}
                            />
                            <div
                              className={cn('h-2 w-3/4 rounded-lg', option.bar)}
                            />
                          </div>
                        </OptionCard>
                      ))}
                    </RadioGroup>
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />

            <FormField
              control={form.control}
              name='sidebarVariant'
              render={({ field }) => (
                <FormItem>
                  <FormLabel>{t('config.sidebar')}</FormLabel>
                  <FormDescription>{t('config.sidebarDesc')}</FormDescription>
                  <FormControl>
                    <RadioGroup
                      value={field.value}
                      onValueChange={field.onChange}
                      className='grid max-w-md grid-cols-1 gap-4 pt-2 sm:grid-cols-3'
                      aria-label={t('config.sidebar')}
                    >
                      {sidebarOptions.map(({ value, labelKey, Icon }) => (
                        <OptionCard
                          key={value}
                          id={`appearance-sidebar-${value}`}
                          value={value}
                          label={t(labelKey)}
                        >
                          <Icon className='h-full w-full' aria-hidden='true' />
                        </OptionCard>
                      ))}
                    </RadioGroup>
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />

            <FormField
              control={form.control}
              name='layoutMode'
              render={({ field }) => (
                <FormItem>
                  <FormLabel>{t('config.layout')}</FormLabel>
                  <FormDescription>{t('config.layoutDesc')}</FormDescription>
                  <FormControl>
                    <RadioGroup
                      value={field.value}
                      onValueChange={field.onChange}
                      className='grid max-w-md grid-cols-1 gap-4 pt-2 sm:grid-cols-3'
                      aria-label={t('config.layout')}
                    >
                      {layoutOptions.map(({ value, labelKey, Icon }) => (
                        <OptionCard
                          key={value}
                          id={`appearance-layout-${value}`}
                          value={value}
                          label={t(labelKey)}
                        >
                          <Icon className='h-full w-full' aria-hidden='true' />
                        </OptionCard>
                      ))}
                    </RadioGroup>
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />

            <FormField
              control={form.control}
              name='direction'
              render={({ field }) => (
                <FormItem>
                  <FormLabel>{t('config.direction')}</FormLabel>
                  <FormDescription>{t('config.dirDesc')}</FormDescription>
                  <FormControl>
                    <RadioGroup
                      value={field.value}
                      onValueChange={field.onChange}
                      className='grid max-w-xs grid-cols-1 gap-4 pt-2 sm:grid-cols-2'
                      aria-label={t('config.direction')}
                    >
                      {directionOptions.map(({ value, labelKey, dir }) => (
                        <OptionCard
                          key={value}
                          id={`appearance-direction-${value}`}
                          value={value}
                          label={t(labelKey)}
                        >
                          <IconDir
                            dir={dir}
                            className='h-full w-full'
                            aria-hidden='true'
                          />
                        </OptionCard>
                      ))}
                    </RadioGroup>
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />

            {status === 'error' ? (
              <div role='alert' className='space-y-1 text-sm text-destructive'>
                <p>{t('profile.appearance.cookieError')}</p>
                {failureDetails ? <p>{failureDetails}</p> : null}
              </div>
            ) : null}

            <div className='flex flex-wrap items-center gap-3'>
              <Button
                type='submit'
                className='h-11'
                disabled={status === 'saving'}
              >
                {status === 'saving'
                  ? t('profile.appearance.applying')
                  : t('profile.appearance.apply')}
              </Button>
              <Button
                type='button'
                variant='outline'
                className='h-11'
                disabled={status === 'saving'}
                onClick={handleRestoreDefaults}
              >
                <RotateCcw className='size-4' aria-hidden='true' />
                {t('profile.appearance.restoreDefaults')}
              </Button>
            </div>
          </form>
        </Form>
      </CardContent>
    </Card>
  )
}
