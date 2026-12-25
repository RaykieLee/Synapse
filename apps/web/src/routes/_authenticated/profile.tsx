import { createFileRoute } from '@tanstack/react-router'
import {
  ProfilePage,
  type ProfileTabKey,
} from '@/modules/platform/profile/profile-page'

const VALID_TABS = new Set<ProfileTabKey>([
  'profile',
  'password',
  'mfa',
  'appearance',
])

export const Route = createFileRoute('/_authenticated/profile')({
  validateSearch: (
    search: Record<string, unknown>,
  ): { tab?: ProfileTabKey } => ({
    ...(typeof search.tab === 'string' &&
    VALID_TABS.has(search.tab as ProfileTabKey)
      ? { tab: search.tab as ProfileTabKey }
      : {}),
  }),
  component: ProfileRouteComponent,
})

function ProfileRouteComponent() {
  const { tab } = Route.useSearch()
  return <ProfilePage activeTab={tab} />
}
