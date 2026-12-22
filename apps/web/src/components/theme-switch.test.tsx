import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { getCookie, removeCookie, setCookie } from '@/lib/cookies'
import { setLocale } from '@/lib/i18n'
import { THEME_COOKIE_NAME } from '@/lib/theme-preference'
import { DirectionProvider } from '@/context/direction-provider'
import { FontProvider } from '@/context/font-provider'
import { LayoutProvider } from '@/context/layout-provider'
import { ThemeProvider } from '@/context/theme-provider'
import { SidebarProvider } from '@/components/ui/sidebar'
import { ThemeSwitch } from '@/components/theme-switch'
import { AppearanceTab } from '@/modules/platform/profile/appearance-tab'

describe('ThemeSwitch SSR smoke tests', () => {
  afterEach(() => {
    setLocale('zh-CN')
  })

  it('renders a direct toggle button without dropdown menu semantics in zh-CN', () => {
    setLocale('zh-CN')
    const html = renderToStaticMarkup(
      <ThemeProvider defaultTheme='light'>
        <ThemeSwitch />
      </ThemeProvider>,
    )

    expect(html).toContain('type="button"')
    expect(html).toContain('data-theme-mode="light"')
    expect(html).toContain('aria-label="切换主题：当前为浅色，点击切换为深色"')
    expect(html).toContain('title="切换主题：当前为浅色，点击切换为深色"')
    expect(html).toContain('role="status"')
    expect(html).not.toContain('aria-haspopup')
    expect(html).not.toContain('aria-expanded')
    expect(html).not.toContain('role="menu"')
    expect(html).not.toContain('role="menuitem"')
  })

  it('renders English accessible labels for dark and system modes', () => {
    setLocale('en-US')
    const darkHtml = renderToStaticMarkup(
      <ThemeProvider defaultTheme='dark'>
        <ThemeSwitch />
      </ThemeProvider>,
    )
    expect(darkHtml).toContain('data-theme-mode="dark"')
    expect(darkHtml).toContain(
      'aria-label="Switch theme: currently Dark, click to switch to System"',
    )

    const systemHtml = renderToStaticMarkup(
      <ThemeProvider defaultTheme='system'>
        <ThemeSwitch />
      </ThemeProvider>,
    )
    expect(systemHtml).toContain('data-theme-mode="system"')
    expect(systemHtml).toContain(
      'aria-label="Switch theme: currently System, click to switch to Light"',
    )
  })
})

const isBrowser =
  typeof window !== 'undefined' && typeof document !== 'undefined'

function ensureThemeColorMeta(): HTMLMetaElement {
  let meta = document.querySelector(
    "meta[name='theme-color']",
  ) as HTMLMetaElement | null
  if (!meta) {
    meta = document.createElement('meta')
    meta.name = 'theme-color'
    meta.content = '#fff'
    document.head.appendChild(meta)
  }
  return meta
}

function mockMatchMedia(matchesDark: boolean) {
  let currentDark = matchesDark
  const listeners = new Set<(event: MediaQueryListEvent) => void>()

  const mediaQueryList = {
    get matches() {
      return currentDark
    },
    media: '(prefers-color-scheme: dark)',
    onchange: null,
    addEventListener: vi.fn(
      (event: string, listener: (e: MediaQueryListEvent) => void) => {
        if (event === 'change') listeners.add(listener)
      },
    ),
    removeEventListener: vi.fn(
      (event: string, listener: (e: MediaQueryListEvent) => void) => {
        if (event === 'change') listeners.delete(listener)
      },
    ),
    addListener: vi.fn(),
    removeListener: vi.fn(),
    dispatchEvent: vi.fn(),
  }

  vi.spyOn(window, 'matchMedia').mockImplementation((query: string) => {
    if (query === '(prefers-color-scheme: dark)') {
      return mediaQueryList as unknown as MediaQueryList
    }
    return {
      matches: false,
      media: query,
      onchange: null,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      addListener: vi.fn(),
      removeListener: vi.fn(),
      dispatchEvent: vi.fn(),
    } as unknown as MediaQueryList
  })

  return {
    setDark(nextDark: boolean) {
      currentDark = nextDark
      const event = {
        matches: nextDark,
        media: '(prefers-color-scheme: dark)',
      } as MediaQueryListEvent
      listeners.forEach((listener) => listener(event))
    },
  }
}

