import { createFileRoute } from '@tanstack/react-router'
import {
  MailInboxPage,
  readInboxSearch,
} from '@/modules/platform/mail/mail-inbox-page'
import { PlaceholderRoutePage } from '@/modules/platform/shell/placeholder-route-page'

const SYSTEM_ROUTES: Record<
  string,
  { titleKey: string; permissionCode?: string; waveLabel?: string }
> = {
  '': { titleKey: 'menu.system', waveLabel: 'Wave 2' },
  users: {
    titleKey: 'menu.systemUsers',
    permissionCode: 'system:user:list',
    waveLabel: 'Wave 2',
  },
  roles: {
    titleKey: 'menu.systemRoles',
    permissionCode: 'system:role:list',
    waveLabel: 'Wave 2',
  },
  menus: {
    titleKey: 'menu.systemMenus',
    permissionCode: 'system:menu:list',
    waveLabel: 'Wave 2',
  },
  departments: {
    titleKey: 'menu.systemDepartments',
    permissionCode: 'system:department:list',
    waveLabel: 'Wave 2',
  },
  posts: {
    titleKey: 'menu.systemPosts',
    permissionCode: 'system:post:list',
    waveLabel: 'Wave 2',
  },
  dictionaries: {
    titleKey: 'menu.systemDictionaries',
    permissionCode: 'system:dict:list',
    waveLabel: 'Wave 2',
  },
  'oauth2/clients': {
    titleKey: 'menu.oauth2Clients',
    permissionCode: 'system:oauth2-client:list',
    waveLabel: 'Wave 3',
  },
  'oauth2/tokens': {
    titleKey: 'menu.oauth2Tokens',
    permissionCode: 'system:oauth2-token:list',
    waveLabel: 'Wave 3',
  },
  'social/clients': {
    titleKey: 'menu.socialClients',
    permissionCode: 'system:social-client:list',
    waveLabel: 'Wave 3',
  },
  'social/users': {
    titleKey: 'menu.socialUsers',
    permissionCode: 'system:social-user:list',
    waveLabel: 'Wave 3',
  },
  'message-center/notices': {
    titleKey: 'menu.notices',
    permissionCode: 'system:notice:list',
    waveLabel: 'Wave 3',
  },
  'message-center/messages': {
    titleKey: 'menu.messages',
    permissionCode: 'personal:message:list',
    waveLabel: 'Wave 3',
  },
  'message-center/site-messages/templates': {
    titleKey: 'menu.siteMessageTemplates',
    permissionCode: 'system:site-message-template:list',
    waveLabel: 'Wave 3',
  },
  'message-center/site-messages/list': {
    titleKey: 'menu.siteMessageList',
    permissionCode: 'system:site-message:list',
    waveLabel: 'Wave 3',
  },
  'message-center/sms/channels': {
    titleKey: 'menu.smsChannels',
    permissionCode: 'system:sms-channel:list',
    waveLabel: 'Wave 3',
  },
  'message-center/sms/templates': {
    titleKey: 'menu.smsTemplates',
    permissionCode: 'system:sms-template:list',
    waveLabel: 'Wave 3',
  },
  'message-center/sms/logs': {
    titleKey: 'menu.smsLogs',
    permissionCode: 'system:sms-log:list',
    waveLabel: 'Wave 3',
  },
  'message-center/mail/accounts': {
    titleKey: 'menu.mailAccounts',
    permissionCode: 'system:mail-account:list',
    waveLabel: 'Wave 3',
  },
  'message-center/mail/templates': {
    titleKey: 'menu.mailTemplates',
    permissionCode: 'system:mail-template:list',
    waveLabel: 'Wave 3',
  },
  'message-center/mail/logs': {
    titleKey: 'menu.mailLogs',
    permissionCode: 'system:mail-log:list',
    waveLabel: 'Wave 3',
  },
}

export const Route = createFileRoute('/_authenticated/system/$')({
  validateSearch: readInboxSearch,
  component: SystemSplatRoute,
})

function SystemSplatRoute() {
  const { _splat } = Route.useParams()
  const key = (_splat ?? '').replace(/^\/+|\/+$/g, '')
  if (key === 'message-center/mail/inbox') return <MailInboxPage />
  const meta = SYSTEM_ROUTES[key] ?? SYSTEM_ROUTES['']
  return (
    <PlaceholderRoutePage
      titleKey={meta.titleKey}
      permissionCode={meta.permissionCode}
      scopeLabel='Tenant Scope'
      waveLabel={meta.waveLabel ?? 'Wave 2–3'}
    />
  )
}
