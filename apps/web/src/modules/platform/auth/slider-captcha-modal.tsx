import { useCallback, useEffect, useRef, useState } from 'react'
import { Loader2, RefreshCw, ShieldCheck } from 'lucide-react'
import { useI18n } from '@/lib/i18n'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import {
  checkSliderCaptcha,
  getSliderCaptcha,
  type SliderCaptchaData,
} from '@/modules/platform/api/auth'
import {
  buildSliderCheckPayload,
  buildSliderVerificationToken,
} from './slider-crypto'

type SliderState =
  | 'loading'
  | 'ready'
  | 'verifying'
  | 'failed'
  | 'expired'
  | 'unavailable'

const CAPTCHA_TTL_MS = 180_000
const KNOB_WIDTH = 44

export interface SliderCaptchaModalProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  onVerified: (captchaVerification: string) => void
}

export function SliderCaptchaModal({
  open,
  onOpenChange,
  onVerified,
}: SliderCaptchaModalProps) {
  const { t } = useI18n()
  const [status, setStatus] = useState<SliderState>('loading')
  const [challenge, setChallenge] = useState<SliderCaptchaData | null>(null)
  const [dragOffsetPx, setDragOffsetPx] = useState(0)
  const [isDragging, setIsDragging] = useState(false)
  const [renderedWidth, setRenderedWidth] = useState(340)

  const imageContainerRef = useRef<HTMLDivElement | null>(null)
  const pointerStartXRef = useRef(0)
  const dragStartOffsetRef = useRef(0)
  const ttlTimerRef = useRef<number | null>(null)
  const retryTimerRef = useRef<number | null>(null)

  const clearTimers = useCallback(() => {
    if (ttlTimerRef.current !== null) {
      window.clearTimeout(ttlTimerRef.current)
      ttlTimerRef.current = null
    }
    if (retryTimerRef.current !== null) {
      window.clearTimeout(retryTimerRef.current)
      retryTimerRef.current = null
    }
  }, [])

  const loadChallenge = useCallback(async () => {
    clearTimers()
    setStatus('loading')
    setDragOffsetPx(0)
    setIsDragging(false)
    try {
      const response = await getSliderCaptcha()
      if (response.repCode !== '0000' || !response.repData) {
        setChallenge(null)
        setStatus('unavailable')
        return
      }
      setChallenge(response.repData)
      setStatus('ready')
      ttlTimerRef.current = window.setTimeout(() => {
        setStatus('expired')
      }, CAPTCHA_TTL_MS)
    } catch {
      setChallenge(null)
      setStatus('unavailable')
    }
  }, [clearTimers])

  useEffect(() => {
    if (!open) {
      clearTimers()
      return
    }
    let active = true
    const timer = window.setTimeout(() => {
      if (active) {
        void loadChallenge()
      }
    }, 0)
    return () => {
      active = false
      window.clearTimeout(timer)
      clearTimers()
    }
  }, [open, loadChallenge, clearTimers])

  useEffect(() => {
    if (!open || !imageContainerRef.current) return
    const element = imageContainerRef.current
    const updateWidth = () => {
      const width = element.getBoundingClientRect().width
      if (width > 0) setRenderedWidth(width)
    }
    updateWidth()
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(updateWidth)
    observer.observe(element)
    return () => observer.disconnect()
  }, [open, challenge])

  const imageWidth = challenge?.imageWidth || 400
  const imageHeight = challenge?.imageHeight || 200
  const pieceWidth = challenge?.pieceWidth || 52
  const pieceY = challenge?.pieceY ?? 72
  const scale = renderedWidth / imageWidth
  const scaledPieceWidth = pieceWidth * scale
  const maxDragOffset = Math.max(0, renderedWidth - scaledPieceWidth)
  const knobMaxOffset = Math.max(0, renderedWidth - KNOB_WIDTH)
  const knobOffset =
    maxDragOffset > 0 ? (dragOffsetPx / maxDragOffset) * knobMaxOffset : 0

  const submitOffset = useCallback(
    async (offsetPx: number) => {
      if (!challenge || status !== 'ready') return
      const width =
        imageContainerRef.current?.getBoundingClientRect().width || renderedWidth
      setStatus('verifying')
      try {
        const { pointText, pointJson } = buildSliderCheckPayload({
          dragOffsetPx: offsetPx,
          renderedImageWidth: width,
          secretKey: challenge.secretKey,
        })
        const result = await checkSliderCaptcha({
          token: challenge.token,
          pointJson,
        })
        if (result.repCode === '0000') {
          const verification = buildSliderVerificationToken({
            token: challenge.token,
            pointText,
            secretKey: challenge.secretKey,
          })
          clearTimers()
          onVerified(verification)
          return
        }
        setStatus('failed')
        retryTimerRef.current = window.setTimeout(() => {
          void loadChallenge()
        }, 600)
      } catch {
        setStatus('unavailable')
      }
    },
    [challenge, status, renderedWidth, clearTimers, onVerified, loadChallenge],
  )

  const handlePointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    if (status !== 'ready') return
    event.currentTarget.setPointerCapture(event.pointerId)
    pointerStartXRef.current = event.clientX
    dragStartOffsetRef.current = dragOffsetPx
    setIsDragging(true)
  }

  const handlePointerMove = (event: React.PointerEvent<HTMLDivElement>) => {
    if (!isDragging || status !== 'ready') return
    const delta = event.clientX - pointerStartXRef.current
    const ratio = knobMaxOffset > 0 ? maxDragOffset / knobMaxOffset : 1
    const nextOffset = Math.max(
      0,
      Math.min(dragStartOffsetRef.current + delta * ratio, maxDragOffset),
    )
    setDragOffsetPx(nextOffset)
  }

  const handlePointerUp = (event: React.PointerEvent<HTMLDivElement>) => {
    if (!isDragging) return
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId)
    }
    setIsDragging(false)
    if (status === 'ready') {
      void submitOffset(dragOffsetPx)
    }
  }

  const handleKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (status !== 'ready') return
    const step = event.shiftKey ? 15 : 3
    if (event.key === 'ArrowRight') {
      event.preventDefault()
      setDragOffsetPx((prev) => Math.min(maxDragOffset, prev + step))
    } else if (event.key === 'ArrowLeft') {
      event.preventDefault()
      setDragOffsetPx((prev) => Math.max(0, prev - step))
    } else if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault()
      void submitOffset(dragOffsetPx)
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className='max-w-[calc(100vw-1rem)] sm:max-w-[408px]'>
        <DialogHeader>
          <DialogTitle className='flex items-center gap-2'>
            <ShieldCheck className='size-5 text-primary' aria-hidden='true' />
            {t('auth.slider.title')}
          </DialogTitle>
          <DialogDescription>{t('auth.slider.description')}</DialogDescription>
        </DialogHeader>

        <div className='mx-auto flex w-full max-w-[360px] flex-col gap-3'>
          <div
            ref={imageContainerRef}
            className='relative w-full overflow-hidden rounded-lg border bg-muted select-none'
            style={{
              aspectRatio: `${imageWidth} / ${imageHeight}`,
              maxWidth: 'min(calc(100vw - 2rem), 360px)',
            }}
          >
            {status === 'loading' && (
              <div className='flex h-full items-center justify-center gap-2 text-sm text-muted-foreground'>
                <Loader2 className='size-4 animate-spin' aria-hidden='true' />
                <span>{t('auth.slider.loading')}</span>
              </div>
            )}

            {challenge && status !== 'loading' && (
              <>
                <img
                  src={`data:image/png;base64,${challenge.originalImageBase64}`}
                  alt=''
                  draggable={false}
                  className='pointer-events-none h-full w-full object-cover'
                />
                <img
                  src={`data:image/png;base64,${challenge.jigsawImageBase64}`}
                  alt=''
                  draggable={false}
                  className='pointer-events-none absolute drop-shadow-md'
                  style={{
                    left: `${dragOffsetPx}px`,
                    top: `${(pieceY / imageHeight) * 100}%`,
                    width: `${(pieceWidth / imageWidth) * 100}%`,
                    height: `${(pieceWidth / imageHeight) * 100}%`,
                  }}
                />
              </>
            )}

            {(status === 'expired' || status === 'unavailable') && (
              <div className='absolute inset-0 flex flex-col items-center justify-center gap-2 bg-background/90 p-4 text-center'>
                <p className='text-sm text-destructive' role='alert'>
                  {status === 'expired'
                    ? t('auth.slider.expired')
                    : t('auth.slider.unavailable')}
                </p>
                <Button
                  type='button'
                  size='sm'
                  variant='outline'
                  onClick={() => void loadChallenge()}
                >
                  <RefreshCw className='me-1.5 size-4' aria-hidden='true' />
                  {status === 'expired'
                    ? t('common.refresh')
                    : t('common.retry')}
                </Button>
              </div>
            )}
          </div>

          <div
            className={`relative h-11 w-full rounded-lg border bg-muted/60 select-none ${
              status === 'failed' ? 'border-destructive animate-pulse' : ''
            }`}
            style={{ touchAction: 'none' }}
          >
            <div
              className='pointer-events-none absolute inset-y-0 start-0 rounded-s-lg bg-primary/15'
              style={{ width: `${knobOffset + KNOB_WIDTH / 2}px` }}
            />
            <div className='pointer-events-none flex h-full items-center justify-center px-12 text-xs text-muted-foreground'>
              {status === 'verifying'
                ? t('auth.slider.verifying')
                : status === 'failed'
                  ? t('auth.slider.failed')
                  : t('auth.slider.ready')}
            </div>

            <div
              role='slider'
              tabIndex={status === 'ready' ? 0 : -1}
              aria-label={t('auth.slider.ariaLabel')}
              aria-valuemin={0}
              aria-valuemax={Math.round(maxDragOffset)}
              aria-valuenow={Math.round(dragOffsetPx)}
              aria-disabled={status !== 'ready'}
              onPointerDown={handlePointerDown}
              onPointerMove={handlePointerMove}
              onPointerUp={handlePointerUp}
              onPointerCancel={handlePointerUp}
              onKeyDown={handleKeyDown}
              className='absolute top-0 flex h-11 w-11 cursor-grab items-center justify-center rounded-lg border bg-background shadow-sm transition-colors hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none active:cursor-grabbing'
              style={{ left: `${knobOffset}px`, touchAction: 'none' }}
            >
              {status === 'verifying' ? (
                <Loader2 className='size-4 animate-spin' aria-hidden='true' />
              ) : (
                <span aria-hidden='true' className='text-sm font-semibold'>
                  ⇄
                </span>
              )}
            </div>
          </div>

          <div className='flex items-center justify-between gap-2 text-xs text-muted-foreground'>
            <span>{t('auth.slider.keyboardHint')}</span>
            <Button
              type='button'
              variant='ghost'
              size='icon'
              className='h-9 w-9 shrink-0'
              aria-label={t('common.refresh')}
              disabled={status === 'loading' || status === 'verifying'}
              onClick={() => void loadChallenge()}
            >
              <RefreshCw className='size-4' aria-hidden='true' />
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  )
}
