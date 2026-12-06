import { useNavigate } from '@tanstack/react-router'
import { Globe, KeyRound, Palette, ShieldCheck, UserCircle } from 'lucide-react'
import { useI18n } from '@/lib/i18n'
import { Badge } from '@/components/ui/badge'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { AppearanceTab } from './appearance-tab'
import { MfaTab } from './mfa-tab'
import { PasswordTab } from './password-tab'
import { ProfileTab } from './profile-tab'

export type ProfileTabKey = 'profile' | 'password' | 'mfa' | 'appearance'

export function ProfilePage({
  activeTab = 'profile',
}: {
  activeTab?: ProfileTabKey
}) {
  const { t } = useI18n()
  const navigate = useNavigate()

  return (
    <div className='mx-auto max-w-4xl space-y-6'>
      <div className='space-y-1.5'>
        <div className='flex flex-wrap items-center gap-2'>
          <h1 className='text-2xl font-semibold tracking-tight'>
            {t('profile.title')}
          </h1>
          <Badge variant='secondary' className='gap-1'>
            <Globe className='size-3.5' aria-hidden='true' />
            {t('profile.globalBadge')}
          </Badge>
        </div>
        <p className='text-sm text-muted-foreground'>{t('profile.globalHint')}</p>
      </div>

      <Tabs
        value={activeTab}
        onValueChange={(value) => {
          void navigate({
            to: '/profile',
            search: { tab: value as ProfileTabKey },
            replace: true,
          })
        }}
        className='space-y-4'
      >
        <TabsList className='grid h-auto w-full max-w-2xl grid-cols-2 sm:grid-cols-4'>
          <TabsTrigger value='profile' className='gap-1.5 py-2'>
            <UserCircle className='size-4' aria-hidden='true' />
            <span className='truncate'>{t('profile.tab.profile')}</span>
          </TabsTrigger>
          <TabsTrigger value='password' className='gap-1.5 py-2'>
            <KeyRound className='size-4' aria-hidden='true' />
            <span className='truncate'>{t('profile.tab.password')}</span>
          </TabsTrigger>
          <TabsTrigger value='mfa' className='gap-1.5 py-2'>
            <ShieldCheck className='size-4' aria-hidden='true' />
            <span className='truncate'>{t('profile.tab.mfa')}</span>
          </TabsTrigger>
          <TabsTrigger value='appearance' className='gap-1.5 py-2'>
            <Palette className='size-4' aria-hidden='true' />
            <span className='truncate'>{t('profile.tab.appearance')}</span>
          </TabsTrigger>
        </TabsList>

        <TabsContent value='profile'>
          <ProfileTab />
        </TabsContent>
        <TabsContent value='password'>
          <PasswordTab />
        </TabsContent>
        <TabsContent value='mfa'>
          <MfaTab />
        </TabsContent>
        <TabsContent value='appearance'>
          <AppearanceTab />
        </TabsContent>
      </Tabs>
    </div>
  )
}
