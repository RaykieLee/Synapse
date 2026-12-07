import type {
  OAuth2AccessTokensPublic,
  OAuth2ClientCreate,
  OAuth2ClientPublic,
  OAuth2ClientsPublic,
  OAuth2ClientUpdate,
} from '@/api/generated'
import { apiRequest } from '@/lib/api-client'

export type ListOAuth2ClientsQuery = {
  page?: number
  page_size?: number
  keyword?: string
  is_active?: boolean
}

export function listOAuth2Clients(
  query: ListOAuth2ClientsQuery = {}
): Promise<OAuth2ClientsPublic> {
  return apiRequest<OAuth2ClientsPublic>('/oauth2/clients', {
    query: { ...query },
  })
}

export function createOAuth2Client(
  body: OAuth2ClientCreate
): Promise<OAuth2ClientPublic> {
  return apiRequest<OAuth2ClientPublic>('/oauth2/clients', {
    method: 'POST',
    body,
  })
}

export function updateOAuth2Client(
  clientId: string,
  body: OAuth2ClientUpdate
): Promise<OAuth2ClientPublic> {
  return apiRequest<OAuth2ClientPublic>(
    `/oauth2/clients/${encodeURIComponent(clientId)}`,
    { method: 'PATCH', body }
  )
}

export function deleteOAuth2Client(clientId: string): Promise<void> {
  return apiRequest<void>(`/oauth2/clients/${encodeURIComponent(clientId)}`, {
    method: 'DELETE',
  })
}

export type ListOAuth2TokensQuery = {
  page?: number
  page_size?: number
  keyword?: string
  client_id?: string
}

export function listOAuth2Tokens(
  query: ListOAuth2TokensQuery = {}
): Promise<OAuth2AccessTokensPublic> {
  return apiRequest<OAuth2AccessTokensPublic>('/oauth2/tokens', {
    query: { ...query },
  })
}

export function revokeOAuth2Token(tokenId: string): Promise<void> {
  return apiRequest<void>(`/oauth2/tokens/${encodeURIComponent(tokenId)}`, {
    method: 'DELETE',
  })
}
