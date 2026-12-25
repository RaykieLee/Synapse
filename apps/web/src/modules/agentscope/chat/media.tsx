import { useCallback, useEffect, useId, useRef, useState } from 'react'
import { AudioLines, ImagePlus, Volume2, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { fetchSessionImage, synthesizeSpeech, type ImageAttachment, type MessageAttachmentPublic } from '../api/media'
import { formatApiErrorMessage } from '../api/request-meta'

export const IMAGE_ACCEPT = 'image/png,image/jpeg,image/webp,image/gif'
const AUDIO_ACCEPT = '.wav,.mp3,.m4a,.webm,.ogg'
export const MAX_IMAGES = 4
export const MAX_IMAGE_BYTES = 2 * 1024 * 1024
export const MAX_AUDIO_BYTES = 10 * 1024 * 1024

export function imageDataUrl(image: ImageAttachment) {
  return 'data:' + image.media_type + ';base64,' + image.data
}

export function readImage(file: File): Promise<ImageAttachment> {
  return new Promise((resolve, reject) => {
    if (!IMAGE_ACCEPT.split(',').includes(file.type) || !file.size || file.size > MAX_IMAGE_BYTES) {
      reject(new Error('请选择不超过 2 MiB 的 PNG、JPEG、WebP 或 GIF 图片'))
      return
    }
    const reader = new FileReader()
    reader.onload = () => resolve({ name: file.name, media_type: file.type as ImageAttachment['media_type'], data: String(reader.result).split(',')[1] })
    reader.onerror = () => reject(new Error('无法读取图片'))
    reader.readAsDataURL(file)
  })
}

export function ComposerMedia({ attachments, onImages, remove, onAudio, busy, transcribing, settings, setSettings }: {
  attachments: ImageAttachment[]
  onImages: (files: File[]) => void
  remove: (index: number) => void
  onAudio: (file: File) => void
  busy: boolean
  transcribing: boolean
  settings: MediaSettings
  setSettings: (value: MediaSettings) => void
}) {
  const images = useRef<HTMLInputElement>(null)
  const audio = useRef<HTMLInputElement>(null)
  const hint = useId()
  return <div className='space-y-2'>
    {attachments.length > 0 && <ul className='flex flex-wrap gap-2'>
      {attachments.map((image, index) => <li key={index} className='flex max-w-full items-center gap-2 rounded-md border p-1'>
        <img src={imageDataUrl(image)} alt={image.name} className='size-9 rounded object-cover' />
        <span className='max-w-28 truncate text-xs'>{image.name}</span>
        <Button type='button' size='icon' variant='ghost' disabled={busy} aria-label={'移除图片 ' + image.name} onClick={() => remove(index)}>
          <X className='size-4' aria-hidden='true' />
        </Button>
      </li>)}
    </ul>}
    <div className='flex flex-wrap items-center gap-2'>
      <input hidden ref={images} type='file' multiple accept={IMAGE_ACCEPT} aria-label='选择图片文件' onChange={(event) => {
        const files = Array.from(event.target.files ?? [])
        event.target.value = ''
        if (files.length) onImages(files)
      }} />
      <input hidden ref={audio} type='file' accept={AUDIO_ACCEPT} aria-label='选择语音文件' onChange={(event) => {
        const file = event.target.files?.[0]
        event.target.value = ''
        if (file) onAudio(file)
      }} />
      <Button type='button' variant='outline' size='icon' aria-label='上传图片/附件' aria-describedby={hint} disabled={busy || attachments.length >= MAX_IMAGES} onClick={() => images.current?.click()}><ImagePlus aria-hidden='true' /></Button>
      <Button type='button' variant='outline' size='icon' aria-label='语音转文字 (ASR)' disabled={busy || transcribing} aria-busy={transcribing} onClick={() => audio.current?.click()}><AudioLines aria-hidden='true' /></Button>
      <span id={hint} className='text-xs text-muted-foreground'>PNG、JPEG、WebP、GIF · 最多 4 张，每张 2 MiB</span>
      <span className='text-xs' aria-live='polite'>{transcribing ? '正在转写语音…' : ''}</span>
    </div>
    <details className='text-xs text-muted-foreground'>
      <summary className='cursor-pointer'>音频模型与声音设置</summary>
      <div className='grid gap-2 py-2 sm:grid-cols-3'>
        {([['asrModel', '转写模型'], ['ttsModel', '朗读模型'], ['voice', '朗读声音']] as const).map(([key, label]) => (
          <Label key={key} className='grid gap-1'>{label}<Input value={settings[key]} maxLength={120} onChange={e => setSettings({ ...settings, [key]: e.target.value })} /></Label>
        ))}
      </div>
      <p>上传 WAV、MP3、M4A、WebM 或 OGG，最大 10 MiB。转写结果可以编辑，确认后发送。</p>
    </details>
  </div>
}

export type MediaSettings = { asrModel: string; ttsModel: string; voice: string }
export const DEFAULT_MEDIA_SETTINGS: MediaSettings = { asrModel: 'whisper-1', ttsModel: 'tts-1', voice: 'alloy' }

export function HistoryImage({ workspaceId, sessionId, messageId, attachment }: {
  workspaceId: string; sessionId: string; messageId: string; attachment: MessageAttachmentPublic
}) {
  const [state, setState] = useState<{ scope: string; src?: string; failed?: boolean }>()
  const scope = [workspaceId, sessionId, messageId, attachment.index].join('/')
  useEffect(() => {
    const cancel = new AbortController()
    let src: string | undefined
    void fetchSessionImage(workspaceId, sessionId, messageId, attachment.index, cancel.signal).then(blob => {
      if (cancel.signal.aborted) return
      src = URL.createObjectURL(blob)
      setState({ scope, src })
    }, () => {
      if (!cancel.signal.aborted) setState({ scope, failed: true })
    })
    return () => {
      cancel.abort()
      if (src) URL.revokeObjectURL(src)
    }
  }, [workspaceId, sessionId, messageId, attachment.index, scope])
  const current = state?.scope === scope ? state : undefined
  return current?.src ? <a href={current.src} target='_blank' rel='noopener noreferrer' aria-label={'打开图片 ' + attachment.name}>
    <img src={current.src} alt={attachment.name} className='h-24 w-24 rounded object-cover' />
  </a> : <span className='break-all text-xs' aria-live='polite'>{current?.failed ? '无法预览 ' : ''}{attachment.name}</span>
}

export function useSpeechPlayback(workspaceId: string, scope: string) {
  const active = useRef<{ cancel: AbortController; src?: string } | null>(null)
  const audio = useRef<HTMLAudioElement>(null)
  const [state, setState] = useState<{ id: string; loading?: boolean; src?: string; error?: string } | null>(null)
  const stop = useCallback(() => {
    audio.current?.pause()
    active.current?.cancel.abort()
    if (active.current?.src) URL.revokeObjectURL(active.current.src)
    active.current = null
    setState(null)
  }, [])
  useEffect(() => stop, [scope, stop])
  const play = async (id: string, text: string, settings: MediaSettings, credentialId: string) => {
    if (state?.id === id && !state.error) { stop(); return }
    stop()
    if (text.length > 4096) {
      setState({ id, error: '此回复超过 4096 字，暂时无法朗读。' })
      return
    }
    const run: NonNullable<typeof active.current> = { cancel: new AbortController() }
    active.current = run
    setState({ id, loading: true })
    try {
      const blob = await synthesizeSpeech(workspaceId, { text, model: settings.ttsModel.trim(), voice: settings.voice.trim(), credential_id: credentialId || null, format: 'wav' }, run.cancel.signal)
      if (active.current !== run) return
      run.src = URL.createObjectURL(blob)
      setState({ id, src: run.src })
    } catch (error) {
      if (active.current === run) setState({ id, error: formatApiErrorMessage(error, '朗读失败，请检查模型设置后重试。') })
    }
  }
  function render(id: string, text: string, settings: MediaSettings, credentialId: string) {
    const current = state?.id === id ? state : null
    const title = current?.loading ? '合成中…' : current?.src ? '停止朗读' : '朗读'
    return <div className='space-y-1'>
      <Button type='button' size='sm' variant='ghost' aria-label={title} aria-busy={current?.loading} onClick={() => void play(id, text, settings, credentialId)}><Volume2 className='size-4' aria-hidden='true' />{title}</Button>
      {current?.src && <audio ref={audio} src={current.src} controls autoPlay className='max-w-full' aria-label='回复朗读播放器' onEnded={stop}
        onError={() => { stop(); setState({ id, error: '音频播放失败，请重试。' }) }} />}
      <div className='text-xs text-destructive' aria-live='polite'>{current?.error}</div>
    </div>
  }
  return render
}
