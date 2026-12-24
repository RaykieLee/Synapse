import { describe, expect, it, vi } from 'vitest'
import type { Theme } from '@/lib/theme-preference'
import { attachThemeHotkey } from './theme-hotkey'

type ThemeHotkeyDocument = Pick<
  Document,
  'addEventListener' | 'removeEventListener' | 'querySelector'
>

function setupHotkey(theme: Theme = 'light') {
  const setTheme = vi.fn()
  let listener: ((event: KeyboardEvent) => void) | null = null
  const doc = {
    addEventListener: vi.fn((type: string, handler: EventListener) => {
      if (type === 'keydown') {
        listener = handler as (event: KeyboardEvent) => void
      }
    }),
    removeEventListener: vi.fn((type: string, handler: EventListener) => {
      if (type === 'keydown' && listener === handler) listener = null
    }),
    querySelector: vi.fn(() => null),
  } as unknown as ThemeHotkeyDocument
  const detach = attachThemeHotkey({ theme, setTheme }, doc)

  const dispatch = (event: KeyboardEvent) => {
    listener?.(event)
  }
  return { setTheme, doc, detach, dispatch }
}

function keydownEvent(
  overrides: Record<string, unknown> = {},
): KeyboardEvent & { preventDefault: ReturnType<typeof vi.fn> } {
  return {
    key: 'd',
    code: 'KeyD',
    metaKey: false,
    ctrlKey: true,
    shiftKey: true,
    altKey: false,
    repeat: false,
    isComposing: false,
    keyCode: 68,
    defaultPrevented: false,
    target: null,
    preventDefault: vi.fn(),
    ...overrides,
  } as unknown as KeyboardEvent & { preventDefault: ReturnType<typeof vi.fn> }
}

describe('theme hotkey', () => {
  it('cycles the theme on Cmd/Ctrl+Shift+D', () => {
    const light = setupHotkey('light')
    const ctrlEvent = keydownEvent()
    light.dispatch(ctrlEvent)
    expect(ctrlEvent.preventDefault).toHaveBeenCalledOnce()
    expect(light.setTheme).toHaveBeenCalledWith('dark')

    const dark = setupHotkey('dark')
    const metaEvent = keydownEvent({ ctrlKey: false, metaKey: true })
    dark.dispatch(metaEvent)
    expect(metaEvent.preventDefault).toHaveBeenCalledOnce()
    expect(dark.setTheme).toHaveBeenCalledWith('system')

    const system = setupHotkey('system')
    const upperEvent = keydownEvent({ key: 'D', code: '' })
    system.dispatch(upperEvent)
    expect(upperEvent.preventDefault).toHaveBeenCalledOnce()
    expect(system.setTheme).toHaveBeenCalledWith('light')
  })

  it('accepts KeyD when the keyboard layout changes the character', () => {
    const { setTheme, dispatch } = setupHotkey('light')
    const event = keydownEvent({ key: '∂', code: 'KeyD' })
    dispatch(event)
    expect(event.preventDefault).toHaveBeenCalledOnce()
    expect(setTheme).toHaveBeenCalledWith('dark')
  })

  it('ignores unrelated chords, repeats, composition, and handled events', () => {
    const { setTheme, dispatch } = setupHotkey()
    const events = [
      keydownEvent({ ctrlKey: false, metaKey: false }),
      keydownEvent({ shiftKey: false }),
      keydownEvent({ altKey: true }),
      keydownEvent({ repeat: true }),
      keydownEvent({ isComposing: true }),
      keydownEvent({ keyCode: 229 }),
      keydownEvent({ key: 'e', code: 'KeyE' }),
      keydownEvent({ defaultPrevented: true }),
    ]
    for (const event of events) dispatch(event)
    expect(setTheme).not.toHaveBeenCalled()
    for (const event of events) {
      expect(event.preventDefault).not.toHaveBeenCalled()
    }
  })

  it('ignores typing targets and open overlays', () => {
    const { setTheme, dispatch, doc } = setupHotkey()
    const typingTargets = [
      { closest: (selector: string) => (selector.includes('input') ? {} : null) },
      { isContentEditable: true, closest: () => null },
      {
        closest: (selector: string) =>
          selector.includes('[role="textbox"]') ? {} : null,
      },
    ]
    for (const target of typingTargets) {
      const event = keydownEvent({ target })
      dispatch(event)
      expect(event.preventDefault).not.toHaveBeenCalled()
    }

    vi.mocked(doc.querySelector).mockReturnValueOnce({} as Element)
    const overlayEvent = keydownEvent()
    dispatch(overlayEvent)
    expect(overlayEvent.preventDefault).not.toHaveBeenCalled()
    expect(setTheme).not.toHaveBeenCalled()

    const normalEvent = keydownEvent({
      target: { isContentEditable: false, closest: () => null },
    })
    dispatch(normalEvent)
    expect(normalEvent.preventDefault).toHaveBeenCalledOnce()
    expect(setTheme).toHaveBeenCalledWith('dark')
  })

  it('removes the keydown listener on detach', () => {
    const { setTheme, dispatch, detach, doc } = setupHotkey()
    detach()
    expect(doc.removeEventListener).toHaveBeenCalledWith(
      'keydown',
      expect.any(Function),
    )
    const event = keydownEvent()
    dispatch(event)
    expect(event.preventDefault).not.toHaveBeenCalled()
    expect(setTheme).not.toHaveBeenCalled()
  })
})
