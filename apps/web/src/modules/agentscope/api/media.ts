import { apiRequest } from '@/lib/api-client'
import type { ImageAttachment, MessageAttachmentPublic, SpeechRequest, TranscriptionPublic } from './generated'

export type { ImageAttachment, MessageAttachmentPublic }

export function transcribeAudio(workspaceId: string, file: File, model: string, credentialId: string, signal: AbortSignal) {
  const body = new FormData()
  body.set('file', file)
  body.set('model', model)
  if (credentialId) body.set('credential_id', credentialId)
  return apiRequest<TranscriptionPublic>('/ai/audio/transcriptions', { method: 'POST', workspaceId, body, signal })
}

export function synthesizeSpeech(workspaceId: string, body: SpeechRequest, signal: AbortSignal) {
  return apiRequest<Blob>('/ai/audio/speech', { method: 'POST', workspaceId, body, signal, responseType: 'blob' })
}

export function fetchSessionImage(workspaceId: string, sessionId: string, messageId: string, index: number, signal: AbortSignal) {
  return apiRequest<Blob>(
    '/ai/sessions/' + sessionId + '/messages/' + encodeURIComponent(messageId) + '/attachments/' + index,
    { workspaceId, signal, responseType: 'blob' },
  )
}
