import type {
  MailAccountCreate,
  MailAccountPublic,
  MailAccountsPublic,
  MailAccountUpdate,
  MailLogPublic,
  MailLogsPublic,
  MailSendRequest,
  MailTemplateCreate,
  MailTemplatePublic,
  MailTemplatesPublic,
  MailTemplateUpdate,
} from '@/api/generated'
import { apiRequest } from '@/lib/api-client'

export type ListMailAccountsQuery = {
  page?: number
  page_size?: number
  keyword?: string
  is_active?: boolean
}

export function listMailAccounts(
  query: ListMailAccountsQuery = {}
): Promise<MailAccountsPublic> {
  return apiRequest<MailAccountsPublic>('/mail/accounts', {
    query: { ...query },
  })
}

export function listSimpleMailAccounts(): Promise<MailAccountPublic[]> {
  return apiRequest<MailAccountPublic[]>('/mail/accounts/simple')
}

export function createMailAccount(
  body: MailAccountCreate
): Promise<MailAccountPublic> {
  return apiRequest<MailAccountPublic>('/mail/accounts', {
    method: 'POST',
    body,
  })
}

export function updateMailAccount(
  accountId: string,
  body: MailAccountUpdate
): Promise<MailAccountPublic> {
  return apiRequest<MailAccountPublic>(
    `/mail/accounts/${encodeURIComponent(accountId)}`,
    { method: 'PATCH', body }
  )
}

export function testMailAccountImap(accountId: string): Promise<void> {
  return apiRequest<void>(
    `/mail/accounts/${encodeURIComponent(accountId)}/test-imap`,
    { method: 'POST' }
  )
}

export function getMailReceiveStatus(accountId: string) {
  return apiRequest<{ status: string; last_synced_at?: string | null }>(
    `/mail/accounts/${encodeURIComponent(accountId)}/receive-status`
  )
}

export function deleteMailAccount(accountId: string): Promise<void> {
  return apiRequest<void>(`/mail/accounts/${encodeURIComponent(accountId)}`, {
    method: 'DELETE',
  })
}

export type ListMailTemplatesQuery = {
  page?: number
  page_size?: number
  keyword?: string
  account_id?: string
  is_active?: boolean
}

export function listMailTemplates(
  query: ListMailTemplatesQuery = {}
): Promise<MailTemplatesPublic> {
  return apiRequest<MailTemplatesPublic>('/mail/templates', {
    query: { ...query },
  })
}

export function createMailTemplate(
  body: MailTemplateCreate
): Promise<MailTemplatePublic> {
  return apiRequest<MailTemplatePublic>('/mail/templates', {
    method: 'POST',
    body,
  })
}

export function updateMailTemplate(
  templateId: string,
  body: MailTemplateUpdate
): Promise<MailTemplatePublic> {
  return apiRequest<MailTemplatePublic>(
    `/mail/templates/${encodeURIComponent(templateId)}`,
    { method: 'PATCH', body }
  )
}

export function deleteMailTemplate(templateId: string): Promise<void> {
  return apiRequest<void>(`/mail/templates/${encodeURIComponent(templateId)}`, {
    method: 'DELETE',
  })
}

export function sendTestMail(
  templateId: string,
  body: MailSendRequest
): Promise<MailLogPublic> {
  return apiRequest<MailLogPublic>(
    `/mail/templates/${encodeURIComponent(templateId)}/send-test`,
    { method: 'POST', body }
  )
}

export type ListMailLogsQuery = {
  page?: number
  page_size?: number
  keyword?: string
  account_id?: string
  template_id?: string
  to_email?: string
  send_status?: string
}

export function listMailLogs(
  query: ListMailLogsQuery = {}
): Promise<MailLogsPublic> {
  return apiRequest<MailLogsPublic>('/mail/logs', { query: { ...query } })
}

export function resendMailLog(logId: string): Promise<MailLogPublic> {
  return apiRequest<MailLogPublic>(
    `/mail/logs/${encodeURIComponent(logId)}/resend`,
    {
      method: 'POST',
    }
  )
}
