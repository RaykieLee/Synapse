/**
 * Adapted from AgentScope Web UI Demo (`web_ui/frontend/src/components/chat/TextInput.tsx`),
 * originally built on `@agentscope-ai/agentscope` (Apache License 2.0, Copyright 2026 Alibaba).
 * Modified for Synapse: preserves image attachment validation/previews, ASR audio upload,
 * compact audio settings popover, streaming interrupt button, and queue-send state.
 */
import { useId, useRef, useState, type KeyboardEvent } from 'react'
import {
  AudioLines,
  Loader2,
  Paperclip,
  Send,
  SlidersHorizontal,
  Square,
  X,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Kbd } from '@/components/ui/kbd'
import { Label } from '@/components/ui/label'
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from '@/components/ui/popover'
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '@/components/ui/tooltip'
import type { ImageAttachment } from '../api/media'
import { isMacPlatform } from './format-utils'
import {
  IMAGE_ACCEPT,
  MAX_IMAGES,
  imageDataUrl,
  type MediaSettings,
} from './media'

const AUDIO_ACCEPT = '.wav,.mp3,.m4a,.webm,.ogg'

export interface ChatComposerProps {
  value: string
  onChange: (value: string) => void
  onSend: () => void
  onInterrupt: () => void
  canSend: boolean
  isStreaming: boolean
  isInterrupting: boolean
  attachments: ImageAttachment[]
  onAddImages: (files: File[]) => void
  onRemoveImage: (index: number) => void
  onAddAudio: (file: File) => void
  readingImages: boolean
  transcribing: boolean
  mediaBusy: boolean
  mediaError: string
  mediaSettings: MediaSettings
  onMediaSettingsChange: (value: MediaSettings) => void
  placeholder?: string
}

