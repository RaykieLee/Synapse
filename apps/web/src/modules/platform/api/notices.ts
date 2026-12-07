import type {
  Message,
  NoticeCreate,
  NoticePublic,
  NoticesPublic,
  NoticeUpdate,
  SiteMessagePublic,
  SiteMessagesPublic,
  SiteMessageSendRequest,
  SiteMessageTemplateCreate,
  SiteMessageTemplatePublic,
  SiteMessageTemplatesPublic,
  SiteMessageTemplateUpdate,
  UserMessagePublic,
  UserMessagesPublic,
} from '@/api/generated'
import { apiRequest } from '@/lib/api-client'

export type ListNoticesQuery = {
  page?: number
  page_size?: number
  keyword?: string
  status?: string
}

export function listNotices(
  query: ListNoticesQuery = {}
): Promise<NoticesPublic> {
  return apiRequest<NoticesPublic>('/notices', { query: { ...query } })
}

export function createNotice(body: NoticeCreate): Promise<NoticePublic> {
  return apiRequest<NoticePublic>('/notices', { method: 'POST', body })
}

export function updateNotice(
  noticeId: string,
  body: NoticeUpdate
): Promise<NoticePublic> {
  return apiRequest<NoticePublic>(`/notices/${encodeURIComponent(noticeId)}`, {
    method: 'PATCH',
    body,
  })
}

export function publishNotice(noticeId: string): Promise<NoticePublic> {
  return apiRequest<NoticePublic>(
    `/notices/${encodeURIComponent(noticeId)}/publish`,
    { method: 'POST' }
  )
}

export function withdrawNotice(noticeId: string): Promise<NoticePublic> {
  return apiRequest<NoticePublic>(
    `/notices/${encodeURIComponent(noticeId)}/withdraw`,
    { method: 'POST' }
  )
}

export function deleteNotice(noticeId: string): Promise<void> {
  return apiRequest<void>(`/notices/${encodeURIComponent(noticeId)}`, {
    method: 'DELETE',
  })
}

export function getCurrentNotices(): Promise<NoticePublic[]> {
  return apiRequest<NoticePublic[]>('/notices/current')
}

export type ListMyMessagesQuery = {
  page?: number
  page_size?: number
  is_read?: boolean
}

export function listMyMessages(
  query: ListMyMessagesQuery = {}
): Promise<UserMessagesPublic> {
  return apiRequest<UserMessagesPublic>('/messages/me', {
    query: { ...query },
  })
}

export function getUnreadMessageCount(): Promise<{ count: number }> {
  return apiRequest<{ count: number }>('/messages/me/unread-count')
}

export function markAllMessagesRead(): Promise<Message> {
  return apiRequest<Message>('/messages/me/read-all', { method: 'POST' })
}

export function markMessageRead(messageId: string): Promise<UserMessagePublic> {
  return apiRequest<UserMessagePublic>(
    `/messages/${encodeURIComponent(messageId)}/read`,
    { method: 'POST' }
  )
}

export type ListSiteMessageTemplatesQuery = {
  page?: number
  page_size?: number
  keyword?: string
  type?: string
  is_active?: boolean
}

export function listSiteMessageTemplates(
  query: ListSiteMessageTemplatesQuery = {}
): Promise<SiteMessageTemplatesPublic> {
  return apiRequest<SiteMessageTemplatesPublic>('/site-messages/templates', {
    query: { ...query },
  })
}

export function createSiteMessageTemplate(
  body: SiteMessageTemplateCreate
): Promise<SiteMessageTemplatePublic> {
  return apiRequest<SiteMessageTemplatePublic>('/site-messages/templates', {
    method: 'POST',
    body,
  })
}

export function updateSiteMessageTemplate(
  templateId: string,
  body: SiteMessageTemplateUpdate
): Promise<SiteMessageTemplatePublic> {
  return apiRequest<SiteMessageTemplatePublic>(
    `/site-messages/templates/${encodeURIComponent(templateId)}`,
    { method: 'PATCH', body }
  )
}

export function deleteSiteMessageTemplate(templateId: string): Promise<void> {
  return apiRequest<void>(
    `/site-messages/templates/${encodeURIComponent(templateId)}`,
    { method: 'DELETE' }
  )
}

export function sendTestSiteMessage(
  templateId: string,
  body: SiteMessageSendRequest
): Promise<SiteMessagePublic | null> {
  return apiRequest<SiteMessagePublic | null>(
    `/site-messages/templates/${encodeURIComponent(templateId)}/send-test`,
    { method: 'POST', body }
  )
}

export type ListSiteMessagesQuery = {
  page?: number
  page_size?: number
  keyword?: string
  user_id?: string
  template_code?: string
  type?: string
  is_read?: boolean
}

export function listSiteMessages(
  query: ListSiteMessagesQuery = {}
): Promise<SiteMessagesPublic> {
  return apiRequest<SiteMessagesPublic>('/site-messages/messages', {
    query: { ...query },
  })
}

export function deleteSiteMessage(messageId: string): Promise<void> {
  return apiRequest<void>(
    `/site-messages/messages/${encodeURIComponent(messageId)}`,
    { method: 'DELETE' }
  )
}
