import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import type { ConnectorView, ResourceWrite, VoiceData } from '../api/generated'
import { speak, useSpeechVoices } from './voice'

export const channelNames = {
  feishu: '飞书',
  dingtalk: '钉钉',
  discord: 'Discord',
}

export const selectField =
  'h-9 w-full rounded-md border border-input bg-background px-3 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50'

export const voiceSample = '你好。这是当前语音配置的试听。'

export function ResourceFields({
  draft,
  onDraft,
  catalog,
}: {
  draft: ResourceWrite
  onDraft: (data: ResourceWrite) => void
  catalog: ConnectorView[]
}) {
  const data = draft.data
  const [fileError, setFileError] = useState('')
  const [reading, setReading] = useState(false)
  const setData = (value: ResourceWrite['data']) =>
    onDraft({ ...draft, data: value })

  if (data.kind === 'knowledge') return null
  if (data.kind === 'document')
    return (
      <>
        <label className='grid gap-2 text-sm font-medium'>
          导入 TXT 或 Markdown
          <Input
            type='file'
            accept='.txt,.md,.markdown'
            disabled={reading}
            onChange={async (event) => {
              const file = event.target.files?.[0]
              if (!file) return
              setFileError('')
              if (
                file.size > 400000 ||
                !/\.(txt|md|markdown)$/i.test(file.name)
              ) {
                setFileError('请选择 400 KB 以内的 TXT 或 Markdown 文件。')
                return
              }
              setReading(true)
              try {
                const content = new TextDecoder('utf-8', {
                  fatal: true,
                }).decode(await file.arrayBuffer())
                if (
                  !content.trim() ||
                  content.length > 100000 ||
                  content.includes('\0')
                ) {
                  setFileError('文档应包含 1 至 100,000 个文本字符。')
                  return
                }
                onDraft({
                  ...draft,
                  title: draft.title || file.name.slice(0, 80),
                  data: { kind: 'document', content },
                })
              } catch {
                setFileError('无法读取文件，请检查 UTF-8 编码。')
              } finally {
                setReading(false)
              }
            }}
          />
        </label>
        {fileError && (
          <p className='text-sm text-destructive' role='alert'>
            {fileError}
          </p>
        )}
        <label className='grid gap-2 text-sm font-medium'>
          正文
          <Textarea
            rows={8}
            required
            maxLength={100000}
            value={data.content}
            onChange={(event) =>
              setData({ ...data, content: event.target.value })
            }
          />
        </label>
      </>
    )
  if (data.kind === 'skill')
    return (
      <label className='grid gap-2 text-sm font-medium'>
        技能指令
        <Textarea
          rows={8}
          required
          maxLength={8000}
          value={data.instructions}
          onChange={(event) =>
            setData({ ...data, instructions: event.target.value })
          }
        />
      </label>
    )
  if (data.kind === 'mcp')
    return (
      <label className='grid gap-2 text-sm font-medium'>
        MCP 服务
        <select
          className={selectField}
          required
          value={data.server}
          onChange={(event) => setData({ ...data, server: event.target.value })}
        >
          <option value=''>选择工作空间已配置的服务</option>
          {catalog.map((server) => (
            <option value={server.id} key={server.id}>
              {server.title}
            </option>
          ))}
        </select>
      </label>
    )
  if (data.kind === 'channel')
    return (
      <>
        <label className='grid gap-2 text-sm font-medium'>
          平台
          <select
            className={selectField}
            value={data.platform}
            onChange={(event) =>
              setData({
                ...data,
                platform: event.target.value as typeof data.platform,
              })
            }
          >
            {Object.entries(channelNames).map(([key, name]) => (
              <option key={key} value={key}>
                {name}
              </option>
            ))}
          </select>
        </label>
        <label className='grid gap-2 text-sm font-medium'>
          目标群组名称
          <Input
            required
            maxLength={200}
            value={data.destination}
            onChange={(event) =>
              setData({ ...data, destination: event.target.value })
            }
          />
        </label>
      </>
    )
  return <VoiceFields data={data} onChange={setData} />
}

function VoiceFields({
  data,
  onChange,
}: {
  data: VoiceData
  onChange: (data: VoiceData) => void
}) {
  const voices = useSpeechVoices()
  const localOnly = voices.filter((voice) => voice.localService)
  return (
    <>
      <label className='grid gap-2 text-sm font-medium'>
        浏览器音色
        <select
          className={selectField}
          value={data.voice}
          onChange={(event) => {
            const voice = localOnly.find(
              (item) => item.voiceURI === event.target.value
            )
            onChange({
              ...data,
              voice: event.target.value,
              language: voice?.lang ?? data.language,
            })
          }}
        >
          <option value='default'>系统默认</option>
          {data.voice !== 'default' &&
            !localOnly.some((voice) => voice.voiceURI === data.voice) && (
              <option value={data.voice}>此设备未安装的音色</option>
            )}
          {localOnly.map((voice) => (
            <option key={voice.voiceURI} value={voice.voiceURI}>
              {voice.name} · {voice.lang}
            </option>
          ))}
        </select>
      </label>
      <label className='grid gap-2 text-sm font-medium'>
        语速
        <Input
          type='number'
          min={0.5}
          max={2}
          step={0.1}
          required
          value={data.rate ?? 1}
          onChange={(event) =>
            onChange({ ...data, rate: Number(event.target.value) })
          }
        />
      </label>
      <Button
        type='button'
        variant='outline'
        className='justify-self-start'
        disabled={!window.speechSynthesis}
        onClick={() => speak(voiceSample, data)}
      >
        试听
      </Button>
    </>
  )
}

export function ResourceToggle({
  checked,
  onChange,
  label,
}: {
  checked: boolean
  onChange: (checked: boolean) => void
  label: string
}) {
  return (
    <label className='flex items-center gap-2 text-sm font-medium'>
      <Checkbox
        checked={checked}
        onCheckedChange={(value) => onChange(value === true)}
      />
      {label}
    </label>
  )
}
