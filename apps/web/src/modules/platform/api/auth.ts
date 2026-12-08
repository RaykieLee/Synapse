import type {
  LoginCaptchaChallenge,
  LoginConfig,
  Message,
  NewPassword,
  SmsCodeRequest,
  SmsCodeSent,
  SystemSettingPublic,
  TenantRegistrationRequest,
  Token,
} from '@/api/generated'
import { apiRequest } from '@/lib/api-client'

export interface SliderCaptchaData {
  originalImageBase64: string
  jigsawImageBase64: string
  token: string
  secretKey: string
  imageWidth: number
  imageHeight: number
  pieceWidth: number
  pieceY: number
}

export interface SliderCaptchaResponse {
  repCode: string
  repMsg: string
  repData: SliderCaptchaData | null
}

export interface LoginPayload {
  username: string
  password: string
  tenant_code?: string
  captcha_code?: string
  captcha_id?: string
  captcha_verification?: string
  mfa_code?: string
  mfa_challenge_token?: string
}

export interface OidcLoginConnection {
  id: string
  code: string
  name: string
  tenant_name: string
  login_url: string
}

export function getLoginConfig(): Promise<LoginConfig> {
  return apiRequest<LoginConfig>('/login/config', {
    skipAuth: true,
    skipAuthRedirect: true,
  })
}

export function getPublicSettings(): Promise<SystemSettingPublic[]> {
  return apiRequest<SystemSettingPublic[]>('/settings/public', {
    skipAuth: true,
    skipAuthRedirect: true,
  })
}

export function loginAccessToken(payload: LoginPayload): Promise<Token> {
  return apiRequest<Token>('/login/access-token', {
    method: 'POST',
    formBody: {
      username: payload.username,
      password: payload.password,
      tenant_code: payload.tenant_code,
      captcha_code: payload.captcha_code,
      captcha_id: payload.captcha_id,
      captcha_verification: payload.captcha_verification,
      mfa_code: payload.mfa_code,
      mfa_challenge_token: payload.mfa_challenge_token,
    },
    skipAuth: true,
    skipAuthRedirect: true,
  })
}

export function logoutSession(): Promise<void> {
  return apiRequest<void>('/login/logout', {
    method: 'POST',
    skipAuthRedirect: true,
  })
}

export function getMathCaptcha(
  username: string
): Promise<LoginCaptchaChallenge> {
  return apiRequest<LoginCaptchaChallenge>('/login/captcha', {
    query: { username },
    skipAuth: true,
    skipAuthRedirect: true,
  })
}

export function getSliderCaptcha(): Promise<SliderCaptchaResponse> {
  return apiRequest<SliderCaptchaResponse>('/system/captcha/get', {
    method: 'POST',
    body: { captchaType: 'blockPuzzle' },
    skipAuth: true,
    skipAuthRedirect: true,
  })
}

export function checkSliderCaptcha(payload: {
  token: string
  pointJson: string
}): Promise<SliderCaptchaResponse> {
  return apiRequest<SliderCaptchaResponse>('/system/captcha/check', {
    method: 'POST',
    body: {
      captchaType: 'blockPuzzle',
      token: payload.token,
      pointJson: payload.pointJson,
    },
    skipAuth: true,
    skipAuthRedirect: true,
  })
}

export function recoverPassword(email: string): Promise<Message> {
  return apiRequest<Message>(
    `/password-recovery/${encodeURIComponent(email.trim())}`,
    {
      method: 'POST',
      skipAuth: true,
      skipAuthRedirect: true,
    }
  )
}

export function resetPassword(body: NewPassword): Promise<Message> {
  return apiRequest<Message>('/reset-password', {
    method: 'POST',
    body,
    skipAuth: true,
    skipAuthRedirect: true,
  })
}

export function sendRegisterSmsCode(
  body: SmsCodeRequest
): Promise<SmsCodeSent> {
  return apiRequest<SmsCodeSent>('/login/sms-code', {
    method: 'POST',
    body,
    skipAuth: true,
    skipAuthRedirect: true,
  })
}

export function registerTenant(
  body: TenantRegistrationRequest
): Promise<Token> {
  return apiRequest<Token>('/login/register-tenant', {
    method: 'POST',
    body,
    skipAuth: true,
    skipAuthRedirect: true,
  })
}

export function exchangeEnterpriseOidcTicket(ticket: string): Promise<Token> {
  return apiRequest<Token>('/login/enterprise-oidc/exchange', {
    method: 'POST',
    body: { ticket },
    skipAuth: true,
    skipAuthRedirect: true,
    credentials: 'include',
  })
}

export function getOidcLoginConnections(): Promise<OidcLoginConnection[]> {
  return apiRequest<OidcLoginConnection[]>('/login/oidc/connections', {
    skipAuth: true,
    skipAuthRedirect: true,
  })
}

export function exchangeOidcTicket(ticket: string): Promise<Token> {
  return apiRequest<Token>('/login/oidc/exchange', {
    method: 'POST',
    body: { ticket },
    skipAuth: true,
    skipAuthRedirect: true,
    credentials: 'include',
  })
}
