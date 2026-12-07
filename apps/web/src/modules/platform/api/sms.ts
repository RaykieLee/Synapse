import type {
  SmsChannelCreate,
  SmsChannelPublic,
  SmsChannelsPublic,
  SmsChannelUpdate,
  SmsLogPublic,
  SmsLogsPublic,
  SmsSendRequest,
  SmsTemplateCreate,
  SmsTemplatePublic,
  SmsTemplatesPublic,
  SmsTemplateUpdate,
} from '@/api/generated'
import { apiRequest } from '@/lib/api-client'

export type ListSmsChannelsQuery = {
  page?: number
  page_size?: number
  keyword?: string
  is_active?: boolean
}

export function listSmsChannels(
  query: ListSmsChannelsQuery = {}
): Promise<SmsChannelsPublic> {
  return apiRequest<SmsChannelsPublic>('/sms/channels', {
    query: { ...query },
  })
}

export function listSimpleSmsChannels(): Promise<SmsChannelPublic[]> {
  return apiRequest<SmsChannelPublic[]>('/sms/channels/simple')
}

export function createSmsChannel(
  body: SmsChannelCreate
): Promise<SmsChannelPublic> {
  return apiRequest<SmsChannelPublic>('/sms/channels', {
    method: 'POST',
    body,
  })
}

export function updateSmsChannel(
  channelId: string,
  body: SmsChannelUpdate
): Promise<SmsChannelPublic> {
  return apiRequest<SmsChannelPublic>(
    `/sms/channels/${encodeURIComponent(channelId)}`,
    { method: 'PATCH', body }
  )
}

export function deleteSmsChannel(channelId: string): Promise<void> {
  return apiRequest<void>(`/sms/channels/${encodeURIComponent(channelId)}`, {
    method: 'DELETE',
  })
}

export type ListSmsTemplatesQuery = {
  page?: number
  page_size?: number
  keyword?: string
  type?: string
  is_active?: boolean
}

export function listSmsTemplates(
  query: ListSmsTemplatesQuery = {}
): Promise<SmsTemplatesPublic> {
  return apiRequest<SmsTemplatesPublic>('/sms/templates', {
    query: { ...query },
  })
}

export function createSmsTemplate(
  body: SmsTemplateCreate
): Promise<SmsTemplatePublic> {
  return apiRequest<SmsTemplatePublic>('/sms/templates', {
    method: 'POST',
    body,
  })
}

export function updateSmsTemplate(
  templateId: string,
  body: SmsTemplateUpdate
): Promise<SmsTemplatePublic> {
  return apiRequest<SmsTemplatePublic>(
    `/sms/templates/${encodeURIComponent(templateId)}`,
    { method: 'PATCH', body }
  )
}

export function deleteSmsTemplate(templateId: string): Promise<void> {
  return apiRequest<void>(`/sms/templates/${encodeURIComponent(templateId)}`, {
    method: 'DELETE',
  })
}

export function sendTestSms(
  templateId: string,
  body: SmsSendRequest
): Promise<SmsLogPublic> {
  return apiRequest<SmsLogPublic>(
    `/sms/templates/${encodeURIComponent(templateId)}/send-test`,
    { method: 'POST', body }
  )
}

export type ListSmsLogsQuery = {
  page?: number
  page_size?: number
  channel_id?: string
  keyword?: string
  mobile?: string
  receive_status?: string
  send_status?: string
  template_code?: string
  template_id?: string
}

export function listSmsLogs(
  query: ListSmsLogsQuery = {}
): Promise<SmsLogsPublic> {
  return apiRequest<SmsLogsPublic>('/sms/logs', { query: { ...query } })
}