describe.runIf(isBrowser)('ThemeSwitch interactive browser verification', () => {
  beforeEach(() => {
    setLocale('zh-CN')
    removeCookie(THEME_COOKIE_NAME)
    removeCookie('vite-ui-theme')
    document.documentElement.classList.remove('light', 'dark')
    ensureThemeColorMeta()
  })

  afterEach(async () => {
    vi.restoreAllMocks()
    removeCookie(THEME_COOKIE_NAME)
    removeCookie('vite-ui-theme')
    setLocale('zh-CN')
    const { cleanup } = await import('vitest-browser-react')
    await cleanup()
  })

  it('cycles light -> dark -> system -> light directly without opening any popup menu', async () => {
    const { render } = await import('vitest-browser-react')
    mockMatchMedia(false)
    setCookie(THEME_COOKIE_NAME, 'light')

    const screen = await render(
      <ThemeProvider>
        <ThemeSwitch />
      </ThemeProvider>,
    )

    const meta = ensureThemeColorMeta()
    const button = screen.getByRole('button')
    const status = screen.getByRole('status')

    await expect
      .element(button)
      .toHaveAttribute('aria-label', '切换主题：当前为浅色，点击切换为深色')
    await expect.element(button).toHaveAttribute('data-theme-mode', 'light')
    expect(button.element().getAttribute('aria-haspopup')).toBeNull()
    expect(button.element().getAttribute('aria-expanded')).toBeNull()
    expect(document.querySelector('[role="menu"]')).toBeNull()
    expect(document.documentElement.classList.contains('light')).toBe(true)
    expect(meta.getAttribute('content')).toBe('#fff')

    // Click 1: light -> dark
    await button.click()
    await expect
      .element(button)
      .toHaveAttribute('aria-label', '切换主题：当前为深色，点击切换为跟随系统')
    await expect.element(button).toHaveAttribute('data-theme-mode', 'dark')
    await expect.element(status).toHaveTextContent('主题已切换为深色')
    expect(getCookie(THEME_COOKIE_NAME)).toBe('dark')
    expect(document.documentElement.classList.contains('dark')).toBe(true)
    expect(meta.getAttribute('content')).toBe('#020817')
    expect(document.querySelector('[role="menu"]')).toBeNull()
    expect(document.querySelector('[role="menuitem"]')).toBeNull()

    // Click 2: dark -> system
    await button.click()
    await expect
      .element(button)
      .toHaveAttribute('aria-label', '切换主题：当前为跟随系统，点击切换为浅色')
    await expect.element(button).toHaveAttribute('data-theme-mode', 'system')
    await expect.element(status).toHaveTextContent('主题已切换为跟随系统')
    expect(getCookie(THEME_COOKIE_NAME)).toBe('system')
    expect(document.documentElement.classList.contains('light')).toBe(true)
    expect(meta.getAttribute('content')).toBe('#fff')
    expect(document.querySelector('[role="menu"]')).toBeNull()

    // Click 3: system -> light
    await button.click()
    await expect
      .element(button)
      .toHaveAttribute('aria-label', '切换主题：当前为浅色，点击切换为深色')
    await expect.element(button).toHaveAttribute('data-theme-mode', 'light')
    await expect.element(status).toHaveTextContent('主题已切换为浅色')
    expect(getCookie(THEME_COOKIE_NAME)).toBe('light')
    expect(document.documentElement.classList.contains('light')).toBe(true)
    expect(meta.getAttribute('content')).toBe('#fff')
    expect(document.querySelector('[role="menu"]')).toBeNull()

    await screen.unmount()
  })

  it('cycles based on saved mode (system -> light) regardless of OS color scheme', async () => {
    const { render } = await import('vitest-browser-react')
    const meta = ensureThemeColorMeta()

    // Case A: saved mode = system, OS prefers light (resolved = light) -> next MUST be light, not dark
    mockMatchMedia(false)
    setCookie(THEME_COOKIE_NAME, 'system')
    const lightOsScreen = await render(
      <ThemeProvider>
        <ThemeSwitch />
      </ThemeProvider>,
    )
    const lightOsBtn = lightOsScreen.getByRole('button')
    await expect
      .element(lightOsBtn)
      .toHaveAttribute('data-theme-mode', 'system')
    await lightOsBtn.click()
    await expect
      .element(lightOsBtn)
      .toHaveAttribute('data-theme-mode', 'light')
    expect(getCookie(THEME_COOKIE_NAME)).toBe('light')
    await lightOsScreen.unmount()

    // Case B: saved mode = system, OS prefers dark (resolved = dark) -> next MUST be light
    vi.restoreAllMocks()
    const mediaCtrl = mockMatchMedia(true)
    setCookie(THEME_COOKIE_NAME, 'system')
    const darkOsScreen = await render(
      <ThemeProvider>
        <ThemeSwitch />
      </ThemeProvider>,
    )
    const darkOsBtn = darkOsScreen.getByRole('button')
    await expect.element(darkOsBtn).toHaveAttribute('data-theme-mode', 'system')
    expect(document.documentElement.classList.contains('dark')).toBe(true)
    expect(meta.getAttribute('content')).toBe('#020817')

    // Dynamic OS change while in system mode updates theme-color and document class
    mediaCtrl.setDark(false)
    await expect
      .poll(() => document.documentElement.classList.contains('light'))
      .toBe(true)
    await expect.poll(() => meta.getAttribute('content')).toBe('#fff')

    // Clicking from system still goes to light
    await darkOsBtn.click()
    await expect.element(darkOsBtn).toHaveAttribute('data-theme-mode', 'light')
    expect(getCookie(THEME_COOKIE_NAME)).toBe('light')
    await darkOsScreen.unmount()
  })

  it('stays bidirectionally synchronized with AppearanceTab and persists across remount', async () => {
    const { render } = await import('vitest-browser-react')
    mockMatchMedia(false)

    const renderShell = () =>
      render(
        <ThemeProvider>
          <FontProvider>
            <DirectionProvider>
              <LayoutProvider>
                <SidebarProvider>
                  <ThemeSwitch />
                  <AppearanceTab />
                </SidebarProvider>
              </LayoutProvider>
            </DirectionProvider>
          </FontProvider>
        </ThemeProvider>,
      )

    const screen = await renderShell()
    const toggleBtn = screen.getByRole('button', { name: /切换主题：/ })
    const systemRadio = screen.getByRole('radio', { name: '跟随系统' })
    const lightRadio = screen.getByRole('radio', { name: '浅色' })
    const darkRadio = screen.getByRole('radio', { name: '深色' })

    // Default saved mode is system
    await expect.element(toggleBtn).toHaveAttribute('data-theme-mode', 'system')
    await expect.element(systemRadio).toHaveAttribute('aria-checked', 'true')

    // Click ThemeSwitch: system -> light (AppearanceTab updates)
    await toggleBtn.click()
    await expect.element(toggleBtn).toHaveAttribute('data-theme-mode', 'light')
    await expect.element(lightRadio).toHaveAttribute('aria-checked', 'true')
    expect(getCookie(THEME_COOKIE_NAME)).toBe('light')

    // Select dark in AppearanceTab -> ThemeSwitch updates and next click goes to system
    await darkRadio.click()
    await expect.element(darkRadio).toHaveAttribute('aria-checked', 'true')
    await expect.element(toggleBtn).toHaveAttribute('data-theme-mode', 'dark')
    expect(getCookie(THEME_COOKIE_NAME)).toBe('dark')

    // Unmount & remount simulates page reload -> persisted dark mode is restored
    await screen.unmount()
    const reloaded = await renderShell()
    const reloadedToggle = reloaded.getByRole('button', { name: /切换主题：/ })
    const reloadedDarkRadio = reloaded.getByRole('radio', { name: '深色' })
    const reloadedSystemRadio = reloaded.getByRole('radio', {
      name: '跟随系统',
    })

    await expect
      .element(reloadedToggle)
      .toHaveAttribute('data-theme-mode', 'dark')
    await expect
      .element(reloadedDarkRadio)
      .toHaveAttribute('aria-checked', 'true')

    // Next click after reload continues cycle: dark -> system
    await reloadedToggle.click()
    await expect
      .element(reloadedToggle)
      .toHaveAttribute('data-theme-mode', 'system')
    await expect
      .element(reloadedSystemRadio)
      .toHaveAttribute('aria-checked', 'true')
    expect(getCookie(THEME_COOKIE_NAME)).toBe('system')

    await reloaded.unmount()
  })

  it('supports keyboard activation (Enter / Space) and English labels', async () => {
    const { render } = await import('vitest-browser-react')
    const { userEvent } = await import('vitest/browser')
    mockMatchMedia(false)
    setLocale('en-US')
    setCookie(THEME_COOKIE_NAME, 'light')

    const screen = await render(
      <ThemeProvider>
        <ThemeSwitch />
      </ThemeProvider>,
    )

    const button = screen.getByRole('button')
    const status = screen.getByRole('status')

    ;(button.element() as HTMLButtonElement).focus()
    await expect.element(button).toHaveFocus()
    await expect
      .element(button)
      .toHaveAttribute(
        'aria-label',
        'Switch theme: currently Light, click to switch to Dark',
      )

    await userEvent.keyboard('{Enter}')
    await expect.element(button).toHaveAttribute('data-theme-mode', 'dark')
    await expect.element(status).toHaveTextContent('Theme switched to Dark')

    await userEvent.keyboard(' ')
    await expect.element(button).toHaveAttribute('data-theme-mode', 'system')
    await expect.element(status).toHaveTextContent('Theme switched to System')

    await userEvent.keyboard('{Enter}')
    await expect.element(button).toHaveAttribute('data-theme-mode', 'light')
    await expect.element(status).toHaveTextContent('Theme switched to Light')
    expect(document.querySelector('[role="menu"]')).toBeNull()

    await screen.unmount()
  })

  it('keeps current theme unchanged and reports toast error when cookie persistence fails', async () => {
    const { render } = await import('vitest-browser-react')
    const { toast } = await import('sonner')
    mockMatchMedia(false)
    setCookie(THEME_COOKIE_NAME, 'light')

    const toastErrorSpy = vi.spyOn(toast, 'error').mockImplementation(() => '')
    const cookieDescriptor = Object.getOwnPropertyDescriptor(
      Document.prototype,
      'cookie',
    )
    Object.defineProperty(document, 'cookie', {
      configurable: true,
      get: () => `${THEME_COOKIE_NAME}=light`,
      set: () => {
        // Simulate blocked cookie writes
      },
    })

    try {
      const screen = await render(
        <ThemeProvider>
          <ThemeSwitch />
        </ThemeProvider>,
      )

      const button = screen.getByRole('button')
      await expect.element(button).toHaveAttribute('data-theme-mode', 'light')
      await button.click()

      await expect.element(button).toHaveAttribute('data-theme-mode', 'light')
      expect(toastErrorSpy).toHaveBeenCalledWith(
        '浏览器未能确认外观 Cookie 写入，变更未应用。',
      )

      await screen.unmount()
    } finally {
      if (cookieDescriptor) {
        Object.defineProperty(Document.prototype, 'cookie', cookieDescriptor)
      }
      delete (document as { cookie?: string }).cookie
    }
  })
})
