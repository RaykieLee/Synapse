import { useEffect } from 'react'
import { getNextTheme, type Theme } from '@/lib/theme-preference'

type ThemeHotkeyTarget = {
  isContentEditable?: boolean
  closest?: (selector: string) => unknown
}

type ThemeHotkeyDocument = Pick<
  Document,
  'addEventListener' | 'removeEventListener' | 'querySelector'
>

type ThemeHotkeyOptions = {
  theme: Theme
  setTheme: (theme: Theme) => void
}

const BLOCKING_OVERLAY_SELECTOR =
  '[aria-modal="true"], [role="dialog"][data-state="open"], [role="menu"][data-state="open"], [role="listbox"][data-state="open"]'

export function isThemeHotkeyIgnoredTarget(event: {
  target: EventTarget | null
}): boolean {
  const target = event.target as ThemeHotkeyTarget | null
  if (!target || typeof target.closest !== 'function') return false
  return Boolean(
    target.isContentEditable ||
      target.closest(
        'input, textarea, select, [contenteditable=""], [contenteditable="true"], [role="textbox"]',
      ),
  )
}

export function attachThemeHotkey(
  { theme, setTheme }: ThemeHotkeyOptions,
  doc: ThemeHotkeyDocument = document,
) {
  const handleKeyDown = (event: KeyboardEvent) => {
    if (
      event.defaultPrevented ||
      event.repeat ||
      event.isComposing ||
      event.keyCode === 229 ||
      !(event.metaKey || event.ctrlKey) ||
      !event.shiftKey ||
      event.altKey ||
      (event.key.toLowerCase() !== 'd' && event.code !== 'KeyD')
    ) {
      return
    }
    if (isThemeHotkeyIgnoredTarget(event)) return
    if (doc.querySelector(BLOCKING_OVERLAY_SELECTOR)) return

    event.preventDefault()
    setTheme(getNextTheme(theme))
  }

  doc.addEventListener('keydown', handleKeyDown)
  return () => doc.removeEventListener('keydown', handleKeyDown)
}

export function useThemeHotkey(options: ThemeHotkeyOptions) {
  const { theme, setTheme } = options
  useEffect(() => attachThemeHotkey({ theme, setTheme }), [theme, setTheme])
}
