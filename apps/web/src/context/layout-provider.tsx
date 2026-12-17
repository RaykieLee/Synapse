import { createContext, useContext, useState } from 'react'
import { getCookie } from '@/lib/cookies'
import {
  stagePreferenceCookie,
  type PreferenceCookieStage,
} from '@/lib/preference-cookie'

export type Collapsible = 'offcanvas' | 'icon' | 'none'
export type LayoutVariant = 'inset' | 'sidebar' | 'floating'

// Cookie constants following the pattern from sidebar.tsx
const LAYOUT_COLLAPSIBLE_COOKIE_NAME = 'layout_collapsible'
const LAYOUT_VARIANT_COOKIE_NAME = 'layout_variant'
const LAYOUT_COOKIE_MAX_AGE = 60 * 60 * 24 * 7 // 7 days

// Default values
export const DEFAULT_VARIANT: LayoutVariant = 'inset'
const DEFAULT_COLLAPSIBLE: Collapsible = 'icon'

type LayoutContextType = {
  resetLayout: () => void

  defaultCollapsible: Collapsible
  collapsible: Collapsible
  setCollapsible: (collapsible: Collapsible) => void
  stageCollapsible: (collapsible: Collapsible) => PreferenceCookieStage
  applyCollapsible: (collapsible: Collapsible) => void

  defaultVariant: LayoutVariant
  variant: LayoutVariant
  setVariant: (variant: LayoutVariant) => void
  stageVariant: (variant: LayoutVariant) => PreferenceCookieStage
  applyVariant: (variant: LayoutVariant) => void
}

const LayoutContext = createContext<LayoutContextType | null>(null)

type LayoutProviderProps = {
  children: React.ReactNode
}

export function LayoutProvider({ children }: LayoutProviderProps) {
  const [collapsible, _setCollapsible] = useState<Collapsible>(() => {
    const saved = getCookie(LAYOUT_COLLAPSIBLE_COOKIE_NAME)
    return (saved as Collapsible) || DEFAULT_COLLAPSIBLE
  })

  const [variant, _setVariant] = useState<LayoutVariant>(() => {
    const saved = getCookie(LAYOUT_VARIANT_COOKIE_NAME)
    return (saved as LayoutVariant) || DEFAULT_VARIANT
  })

  const stageCollapsible = (newCollapsible: Collapsible) =>
    stagePreferenceCookie(
      LAYOUT_COLLAPSIBLE_COOKIE_NAME,
      newCollapsible,
      LAYOUT_COOKIE_MAX_AGE
    )

  const applyCollapsible = (newCollapsible: Collapsible) => {
    _setCollapsible(newCollapsible)
  }

  const setCollapsible = (newCollapsible: Collapsible) => {
    stageCollapsible(newCollapsible)
    applyCollapsible(newCollapsible)
  }

  const stageVariant = (newVariant: LayoutVariant) =>
    stagePreferenceCookie(
      LAYOUT_VARIANT_COOKIE_NAME,
      newVariant,
      LAYOUT_COOKIE_MAX_AGE
    )

  const applyVariant = (newVariant: LayoutVariant) => {
    _setVariant(newVariant)
  }

  const setVariant = (newVariant: LayoutVariant) => {
    stageVariant(newVariant)
    applyVariant(newVariant)
  }

  const resetLayout = () => {
    setCollapsible(DEFAULT_COLLAPSIBLE)
    setVariant(DEFAULT_VARIANT)
  }

  const contextValue: LayoutContextType = {
    resetLayout,
    defaultCollapsible: DEFAULT_COLLAPSIBLE,
    collapsible,
    setCollapsible,
    stageCollapsible,
    applyCollapsible,
    defaultVariant: DEFAULT_VARIANT,
    variant,
    setVariant,
    stageVariant,
    applyVariant,
  }

  return <LayoutContext value={contextValue}>{children}</LayoutContext>
}

// Define the hook for the provider
// eslint-disable-next-line react-refresh/only-export-components
export function useLayout() {
  const context = useContext(LayoutContext)
  if (!context) {
    throw new Error('useLayout must be used within a LayoutProvider')
  }
  return context
}
