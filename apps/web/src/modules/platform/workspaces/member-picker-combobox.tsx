import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from 'react'
import { Check, Loader2, RefreshCw, Search, X } from 'lucide-react'
import { flushSync } from 'react-dom'
import { useI18n } from '@/lib/i18n'
import { Avatar, AvatarFallback } from '@/components/ui/avatar'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'

export interface MemberPickerOption {
  userId: string
  email: string
  fullName?: string | null
  pillLabel?: string
  pillVariant?: 'default' | 'secondary' | 'outline' | 'destructive'
  disabled?: boolean
}

export interface MemberPickerComboboxProps {
  id?: string
  labelId?: string
  open?: boolean
  onOpenChange?: (open: boolean) => void
  options: readonly MemberPickerOption[]
  selectedUserId: string | null
  searchValue: string
  onSearchChange: (value: string) => void
  onSelect: (option: MemberPickerOption | null) => void
  placeholder: string
  emptyText: string
  isLoading?: boolean
  isError?: boolean
  errorText?: string
  onRetry?: () => void
  disabled?: boolean
}

export function MemberPickerCombobox({
  id,
  labelId,
  open: openProp,
  onOpenChange,
  options,
  selectedUserId,
  searchValue,
  onSearchChange,
  onSelect,
  placeholder,
  emptyText,
  isLoading = false,
  isError = false,
  errorText,
  onRetry,
  disabled = false,
}: MemberPickerComboboxProps) {
  const { t } = useI18n()
  const generatedId = useId()
  const inputId = id ?? generatedId
  const listboxId = `${inputId}-listbox`

  const [uncontrolledOpen, setUncontrolledOpen] = useState(false)
  const isControlled = openProp !== undefined
  const open = isControlled ? openProp : uncontrolledOpen
  const [highlightedIndex, setHighlightedIndex] = useState(0)
  const containerRef = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  const lastKeyWasTabRef = useRef(false)
  const blurRafRef = useRef<number | null>(null)
  const tabResetRafRef = useRef<number | null>(null)
  const isOpen = open && !disabled

  const cancelBlurRaf = useCallback(() => {
    if (blurRafRef.current !== null) {
      window.cancelAnimationFrame(blurRafRef.current)
      blurRafRef.current = null
    }
  }, [])

  const cancelTabResetRaf = useCallback(() => {
    if (tabResetRafRef.current !== null) {
      window.cancelAnimationFrame(tabResetRafRef.current)
      tabResetRafRef.current = null
    }
  }, [])

  const setOpen = useCallback(
    (nextOpen: boolean) => {
      if (!isControlled) {
        setUncontrolledOpen(nextOpen)
      }
      onOpenChange?.(nextOpen)
    },
    [isControlled, onOpenChange]
  )

  const isOpenRef = useRef(isOpen)
  const setOpenRef = useRef(setOpen)

  useLayoutEffect(() => {
    isOpenRef.current = isOpen
    setOpenRef.current = setOpen
  }, [isOpen, setOpen])

  const selectedOption =
    options.find((item) => item.userId === selectedUserId) ?? null

  const safeHighlightedIndex =
    options.length > 0 ? Math.min(highlightedIndex, options.length - 1) : 0

  useEffect(() => {
    const handleDocumentKeyDown = (event: KeyboardEvent) => {
      const isTabKey =
        event.key === 'Tab' && !event.altKey && !event.ctrlKey && !event.metaKey
      if (isTabKey) {
        lastKeyWasTabRef.current = true
        cancelTabResetRaf()
        tabResetRafRef.current = window.requestAnimationFrame(() => {
          tabResetRafRef.current = null
          lastKeyWasTabRef.current = false
        })
      } else {
        cancelTabResetRaf()
        lastKeyWasTabRef.current = false
      }
    }
    const handleDocumentPointerDown = () => {
      cancelTabResetRaf()
      lastKeyWasTabRef.current = false
    }
    document.addEventListener('keydown', handleDocumentKeyDown, {
      capture: true,
    })
    document.addEventListener('pointerdown', handleDocumentPointerDown, {
      capture: true,
    })
    return () => {
      document.removeEventListener('keydown', handleDocumentKeyDown, {
        capture: true,
      })
      document.removeEventListener('pointerdown', handleDocumentPointerDown, {
        capture: true,
      })
      cancelBlurRaf()
      cancelTabResetRaf()
    }
  }, [cancelBlurRaf, cancelTabResetRaf])

  useEffect(() => {
    const handleOutsideClick = (event: MouseEvent) => {
      if (
        isOpenRef.current &&
        containerRef.current &&
        !containerRef.current.contains(event.target as Node)
      ) {
        isOpenRef.current = false
        setOpenRef.current(false)
      }
    }
    document.addEventListener('mousedown', handleOutsideClick)
    return () => document.removeEventListener('mousedown', handleOutsideClick)
  }, [])

  // Register on window during mount so capture-phase Escape ALWAYS runs before
  // Radix DismissableLayer's document-level capture listener regardless of mount order.
  useEffect(() => {
    const handleCaptureEscape = (event: KeyboardEvent) => {
      if (isOpenRef.current && event.key === 'Escape') {
        isOpenRef.current = false
        event.preventDefault()
        event.stopPropagation()
        event.stopImmediatePropagation()
        setOpenRef.current(false)
      }
    }
    window.addEventListener('keydown', handleCaptureEscape, { capture: true })
    return () =>
      window.removeEventListener('keydown', handleCaptureEscape, {
        capture: true,
      })
  }, [])

  const activeDescendantId =
    isOpen && options[safeHighlightedIndex]
      ? `${listboxId}-opt-${safeHighlightedIndex}`
      : undefined

  const handleKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (disabled) return
    if (event.key === 'ArrowDown') {
      event.preventDefault()
      if (!isOpen) {
        setOpen(true)
        setHighlightedIndex(0)
      } else if (options.length > 0) {
        setHighlightedIndex((prev) => (prev + 1) % options.length)
      }
    } else if (event.key === 'ArrowUp') {
      event.preventDefault()
      if (!isOpen) {
        setOpen(true)
        setHighlightedIndex(Math.max(0, options.length - 1))
      } else if (options.length > 0) {
        setHighlightedIndex((prev) =>
          prev <= 0 ? options.length - 1 : prev - 1
        )
      }
    } else if (event.key === 'Enter' && isOpen) {
      event.preventDefault()
      const current = options[safeHighlightedIndex]
      if (current && !current.disabled) {
        onSelect(current)
        setOpen(false)
      }
    } else if (event.key === 'Escape' && isOpen) {
      isOpenRef.current = false
      event.preventDefault()
      event.stopPropagation()
      event.nativeEvent?.stopImmediatePropagation?.()
      setOpen(false)
    } else if (
      event.key === 'Tab' &&
      !event.altKey &&
      !event.ctrlKey &&
      !event.metaKey
    ) {
      cancelTabResetRaf()
      lastKeyWasTabRef.current = false
      if (isOpen) {
        isOpenRef.current = false
        flushSync(() => {
          setOpen(false)
        })
      }
    }
  }

  return (
    <div className='space-y-2'>
      <div
        ref={containerRef}
        className='relative'
        onFocus={() => {
          cancelBlurRaf()
        }}
        onBlur={() => {
          cancelBlurRaf()
          blurRafRef.current = window.requestAnimationFrame(() => {
            blurRafRef.current = null
            if (
              isOpenRef.current &&
              containerRef.current &&
              document.activeElement &&
              !containerRef.current.contains(document.activeElement) &&
              document.activeElement !== document.body
            ) {
              isOpenRef.current = false
              setOpenRef.current(false)
            }
          })
        }}
      >
        <Search
          className='pointer-events-none absolute inset-s-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground'
          aria-hidden='true'
        />
        <Input
          ref={inputRef}
          id={inputId}
          type='text'
          role='combobox'
          aria-labelledby={labelId}
          aria-expanded={isOpen}
          aria-controls={listboxId}
          aria-autocomplete='list'
          aria-activedescendant={activeDescendantId}
          value={searchValue}
          disabled={disabled}
          placeholder={placeholder}
          onPointerDown={() => {
            lastKeyWasTabRef.current = false
            if (!disabled) setOpen(true)
          }}
          onClick={() => {
            if (!disabled) setOpen(true)
          }}
          onFocus={() => {
            cancelBlurRaf()
            if (lastKeyWasTabRef.current && !disabled) {
              cancelTabResetRaf()
              lastKeyWasTabRef.current = false
              setOpen(true)
            }
          }}
          onChange={(e) => {
            onSearchChange(e.target.value)
            setOpen(true)
            setHighlightedIndex(0)
          }}
          onKeyDown={handleKeyDown}
          className='min-h-11 ps-9 pe-9'
        />
        {isLoading ? (
          <Loader2
            className='pointer-events-none absolute inset-e-3 top-1/2 size-4 -translate-y-1/2 animate-spin text-muted-foreground'
            aria-hidden='true'
          />
        ) : searchValue ? (
          <button
            type='button'
            disabled={disabled}
            aria-label={t('workspaces.clearSearch')}
            onClick={() => {
              onSearchChange('')
              setOpen(true)
              setHighlightedIndex(0)
              inputRef.current?.focus()
            }}
            className='absolute inset-e-1.5 top-1/2 flex size-8 -translate-y-1/2 items-center justify-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground'
          >
            <X className='size-4' aria-hidden='true' />
          </button>
        ) : null}

        {/* Dropdown listbox overlay */}
        {isOpen && (
          <div
            id={listboxId}
            role='listbox'
            tabIndex={-1}
            aria-labelledby={labelId}
            className='absolute inset-x-0 top-full z-50 mt-1 max-h-48 overflow-y-auto rounded-md border bg-popover p-1 text-popover-foreground shadow-md'
          >
            {isError ? (
              <div className='flex flex-col items-center gap-2 px-3 py-4 text-center text-xs text-destructive'>
                <p>{errorText || t('common.retry')}</p>
                {onRetry && (
                  <Button
                    type='button'
                    size='sm'
                    variant='outline'
                    className='min-h-9'
                    onClick={onRetry}
                  >
                    <RefreshCw className='me-1 size-3' aria-hidden='true' />
                    {t('common.retry')}
                  </Button>
                )}
              </div>
            ) : isLoading && options.length === 0 ? (
              <div className='flex items-center justify-center gap-2 px-3 py-6 text-xs text-muted-foreground'>
                <Loader2 className='size-4 animate-spin' aria-hidden='true' />
                <span>{t('common.loading')}</span>
              </div>
            ) : options.length === 0 ? (
              <p className='px-3 py-6 text-center text-xs text-muted-foreground'>
                {emptyText}
              </p>
            ) : (
              options.map((option, index) => {
                const isSelected = option.userId === selectedUserId
                const isHighlighted = index === safeHighlightedIndex
                const display = option.fullName?.trim() || option.email
                const initials = display.slice(0, 2).toUpperCase()
                return (
                  <div
                    key={option.userId}
                    id={`${listboxId}-opt-${index}`}
                    role='option'
                    aria-selected={isSelected}
                    aria-disabled={option.disabled}
                    onMouseEnter={() => setHighlightedIndex(index)}
                    onMouseDown={(e) => {
                      e.preventDefault()
                      if (!option.disabled) {
                        onSelect(option)
                        setOpen(false)
                      }
                    }}
                    className={`flex min-h-11 cursor-pointer items-center justify-between gap-2 rounded-sm px-2.5 py-2 text-sm transition-colors ${
                      isHighlighted ? 'bg-accent text-accent-foreground' : ''
                    } ${option.disabled ? 'cursor-not-allowed opacity-50' : ''}`}
                  >
                    <div className='flex min-w-0 flex-1 items-center gap-2.5'>
                      <Avatar className='size-7 shrink-0'>
                        <AvatarFallback className='text-[11px]'>
                          {initials}
                        </AvatarFallback>
                      </Avatar>
                      <div className='min-w-0 flex-1'>
                        <p className='truncate font-medium'>{display}</p>
                        <p className='truncate text-xs text-muted-foreground'>
                          {option.email}
                        </p>
                      </div>
                    </div>
                    <div className='flex shrink-0 items-center gap-1.5'>
                      {option.pillLabel && (
                        <Badge
                          variant={option.pillVariant ?? 'secondary'}
                          className='max-w-36 truncate text-[10px]'
                        >
                          {option.pillLabel}
                        </Badge>
                      )}
                      {isSelected && (
                        <Check
                          className='size-4 shrink-0 text-primary'
                          aria-hidden='true'
                        />
                      )}
                    </div>
                  </div>
                )
              })
            )}
          </div>
        )}
      </div>

      {/* Selected preview chip */}
      {selectedOption && (
        <div className='flex items-center justify-between gap-2 rounded-md border border-primary/40 bg-primary/5 px-3 py-2 text-sm'>
          <div className='min-w-0 flex-1'>
            <p className='truncate font-medium'>
              {selectedOption.fullName?.trim() || selectedOption.email}
            </p>
            <p className='truncate text-xs text-muted-foreground'>
              {selectedOption.email}
            </p>
          </div>
          <div className='flex shrink-0 items-center gap-1.5'>
            {selectedOption.pillLabel && (
              <Badge
                variant={selectedOption.pillVariant ?? 'secondary'}
                className='text-[10px]'
              >
                {selectedOption.pillLabel}
              </Badge>
            )}
            <Button
              type='button'
              variant='ghost'
              size='icon'
              className='size-8'
              aria-label={t('common.reset')}
              disabled={disabled}
              onClick={() => onSelect(null)}
            >
              <X className='size-3.5' aria-hidden='true' />
            </Button>
          </div>
        </div>
      )}
    </div>
  )
}
