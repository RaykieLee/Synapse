import type {
  Message,
  UpdatePassword,
  UserMfaDisable,
  UserMfaEnable,
  UserMfaEnableResult,
  UserMfaSetup,
  UserMfaStatus,
  UserPublic,
  UserUpdateMe,
} from '@/api/generated'
import { apiRequest } from '@/lib/api-client'

export function getMe(): Promise<UserPublic> {
  return apiRequest<UserPublic>('/users/me')
}

export function updateMe(body: UserUpdateMe): Promise<UserPublic> {
  return apiRequest<UserPublic>('/users/me', {
    method: 'PATCH',
    body,
  })
}

export function updateMyPassword(body: UpdatePassword): Promise<Message> {
  return apiRequest<Message>('/users/me/password', {
    method: 'PATCH',
    body,
  })
}

export function getMyMfaStatus(): Promise<UserMfaStatus> {
  return apiRequest<UserMfaStatus>('/users/me/mfa')
}

export function setupMyMfa(): Promise<UserMfaSetup> {
  return apiRequest<UserMfaSetup>('/users/me/mfa/setup', {
    method: 'POST',
  })
}

export function enableMyMfa(body: UserMfaEnable): Promise<UserMfaEnableResult> {
  return apiRequest<UserMfaEnableResult>('/users/me/mfa/enable', {
    method: 'POST',
    body,
  })
}

export function disableMyMfa(body: UserMfaDisable): Promise<Message> {
  return apiRequest<Message>('/users/me/mfa/disable', {
    method: 'POST',
    body,
  })
}
