import { create } from 'zustand'
import type { UserPublic } from '@/api/generated'

const ACCESS_TOKEN_KEY = 'synapse:access-token'
const TENANT_ID_KEY = 'synapse:tenant-id'
const REMEMBERED_EMAIL_KEY = 'synapse:remembered-email'

function safeStorageGet(key: string): string | null {
  if (typeof window === 'undefined') return null
  try {
    return window.localStorage.getItem(key)
  } catch {
    return null
  }
}

function safeStorageSet(key: string, value: string | null): void {
  if (typeof window === 'undefined') return
  try {
    if (value === null) {
      window.localStorage.removeItem(key)
    } else {
      window.localStorage.setItem(key, value)
    }
  } catch {
    // Ignore storage quota / privacy mode failures
  }
}

export function getRememberedEmail(): string {
  return safeStorageGet(REMEMBERED_EMAIL_KEY) ?? ''
}

export function setRememberedEmail(email: string | null): void {
  const normalized = email?.trim() ?? ''
  safeStorageSet(REMEMBERED_EMAIL_KEY, normalized || null)
}

export interface AuthState {
  accessToken: string | null
  tenantId: string | null
  user: UserPublic | null
  setSession: (payload: { accessToken: string; tenantId?: string | null }) => void
  setUser: (user: UserPublic | null) => void
  clearSession: () => void
}

export const useAuthStore = create<AuthState>((set) => ({
  accessToken: safeStorageGet(ACCESS_TOKEN_KEY),
  tenantId: safeStorageGet(TENANT_ID_KEY),
  user: null,

  setSession: ({ accessToken, tenantId }) => {
    safeStorageSet(ACCESS_TOKEN_KEY, accessToken)
    if (tenantId !== undefined) {
      safeStorageSet(TENANT_ID_KEY, tenantId)
    }
    set((state) => ({
      accessToken,
      tenantId: tenantId !== undefined ? tenantId : state.tenantId,
    }))
  },

  setUser: (user) => set({ user }),

  clearSession: () => {
    safeStorageSet(ACCESS_TOKEN_KEY, null)
    safeStorageSet(TENANT_ID_KEY, null)
    set({ accessToken: null, tenantId: null, user: null })
  },
}))
