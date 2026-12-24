import { createContext, useContext, useEffect, useState } from 'react'
import {
  DEFAULT_THEME,
  THEME_COOKIE_NAME,
  type Theme,
  type ThemeCookieStage,
  readThemeCookie,
  stageThemeCookie,
  migrateLegacyThemeCookie,
  resetThemeCookie,
} from '@/lib/theme-preference'
import { useThemeHotkey } from './theme-hotkey'

type ResolvedTheme = Exclude<Theme, 'system'>

function readSystemTheme(): ResolvedTheme {
  if (
    typeof window === 'undefined' ||
    typeof window.matchMedia !== 'function'
  ) {
    return 'light'
  }
  return window.matchMedia('(prefers-color-scheme: dark)').matches
    ? 'dark'
    : 'light'
}

type ThemeProviderProps = {
  children: React.ReactNode
  defaultTheme?: Theme
  storageKey?: string
}

type ThemeProviderState = {
  defaultTheme: Theme
  storageKey: string
  resolvedTheme: ResolvedTheme
  theme: Theme
  setTheme: (theme: Theme) => void
  stageTheme: (theme: Theme) => ThemeCookieStage
  applyTheme: (theme: Theme) => void
  resetTheme: () => void
}

const initialState: ThemeProviderState = {
  defaultTheme: DEFAULT_THEME,
  storageKey: THEME_COOKIE_NAME,
  resolvedTheme: 'light',
  theme: DEFAULT_THEME,
  setTheme: () => null,
  stageTheme: () => ({ rollback: () => true }),
  applyTheme: () => null,
  resetTheme: () => null,
}

const ThemeContext = createContext<ThemeProviderState>(initialState)

export function ThemeProvider({
  children,
  defaultTheme = DEFAULT_THEME,
  storageKey = THEME_COOKIE_NAME,
  ...props
}: ThemeProviderProps) {
  const [theme, _setTheme] = useState<Theme>(
    () => readThemeCookie(storageKey) || defaultTheme
  )
  const [systemTheme, setSystemTheme] = useState<ResolvedTheme>(readSystemTheme)

  useEffect(() => {
    migrateLegacyThemeCookie(storageKey)
  }, [storageKey])

  const resolvedTheme: ResolvedTheme = theme === 'system' ? systemTheme : theme

  useEffect(() => {
    const root = window.document.documentElement
    const mediaQuery =
      typeof window.matchMedia === 'function'
        ? window.matchMedia('(prefers-color-scheme: dark)')
        : null

    const applyDocumentTheme = (currentResolvedTheme: ResolvedTheme) => {
      root.classList.remove('light', 'dark') // Remove existing theme classes
      root.classList.add(currentResolvedTheme) // Add the new theme class
    }

    const currentSystemTheme: ResolvedTheme = mediaQuery?.matches
      ? 'dark'
      : 'light'
    applyDocumentTheme(theme === 'system' ? currentSystemTheme : theme)

    if (!mediaQuery) return

    const handleChange = () => {
      const nextSystemTheme: ResolvedTheme = mediaQuery.matches
        ? 'dark'
        : 'light'
      setSystemTheme(nextSystemTheme)
      if (theme === 'system') {
        applyDocumentTheme(nextSystemTheme)
      }
    }

    mediaQuery.addEventListener('change', handleChange)

    return () => mediaQuery.removeEventListener('change', handleChange)
  }, [theme])

  const stageTheme = (theme: Theme) => stageThemeCookie(storageKey, theme)
  const applyTheme = (theme: Theme) => {
    _setTheme(theme)
  }
  const setTheme = (theme: Theme) => {
    stageTheme(theme)
    applyTheme(theme)
  }

  const resetTheme = () => {
    resetThemeCookie(storageKey)
    _setTheme(DEFAULT_THEME)
  }

  useThemeHotkey({ theme, setTheme })

  const contextValue = {
    defaultTheme,
    storageKey,
    resolvedTheme,
    resetTheme,
    stageTheme,
    applyTheme,
    theme,
    setTheme,
  }

  return (
    <ThemeContext value={contextValue} {...props}>
      {children}
    </ThemeContext>
  )
}

// eslint-disable-next-line react-refresh/only-export-components
export const useTheme = () => {
  const context = useContext(ThemeContext)

  if (!context) throw new Error('useTheme must be used within a ThemeProvider')

  return context
}