export function ChatComposer({
  value,
  onChange,
  onSend,
  onInterrupt,
  canSend,
  isStreaming,
  isInterrupting,
  attachments,
  onAddImages,
  onRemoveImage,
  onAddAudio,
  readingImages,
  transcribing,
  mediaBusy,
  mediaError,
  mediaSettings,
  onMediaSettingsChange,
  placeholder = '输入消息…',
}: ChatComposerProps) {
  const inputId = useId()
  const imageInputRef = useRef<HTMLInputElement>(null)
  const audioInputRef = useRef<HTMLInputElement>(null)
  const [isFocused, setIsFocused] = useState(false)

  const handleKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.nativeEvent.isComposing) return
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault()
      if (canSend) onSend()
    }
  }

  return (
    <div className='space-y-1.5'>
      <div className='flex flex-col gap-2 rounded-2xl border bg-background p-2.5 shadow-xs transition-shadow focus-within:ring-1 focus-within:ring-ring/40'>
        {/* Attachment chips (adapted from AgentScope Demo TextInput.tsx) */}
        {(attachments.length > 0 || readingImages) && (
          <ul className='flex flex-wrap gap-2 px-1 pt-0.5'>
            {attachments.map((image, index) => (
              <li
                key={`${image.name}-${index}`}
                className='flex max-w-full items-center gap-1.5 rounded-lg bg-muted px-2 py-1 text-xs'
              >
                <img
                  src={imageDataUrl(image)}
                  alt={image.name}
                  className='size-6 shrink-0 rounded object-cover'
                />
                <span className='max-w-[160px] truncate'>{image.name}</span>
                <button
                  type='button'
                  disabled={mediaBusy}
                  aria-label={`移除图片 ${image.name}`}
                  onClick={() => onRemoveImage(index)}
                  className='rounded p-0.5 text-muted-foreground transition-colors hover:text-foreground disabled:opacity-50'
                >
                  <X className='size-3' aria-hidden='true' />
                </button>
              </li>
            ))}
            {readingImages && (
              <li className='flex items-center gap-1.5 rounded-lg bg-muted px-2 py-1 text-xs text-muted-foreground'>
                <Loader2 className='size-3 animate-spin' aria-hidden='true' />
                <span>处理图片中…</span>
              </li>
            )}
          </ul>
        )}

        {/* Textarea */}
        <Label htmlFor={inputId} className='sr-only'>
          发送对话消息
        </Label>
        <textarea
          id={inputId}
          value={value}
          maxLength={32000}
          rows={2}
          onChange={(e) => onChange(e.target.value)}
          onKeyDown={handleKeyDown}
          onFocus={() => setIsFocused(true)}
          onBlur={() => setIsFocused(false)}
          placeholder={placeholder}
          className='w-full resize-none border-0 bg-transparent px-2 py-1 text-sm leading-relaxed outline-none placeholder:text-muted-foreground focus:outline-none disabled:cursor-not-allowed disabled:opacity-50'
          style={{
            maxHeight: 'calc(1.5em * 6)',
            overflowY: 'auto',
          }}
        />

        {/* Action bar (adapted from AgentScope Demo TextInput.tsx) */}
        <div className='flex items-center justify-between gap-2 px-1'>
          <div className='flex min-w-0 items-center gap-2'>
            <span
              className={`hidden items-center gap-1 text-xs text-muted-foreground sm:inline-flex ${
                !isFocused ? 'opacity-0' : 'opacity-100'
              } transition-opacity`}
            >
              <Kbd>{isMacPlatform() ? '⇧' : 'Shift'}</Kbd>
              <span>+</span>
              <Kbd>Enter</Kbd>
              <span>换行</span>
            </span>
            {transcribing && (
              <span
                className='inline-flex items-center gap-1 text-xs text-muted-foreground'
                aria-live='polite'
              >
                <Loader2 className='size-3 animate-spin' aria-hidden='true' />
                <span>转写中…</span>
              </span>
            )}
          </div>

          <div className='flex shrink-0 items-center gap-1.5'>
            <input
              hidden
              ref={imageInputRef}
              type='file'
              multiple
              accept={IMAGE_ACCEPT}
              aria-label='选择图片文件'
              onChange={(event) => {
                const files = Array.from(event.target.files ?? [])
                event.target.value = ''
                if (files.length) onAddImages(files)
              }}
            />
            <input
              hidden
              ref={audioInputRef}
              type='file'
              accept={AUDIO_ACCEPT}
              aria-label='选择语音文件'
              onChange={(event) => {
                const file = event.target.files?.[0]
                event.target.value = ''
                if (file) onAddAudio(file)
              }}
            />

            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  type='button'
                  variant='ghost'
                  size='icon'
                  aria-label='上传图片/附件'
                  disabled={mediaBusy || attachments.length >= MAX_IMAGES}
                  onClick={() => imageInputRef.current?.click()}
                  className='size-9 shrink-0 rounded-full'
                >
                  <Paperclip className='size-4' aria-hidden='true' />
                </Button>
              </TooltipTrigger>
              <TooltipContent>
                添加图片（PNG / JPEG / WebP / GIF，最多 {MAX_IMAGES} 张，单张 ≤ 2 MiB）
              </TooltipContent>
            </Tooltip>

            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  type='button'
                  variant='ghost'
                  size='icon'
                  aria-label='语音转文字 (ASR)'
                  aria-busy={transcribing}
                  disabled={mediaBusy || transcribing}
                  onClick={() => audioInputRef.current?.click()}
                  className='size-9 shrink-0 rounded-full'
                >
                  <AudioLines className='size-4' aria-hidden='true' />
                </Button>
              </TooltipTrigger>
              <TooltipContent>
                语音转文字（WAV / MP3 / M4A / WebM / OGG，≤ 10 MiB）
              </TooltipContent>
            </Tooltip>

            <Popover>
              <Tooltip>
                <TooltipTrigger asChild>
                  <PopoverTrigger asChild>
                    <Button
                      type='button'
                      variant='ghost'
                      size='icon'
                      aria-label='音频模型设置'
                      className='size-9 shrink-0 rounded-full'
                    >
                      <SlidersHorizontal className='size-4' aria-hidden='true' />
                    </Button>
                  </PopoverTrigger>
                </TooltipTrigger>
                <TooltipContent>音频模型与声音设置</TooltipContent>
              </Tooltip>
              <PopoverContent align='end' className='w-72 space-y-3 p-3.5'>
                <p className='text-xs font-semibold'>音频模型与声音设置</p>
                <div className='space-y-2.5'>
                  {(
                    [
                      ['asrModel', '转写模型 (ASR)'],
                      ['ttsModel', '朗读模型 (TTS)'],
                      ['voice', '朗读声音'],
                    ] as const
                  ).map(([key, label]) => (
                    <Label key={key} className='grid gap-1 text-xs'>
                      <span className='text-muted-foreground'>{label}</span>
                      <Input
                        value={mediaSettings[key]}
                        maxLength={120}
                        className='h-8 text-xs'
                        onChange={(e) =>
                          onMediaSettingsChange({
                            ...mediaSettings,
                            [key]: e.target.value,
                          })
                        }
                      />
                    </Label>
                  ))}
                </div>
              </PopoverContent>
            </Popover>

            {isStreaming && (
              <Tooltip>
                <TooltipTrigger asChild>
                  <Button
                    type='button'
                    variant='destructive'
                    size='sm'
                    disabled={isInterrupting}
                    onClick={onInterrupt}
                    className='h-9 shrink-0 gap-1.5 rounded-full px-3'
                  >
                    <Square className='size-3.5' aria-hidden='true' />
                    <span className='text-xs'>
                      {isInterrupting ? '停止中…' : '停止'}
                    </span>
                  </Button>
                </TooltipTrigger>
                <TooltipContent>停止生成</TooltipContent>
              </Tooltip>
            )}

            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  type='button'
                  size='icon'
                  disabled={!canSend}
                  aria-label={isStreaming ? '加入队列' : '发送'}
                  onClick={onSend}
                  className='size-9 shrink-0 rounded-full'
                >
                  <Send className='size-4' aria-hidden='true' />
                </Button>
              </TooltipTrigger>
              <TooltipContent>{isStreaming ? '加入队列' : '发送'}</TooltipContent>
            </Tooltip>
          </div>
        </div>
      </div>

      {mediaError && (
        <p className='px-1 text-xs text-destructive' aria-live='polite'>
          {mediaError}
        </p>
      )}
    </div>
  )
}
