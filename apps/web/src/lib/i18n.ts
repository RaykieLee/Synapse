import { useSyncExternalStore } from 'react'
import { CONFIGURATION_MESSAGES } from './i18n-configuration'
import { DIRECTORY_MESSAGES } from './i18n-directory'
import { FILES_MESSAGES } from './i18n-files'
import { GATEWAY_MESSAGES } from './i18n-gateway'
import { IDENTITY_MESSAGES } from './i18n-identity'
import { ITEMS_MESSAGES } from './i18n-items'
import { LOGS_MESSAGES } from './i18n-logs'
import { MAIL_MESSAGES } from './i18n-mail'
import { MENUS_MESSAGES } from './i18n-menus'
import { NOTICES_MESSAGES } from './i18n-notices'
import { OAUTH2_MESSAGES } from './i18n-oauth2'
import { ORIGINAL_UI_MESSAGES } from './i18n-original-ui'
import { RBAC_MESSAGES } from './i18n-rbac'
import { SMS_MESSAGES } from './i18n-sms'
import { TENANT_CENTER_MESSAGES } from './i18n-tenants'

export type Locale = 'zh-CN' | 'en-US'

const STORAGE_KEY = 'synapse-locale'
const listeners = new Set<() => void>()

function normalizeLocale(value: string | null | undefined): Locale {
  if (value === 'en' || value === 'en-US') return 'en-US'
  return 'zh-CN'
}

function readLocale(): Locale {
  if (typeof window === 'undefined') return 'zh-CN'
  return normalizeLocale(window.localStorage.getItem(STORAGE_KEY))
}

let currentLocale: Locale = readLocale()

function syncDocumentLanguage(next: Locale) {
  if (typeof document !== 'undefined' && document.documentElement) {
    document.documentElement.lang = next
  }
}

syncDocumentLanguage(currentLocale)

export function getLocale(): Locale {
  return currentLocale
}

export function setLocale(next: Locale | 'en') {
  const normalized = normalizeLocale(next)
  const changed = currentLocale !== normalized
  currentLocale = normalized
  if (typeof window !== 'undefined') {
    window.localStorage.setItem(STORAGE_KEY, normalized)
  }
  syncDocumentLanguage(normalized)
  if (changed) {
    listeners.forEach((listener) => listener())
  }
}

export function syncLocaleFromStorage() {
  setLocale(readLocale())
}

export function useLocale(): Locale {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    getLocale,
    getLocale
  )
}

type TranslationPair = readonly [zh: string, en: string]

export const MESSAGES: Record<string, TranslationPair> = {
  ...DIRECTORY_MESSAGES,
  // Common
  'app.name': ['Synapse', 'Synapse'],
  'common.loading': ['加载中...', 'Loading...'],
  'common.retry': ['重试', 'Retry'],
  'common.cancel': ['取消', 'Cancel'],
  'common.confirm': ['确认', 'Confirm'],
  'common.save': ['保存', 'Save'],
  'common.saving': ['保存中...', 'Saving...'],
  'common.reset': ['重置', 'Reset'],
  'common.close': ['关闭', 'Close'],
  'common.back': ['返回', 'Back'],
  'common.copy': ['复制', 'Copy'],
  'common.copied': ['已复制', 'Copied'],
  'common.refresh': ['刷新', 'Refresh'],
  'common.reloadApp': ['刷新应用', 'Reload app'],
  'common.details': ['技术详情', 'Technical details'],
  'common.dismiss': ['暂时忽略', 'Dismiss'],
  'common.default': ['默认', 'Default'],
  'common.active': ['正常', 'Active'],
  'common.archived': ['已归档', 'Archived'],
  'common.readOnly': ['只读', 'Read-only'],
  'common.showPassword': ['显示密码', 'Show password'],
  'common.hidePassword': ['隐藏密码', 'Hide password'],
  'common.skipToMain': ['跳至正文', 'Skip to main content'],
  'common.light': ['浅色', 'Light'],
  'common.dark': ['深色', 'Dark'],
  'common.system': ['跟随系统', 'System'],
  'common.toggleTheme': ['切换主题', 'Toggle theme'],
  'common.themeCycleAria': [
    '切换主题：当前为{current}，点击切换为{next}',
    'Switch theme: currently {current}, click to switch to {next}',
  ],
  'common.themeSwitched': ['主题已切换为{mode}', 'Theme switched to {mode}'],
  'common.switchLanguage': ['切换语言', 'Switch language'],
  'common.goDashboard': ['前往仪表盘', 'Go to Dashboard'],

  // Roles & lifecycle
  'role.owner': ['所有者', 'Owner'],
  'role.admin': ['管理员', 'Admin'],
  'role.member': ['成员', 'Member'],
  'role.viewer': ['只读成员', 'Viewer'],
  'tenant.status.trial': ['试用中', 'Trial'],
  'tenant.status.formal': ['正式', 'Active'],
  'tenant.status.frozen': ['已冻结', 'Frozen'],
  'tenant.status.expired': ['已过期', 'Expired'],
  'tenant.status.archived': ['已归档', 'Archived'],
  'tenant.status.inactive': ['已停用', 'Inactive'],

  // Menus (canonical bootstrap_navigation keys)
  'menu.dashboard': ['仪表盘', 'Dashboard'],
  'menu.profile': ['个人中心', 'Profile'],
  'menu.workspaces': ['协作空间', 'Workspaces'],
  'menu.system': ['系统管理', 'System'],
  'menu.systemTenantCenter': ['租户中心', 'Tenant Center'],
  'menu.systemTenants': ['租户列表', 'Tenants'],
  'menu.systemTenantPlans': ['租户套餐', 'Tenant Plans'],
  'menu.systemTenantTemplates': ['初始化模板', 'Init Templates'],
  'menu.systemUsers': ['用户管理', 'Users'],
  'menu.systemRoles': ['角色管理', 'Roles'],
  'menu.systemMenus': ['菜单管理', 'Menus'],
  'menu.systemDepartments': ['部门管理', 'Departments'],
  'menu.systemPosts': ['岗位管理', 'Posts'],
  'menu.systemDictionaries': ['字典管理', 'Dictionaries'],
  'menu.infrastructure': ['基础设施', 'Infrastructure'],
  'menu.systemSettings': ['系统参数', 'System Settings'],
  'menu.files': ['文件管理', 'Files'],
  'menu.fileChannels': ['存储渠道', 'Storage Channels'],
  'menu.fileConfig': ['上传配置', 'Upload Config'],
  'menu.fileList': ['文件列表', 'File List'],
  'menu.oauth2': ['OAuth2', 'OAuth2'],
  'menu.oauth2Clients': ['OAuth2 客户端', 'OAuth2 Clients'],
  'menu.oauth2Tokens': ['OAuth2 令牌', 'OAuth2 Tokens'],
  'menu.socialLogin': ['三方登录', 'Social Login'],
  'menu.socialClients': ['三方客户端', 'Social Clients'],
  'menu.socialUsers': ['三方账号', 'Social Users'],
  'menu.messageCenter': ['消息中心', 'Message Center'],
  'menu.notices': ['通知公告', 'Notices'],
  'menu.messages': ['我的消息', 'My Messages'],
  'menu.siteMessages': ['站内信管理', 'Site Messages'],
  'menu.siteMessageTemplates': ['站内信模板', 'Message Templates'],
  'menu.siteMessageList': ['站内信记录', 'Message Logs'],
  'menu.sms': ['短信服务', 'SMS'],
  'menu.smsChannels': ['短信渠道', 'SMS Channels'],
  'menu.smsTemplates': ['短信模板', 'SMS Templates'],
  'menu.smsLogs': ['短信记录', 'SMS Logs'],
  'menu.mail': ['邮件服务', 'Mail'],
  'menu.mailAccounts': ['邮箱账号', 'Mail Accounts'],
  'menu.mailInbox': ['收件箱', 'Inbox'],
  'menu.mailTemplates': ['邮件模板', 'Mail Templates'],
  'menu.mailLogs': ['邮件记录', 'Mail Logs'],
  'menu.logs': ['审计日志', 'Audit Logs'],
  'menu.loginLogs': ['登录日志', 'Login Logs'],
  'menu.operationLogs': ['操作日志', 'Operation Logs'],
  'menu.items': ['业务示例 Items', 'Items'],

  // Auth
  'auth.login.title': ['登录 Synapse', 'Sign in to Synapse'],
  'auth.login.subtitle': [
    '输入账号凭据以进入您的组织与协作空间',
    'Enter your credentials to access your organization and workspaces',
  ],
  'auth.login.tenantCode': ['组织标识（可选）', 'Organization code (optional)'],
  'auth.login.tenantCodePlaceholder': ['default', 'default'],
  'auth.login.email': ['邮箱', 'Email'],
  'auth.login.emailPlaceholder': ['name@example.com', 'name@example.com'],
  'auth.login.password': ['密码', 'Password'],
  'auth.login.rememberEmail': ['记住邮箱', 'Remember email'],
  'auth.login.forgotPassword': ['忘记密码？', 'Forgot password?'],
  'auth.login.submit': ['登录', 'Sign in'],
  'auth.login.submitting': ['登录中...', 'Signing in...'],
  'auth.login.noAccount': ['还没有组织账号？', 'Need a new organization?'],
  'auth.login.createAccount': ['注册组织', 'Register organization'],
  'auth.login.sessionExpired': [
    '您的登录会话已过期或被撤销，请重新登录。',
    'Your session has expired or was revoked. Please sign in again.',
  ],
  'auth.login.passwordChanged': [
    '密码已更新，所有会话已退出，请使用新密码重新登录。',
    'Password updated and all sessions were revoked. Sign in with your new password.',
  ],
  'auth.login.mathCaptchaLabel': ['安全验证码', 'Verification challenge'],
  'auth.login.mathCaptchaPlaceholder': ['请输入计算结果', 'Enter answer'],
  'auth.login.mfaTitle': ['双重身份验证 (MFA)', 'Two-factor authentication'],
  'auth.login.mfaSubtitle': [
    '请输入身份验证器中的 6 位动态验证码以完成登录。',
    'Enter the 6-digit code from your authenticator app to finish signing in.',
  ],
  'auth.login.mfaRecoverySubtitle': [
    '每个恢复码仅可使用一次。',
    'Each recovery code can only be used once.',
  ],
  'auth.login.mfaCodeLabel': ['6 位验证码', '6-digit verification code'],
  'auth.login.mfaRecoveryLabel': ['恢复码', 'Recovery code'],
  'auth.login.useRecoveryCode': ['使用恢复码', 'Use a recovery code'],
  'auth.login.useTotpCode': [
    '改用 6 位验证码',
    'Use 6-digit authenticator code',
  ],
  'auth.login.backToLogin': ['返回登录', 'Back to sign in'],
  'auth.login.verifyAndSignIn': ['验证并登录', 'Verify & sign in'],
  'auth.login.rateLimited': [
    '登录失败次数过多，请在 {seconds} 秒后重试。',
    'Too many failed attempts. Please wait {seconds}s before retrying.',
  ],

  // Slider captcha
  'auth.slider.title': ['安全验证', 'Security verification'],
  'auth.slider.description': [
    '请拖动滑块或使用方向键将拼图对齐至缺口处。',
    'Drag the slider or use arrow keys to align the puzzle piece.',
  ],
  'auth.slider.loading': ['正在加载拼图验证...', 'Loading puzzle challenge...'],
  'auth.slider.ready': [
    '向右拖动滑块完成拼图',
    'Slide right to complete the puzzle',
  ],
  'auth.slider.verifying': ['正在校验...', 'Verifying...'],
  'auth.slider.failed': [
    '拼图未对齐，正在刷新...',
    'Puzzle did not align, refreshing...',
  ],
  'auth.slider.expired': [
    '验证码已过期，请刷新重试。',
    'Challenge expired. Please refresh.',
  ],
  'auth.slider.unavailable': [
    '安全验证服务暂不可用，请稍后重试。',
    'Verification service is temporarily unavailable. Please retry.',
  ],
  'auth.slider.ariaLabel': ['安全验证滑块', 'Security puzzle slider'],
  'auth.slider.keyboardHint': [
    '键盘操作：方向键微调，Shift+方向键快进，Enter/Space 提交',
    'Keyboard: Arrow keys to adjust, Shift+Arrows for faster movement, Enter/Space to verify',
  ],

  // Forgot & reset password
  'auth.forgot.title': ['找回密码', 'Forgot password'],
  'auth.forgot.subtitle': [
    '输入注册邮箱，我们将发送密码重置链接。',
    'Enter your email address to receive a password reset link.',
  ],
  'auth.forgot.submit': ['发送重置链接', 'Send reset link'],
  'auth.forgot.resendIn': ['{seconds} 秒后可重新发送', 'Resend in {seconds}s'],
  'auth.forgot.sent': [
    '如果该邮箱已注册，我们已向其发送密码重置链接，请查收邮件。',
    'If that email is registered, we sent a password recovery link. Please check your inbox.',
  ],
  'auth.forgot.disabled': [
    '当前环境未启用邮件发送服务，无法自助找回密码，请联系组织管理员协助重置。',
    'Email delivery is currently disabled on this server. Contact an administrator for password recovery.',
  ],
  'auth.reset.title': ['重置密码', 'Reset password'],
  'auth.reset.subtitle': [
    '请输入您的新密码（8–128 位字符）。',
    'Enter your new password (8–128 characters).',
  ],
  'auth.reset.newPassword': ['新密码', 'New password'],
  'auth.reset.confirmPassword': ['确认新密码', 'Confirm new password'],
  'auth.reset.submit': ['确认重置密码', 'Reset password'],
  'auth.reset.invalidLinkTitle': ['重置链接无效', 'Invalid reset link'],
  'auth.reset.invalidLinkDesc': [
    '缺少或无效的密码重置令牌，请重新申请密码找回。',
    'The password reset token is missing or invalid. Please request a new reset link.',
  ],
  'auth.reset.success': [
    '密码已重置，所有旧会话均已失效，请使用新密码登录。',
    'Your password has been reset and all prior sessions were revoked. You can now sign in.',
  ],

  // Register
  'auth.register.title': ['注册新组织', 'Register organization'],
  'auth.register.subtitle': [
    '创建组织租户与首位管理员账号',
    'Create a new tenant organization and owner account',
  ],
  'auth.register.disabledTitle': [
    '自助注册已关闭',
    'Self-registration is disabled',
  ],
  'auth.register.disabledDesc': [
    '当前平台已关闭自助组织注册，请联系系统管理员为您开通账号。',
    'Public registration is disabled on this platform. Contact an administrator to provision your account.',
  ],
  'auth.register.tenantName': ['组织名称', 'Organization name'],
  'auth.register.tenantCode': ['组织标识', 'Organization code'],
  'auth.register.tenantCodeHint': [
    '3–32 位小写字母、数字或连字符，以字母开头',
    '3–32 lowercase letters, numbers, or hyphens, starting with a letter',
  ],
  'auth.register.fullName': ['姓名', 'Full name'],
  'auth.register.mobile': ['手机号', 'Mobile number'],
  'auth.register.smsCode': ['短信验证码', 'SMS code'],
  'auth.register.sendCode': ['发送验证码', 'Send code'],
  'auth.register.debugHint': [
    '本地调试验证码：{code}',
    'Local debug code: {code}',
  ],
  'auth.register.submit': ['创建组织并登录', 'Create organization'],
  'auth.register.hasAccount': ['已有账号？', 'Already have an account?'],

  // Shell & Switchers
  'shell.tenant': ['组织租户', 'Organization'],
  'shell.workspace': ['协作空间', 'Workspace'],
  'shell.selectTenant': ['切换组织', 'Switch organization'],
  'shell.selectWorkspace': ['切换协作空间', 'Switch workspace'],
  'shell.noWorkspace': ['暂无协作空间', 'No workspace selected'],
  'shell.activeWorkspaces': ['活跃空间', 'Active Workspaces'],
  'shell.archivedWorkspaces': ['已归档（只读）', 'Archived (Read-only)'],
  'shell.workspaceSection': ['当前协作空间', 'Active Workspace'],
  'shell.platformSection': ['平台导航', 'Platform'],
  'shell.account': ['个人账号', 'Account'],
  'shell.securityMfa': ['安全与 MFA', 'Security & MFA'],
  'shell.signOut': ['退出登录', 'Sign out'],
  'shell.signOutTitle': ['确认退出登录？', 'Sign out of Synapse?'],
  'shell.signOutDesc': [
    '退出将撤销当前会话并清除本地访问凭据。',
    'Signing out will revoke the current session and clear local credentials.',
  ],
  'shell.menuError': ['导航菜单加载失败', 'Failed to load navigation menu'],
  'shell.menuEmpty': [
    '当前账号暂无更多菜单权限',
    'No additional menus assigned',
  ],
  'shell.switchedTenant': [
    '已切换至组织：{name}',
    'Switched organization to {name}',
  ],
  'shell.switchedWorkspace': [
    '已切换至协作空间：{name}',
    'Switched workspace to {name}',
  ],
  'shell.tenantPartialError': [
    '已切换至新组织，但部分上下文数据刷新失败，请点击重试。',
    'Switched organization, but some context queries failed to refresh. Please retry.',
  ],

  // Manifest Banner
  'manifest.criticalTitle': [
    '前后端版本不兼容',
    'Frontend / Backend Version Mismatch',
  ],
  'manifest.criticalDesc': [
    '检测到前端构建版本与后端运行时的平台契约或启用模块不一致，请立即刷新应用。',
    'The compiled frontend bundle does not match the backend platform contract or active modules. Reload the app immediately.',
  ],
  'manifest.driftTitle': ['发现新版本部署', 'New Deployment Available'],
  'manifest.driftDesc': [
    '后端运行时清单已更新，建议刷新页面以加载最新前端资源。',
    'The backend runtime manifest has changed. Reload to ensure you have the latest client bundle.',
  ],

  // Workspace Guard & Recovery
  'workspace.archivedBanner': [
    '当前协作空间已归档，仅支持只读浏览，写入操作已被服务端禁止。',
    'This workspace is archived and read-only. All write operations are blocked by the server.',
  ],
  'workspace.recovery.accessRevokedTitle': [
    '无权访问此协作空间',
    'Workspace access unavailable',
  ],
  'workspace.recovery.accessRevokedDesc': [
    '您不再是该协作空间的活跃成员，或当前组织成员资格已停用。',
    'You are no longer an active member of this workspace, or your organization membership is inactive.',
  ],
  'workspace.recovery.unavailableTitle': [
    '协作空间不存在或不可访问',
    'Workspace not found',
  ],
  'workspace.recovery.unavailableDesc': [
    '该协作空间不存在、已被移除或不在当前所选组织下。',
    'This workspace does not exist or is not accessible in your current organization.',
  ],
  'workspace.recovery.inactiveTitle': [
    '协作空间已归档',
    'Workspace is archived',
  ],
  'workspace.recovery.inactiveDesc': [
    '该协作空间当前处于归档状态，无法执行所请求的操作。',
    'This workspace is archived and cannot perform the requested action.',
  ],
  'workspace.recovery.contextInvalidTitle': [
    '协作空间上下文无效',
    'Invalid workspace context',
  ],
  'workspace.recovery.contextInvalidDesc': [
    '请求中的协作空间标识无效或不匹配，请重新选择有效的协作空间。',
    'The requested workspace context is invalid or mismatched. Please select a valid workspace.',
  ],
  'workspace.recovery.unverifiedTitle': [
    '无法验证协作空间上下文',
    'Unable to verify workspace',
  ],
  'workspace.recovery.unverifiedDesc': [
    '由于网络或服务暂时异常，未能验证您对该协作空间的访问权限，请稍后重试。',
    'A network or server error prevented verifying access to this workspace. Please retry.',
  ],
  'workspace.recovery.chooseAnother': [
    '选择其他协作空间',
    'Choose another workspace',
  ],

  // Profile & MFA
  'profile.title': ['个人账号与安全', 'Profile & Security'],
  'profile.globalBadge': ['全局账号', 'Global Account'],
  'profile.globalHint': [
    '此处修改适用于您所属的全部组织与协作空间。',
    'Changes here apply across all organizations and workspaces you belong to.',
  ],
  'profile.tab.profile': ['基本资料', 'Profile'],
  'profile.tab.password': ['修改密码', 'Password'],
  'profile.tab.mfa': ['双重验证 (MFA)', 'MFA'],
  'profile.fullName': ['姓名', 'Full name'],
  'profile.email': ['邮箱', 'Email'],
  'profile.mobile': ['手机号', 'Mobile number'],
  'profile.saved': ['个人资料已更新。', 'Profile updated successfully.'],
  'profile.unsavedChanges': ['有未保存的更改', 'Unsaved changes'],
  'profile.avatar.label': ['头像', 'Avatar'],
  'profile.avatar.hint': [
    '支持 JPG、PNG、WebP、GIF 格式，文件大小不超过 5 MB。',
    'Supports JPG, PNG, WebP, or GIF up to 5 MB.',
  ],
  'profile.avatar.upload': ['上传头像', 'Upload avatar'],
  'profile.avatar.change': ['更换头像', 'Change avatar'],
  'profile.avatar.uploading': ['上传中...', 'Uploading...'],
  'profile.avatar.remove': ['移除头像', 'Remove'],
  'profile.avatar.removing': ['移除中...', 'Removing...'],
  'profile.avatar.updated': ['头像已更新。', 'Avatar updated successfully.'],
  'profile.avatar.removed': ['头像已移除。', 'Avatar removed.'],
  'profile.avatar.invalidType': [
    '仅支持 JPG、PNG、WebP 或 GIF 格式的图片文件。',
    'Only JPG, PNG, WebP, or GIF image files are supported.',
  ],
  'profile.avatar.invalidSize': [
    '头像文件大小不能超过 5 MB。',
    'Avatar image must be 5 MB or smaller.',
  ],
  'profile.avatar.emptyFile': [
    '所选图片文件为空，请重新选择。',
    'The selected image file is empty.',
  ],
  'profile.password.warningTitle': [
    '安全提示：将撤销全部活跃会话',
    'Security notice: all active sessions will be revoked',
  ],
  'profile.password.warningDesc': [
    '修改密码后，您在所有设备上的当前会话都会立即失效，并跳转回登录页重新认证。',
    'Changing your password immediately revokes all active sessions across devices and redirects you to sign in again.',
  ],
  'profile.password.current': ['当前密码', 'Current password'],
  'profile.password.new': ['新密码', 'New password'],
  'profile.password.confirm': ['确认新密码', 'Confirm new password'],
  'profile.password.submit': ['更新密码', 'Update password'],
  'profile.password.confirmSubmit': [
    '确认修改密码',
    'Confirm password change',
  ],
  'profile.mfa.serverDisabled': [
    '当前服务端已禁用 TOTP 双重身份验证。',
    'TOTP two-factor authentication is currently disabled on this server.',
  ],
  'profile.mfa.enabled': ['已启用 TOTP 双重验证', 'TOTP MFA is enabled'],
  'profile.mfa.pending': ['待完成 MFA 绑定', 'MFA setup pending verification'],
  'profile.mfa.disabled': ['尚未启用双重验证', 'MFA is not enabled'],
  'profile.mfa.enableBtn': ['启用双重验证', 'Enable MFA'],
  'profile.mfa.continueBtn': ['继续完成设置', 'Continue setup'],
  'profile.mfa.disableBtn': ['停用双重验证', 'Disable MFA'],
  'profile.mfa.recoveryRemaining': [
    '剩余恢复码：{count} 个',
    'Recovery codes remaining: {count}',
  ],
  'profile.mfa.recoveryLow': [
    '您的恢复码剩余不足，请妥善保管并尽快重新配置。',
    'You are running low on recovery codes. Store them safely or reconfigure MFA soon.',
  ],
  'profile.mfa.recoveryEmpty': [
    '您的恢复码已全部用完，如丢失验证器设备请联系管理员重置 MFA。',
    'No recovery codes remaining. Contact an administrator if you lose your authenticator device.',
  ],
  'profile.mfa.setupTitle': [
    '配置双重身份验证 (TOTP)',
    'Set up two-factor authentication',
  ],
  'profile.mfa.step1Desc': [
    '使用身份验证器应用（如 1Password、Google Authenticator、Microsoft Authenticator）扫描下方二维码，或手动复制密钥。',
    'Scan the QR code below with your authenticator app, or copy the manual secret key.',
  ],
  'profile.mfa.manualSecret': ['手动输入密钥', 'Manual secret key'],
  'profile.mfa.nextStep': ['下一步：验证验证码', 'Next: Verify code'],
  'profile.mfa.step2Desc': [
    '输入身份验证器生成的 6 位验证码以激活 MFA。',
    'Enter the 6-digit code generated by your authenticator app to enable MFA.',
  ],
  'profile.mfa.step3Title': [
    '请立即保存您的恢复码',
    'Save your recovery codes now',
  ],
  'profile.mfa.step3Desc': [
    '以下 10 个一次性恢复码仅展示这一次。请复制或下载妥善保存。',
    'These 10 one-time recovery codes are shown only once. Copy or download them now.',
  ],
  'profile.mfa.copyAll': ['复制全部', 'Copy all'],
  'profile.mfa.downloadTxt': ['下载 .txt', 'Download .txt'],
  'profile.mfa.savedCheckbox': [
    '我已妥善保存这 10 个恢复码',
    'I have securely saved my recovery codes',
  ],
  'profile.mfa.disableTitle': [
    '停用双重身份验证',
    'Disable two-factor authentication',
  ],
  'profile.mfa.disableDesc': [
    '为确认身份，请输入当前密码和身份验证器中的 6 位动态验证码。',
    'Enter both your current password and a current 6-digit authenticator code to disable MFA.',
  ],

  // Dashboard
  'dashboard.title': ['工作台概览', 'Dashboard'],
  'dashboard.workspaceSummary': ['当前协作空间', 'Active Workspace Summary'],
  'dashboard.openItems': ['进入 Items 示例', 'Open Items Workspace'],
  'dashboard.members': ['空间成员', 'Members'],
  'dashboard.items': ['业务条目', 'Items'],
  'dashboard.noWorkspaceTitle': [
    '尚未加入或选择协作空间',
    'No workspace available',
  ],
  'dashboard.noWorkspaceDesc': [
    '当前组织下暂无可进入的协作空间。请通过左侧切换器选择空间，或联系组织管理员将您加入协作空间。',
    'No active workspace is selected in this organization. Pick one from the sidebar switcher or ask an admin to add you.',
  ],
  'dashboard.analyticsTitle': ['组织运行指标', 'Organization Analytics'],
  'dashboard.analyticsNoPerm': [
    '您当前账号没有 dashboard:view 权限，已隐藏组织级统计指标。',
    'Organization analytics are hidden because your role does not include dashboard:view.',
  ],
  'dashboard.kpi.users': ['组织成员', 'Tenant Members'],
  'dashboard.kpi.usersSub': ['本月新增 {count}', '+{count} this month'],
  'dashboard.kpi.logins': ['成功登录', 'Successful Logins'],
  'dashboard.kpi.loginsSub': ['今日 {count} 次', '{count} today'],
  'dashboard.kpi.files': ['文件资产', 'File Assets'],
  'dashboard.kpi.filesSub': ['本月新增 {count}', '+{count} this month'],
  'dashboard.kpi.operations': ['审计操作', 'Audit Operations'],
  'dashboard.kpi.operationsSub': ['今日 {count} 次', '{count} today'],
  'dashboard.chart.hourly': [
    '今日活动趋势（登录 / 操作）',
    'Today Activity Trend (Logins / Operations)',
  ],
  'dashboard.chart.monthly': ['本年各月成功登录', 'Monthly Successful Logins'],
  'dashboard.chart.sources': ['登录结果分布', 'Login Outcomes'],
  'dashboard.chart.modules': ['操作模块分布', 'Operations by Module'],
  'dashboard.chart.empty': ['暂无实时统计数据', 'No recorded activity yet'],

  // Items sample module
  'items.title': ['业务示例 · Items', 'Sample Module · Items'],
  'items.wave3Note': [
    'Wave 1 已完成 X-Workspace-ID 空间上下文、双层 RLS 隔离与权限校验联调；完整创建/编辑/导入导出 CRUD 将在 Wave 3.3 交付。',
    'Wave 1 verifies X-Workspace-ID context, dual-layer RLS isolation, and RBAC gating end-to-end; full create/edit/import/export CRUD arrives in Wave 3.3.',
  ],
  'items.noPermission': [
    '您缺少 business:item:list 权限，无法查看此空间的业务条目。',
    'You lack the business:item:list permission required to view items in this workspace.',
  ],
  'items.empty': [
    '当前协作空间暂无业务条目。',
    'No items in this workspace yet.',
  ],

  // Wave 2-4 placeholder
  'placeholder.badge': ['Wave 2–4 规划模块', 'Scheduled for Wave 2–4'],
  'placeholder.desc': [
    '该路由已由动态菜单与权限体系纳管，完整业务页面将在后续 Wave 迁移中上线。',
    'This route is wired to the dynamic backend menu and RBAC permission guard. Full management UI arrives in an upcoming wave.',
  ],
  'placeholder.forbiddenTitle': ['缺少访问权限', 'Access restricted'],
  'placeholder.forbiddenDesc': [
    '当前角色缺少所需权限码：{permission}',
    'Your current role does not include required permission: {permission}',
  ],

  // W2.2 Workspace & Membership Management
  'shell.manageWorkspaces': ['管理协作空间', 'Manage workspaces'],
  'workspaces.title': ['协作空间', 'Workspaces'],
  'workspaces.subtitle': [
    '在当前组织下浏览、创建、配置与管理您的协作空间及空间成员。',
    'Browse, create, configure, and manage workspaces and members in your current organization.',
  ],
  'workspaces.create': ['新建协作空间', 'Create workspace'],
  'workspaces.searchPlaceholder': [
    '按名称或标识搜索协作空间...',
    'Search workspaces by name or slug...',
  ],
  'workspaces.clearSearch': ['清除搜索', 'Clear search'],
  'workspaces.includeArchived': ['包含已归档空间', 'Include archived'],
  'workspaces.includeArchivedHint': [
    '仅显示您担任所有者或管理员的已归档协作空间',
    'Shows archived workspaces where you are Owner or Admin',
  ],
  'workspaces.col.workspace': ['协作空间', 'Workspace'],
  'workspaces.col.status': ['状态', 'Status'],
  'workspaces.col.myRole': ['我的角色', 'My role'],
  'workspaces.col.stats': ['成员 / 条目', 'Members / Items'],
  'workspaces.col.updatedAt': ['更新时间', 'Updated'],
  'workspaces.col.actions': ['操作', 'Actions'],
  'workspaces.badge.current': ['当前', 'Current'],
  'workspaces.badge.archivedReadOnly': [
    '已归档 · 只读',
    'Archived · Read-only',
  ],
  'workspaces.stats.members': ['{count} 名成员', '{count} members'],
  'workspaces.stats.items': ['{count} 条目', '{count} items'],
  'workspaces.action.enter': ['进入', 'Enter'],
  'workspaces.action.open': ['打开', 'Open'],
  'workspaces.action.viewReadOnly': ['查看（只读）', 'View (Read-only)'],
  'workspaces.action.members': ['成员', 'Members'],
  'workspaces.action.edit': ['编辑', 'Edit'],
  'workspaces.action.archive': ['归档', 'Archive'],
  'workspaces.action.restore': ['恢复', 'Restore'],
  'workspaces.empty.noneTitle': ['暂无协作空间', 'No workspaces yet'],
  'workspaces.empty.noneDesc': [
    '您在当前组织中尚未加入任何协作空间。创建一个新空间即可开始协作，或联系空间所有者将您添加为成员。',
    'You are not a member of any workspace in this organization yet. Create a workspace to get started, or ask a workspace owner to add you.',
  ],
  'workspaces.empty.filteredTitle': [
    '未找到匹配的协作空间',
    'No matching workspaces',
  ],
  'workspaces.empty.filteredDesc': [
    '尝试调整搜索关键词，或开启“包含已归档空间”开关查看您管理的归档空间。',
    'Try adjusting your search query, or enable "Include archived" to view archived workspaces you manage.',
  ],
  'workspaces.empty.resetFilters': ['重置筛选', 'Reset filters'],
  'workspaces.error.loadFailed': [
    '加载协作空间列表失败',
    'Failed to load workspaces',
  ],
  'workspaces.pagination.summary': [
    '共 {total} 项 · 第 {page} / {totalPages} 页',
    '{total} total · Page {page} of {totalPages}',
  ],
  'workspaces.pagination.pageSize': ['每页条数', 'Per page'],
  'workspaces.pagination.prev': ['上一页', 'Previous'],
  'workspaces.pagination.next': ['下一页', 'Next'],

  // Workspace Create / Edit Dialog
  'workspaces.form.createTitle': ['新建协作空间', 'Create workspace'],
  'workspaces.form.createDesc': [
    '在当前组织下创建新的协作空间，您将成为该空间的初始所有者。',
    'Create a new workspace in your current organization. You will become its initial Owner.',
  ],
  'workspaces.form.editTitle': ['编辑协作空间', 'Edit workspace'],
  'workspaces.form.editDesc': [
    '更新协作空间名称、图标或简介。空间标识创建后不可修改。',
    'Update workspace name, icon, or description. The workspace slug is immutable.',
  ],
  'workspaces.form.name': ['空间名称', 'Workspace name'],
  'workspaces.form.namePlaceholder': [
    '例如：产品研发中心',
    'e.g. Product Engineering',
  ],
  'workspaces.form.nameRequired': [
    '请输入有效的空间名称（1–100 个非空白字符）。',
    'Enter a valid workspace name (1–100 non-whitespace characters).',
  ],
  'workspaces.form.slug': ['空间标识 (Slug)', 'Workspace slug'],
  'workspaces.form.slugPlaceholder': [
    'product-engineering',
    'product-engineering',
  ],
  'workspaces.form.slugHint': [
    '仅支持小写字母、数字和连字符（1–100 字符），创建后不可更改。',
    'Lowercase letters, numbers, and hyphens only (1–100 chars). Cannot be changed after creation.',
  ],
  'workspaces.form.slugImmutable': [
    '创建后不可更改',
    'Immutable after creation',
  ],
  'workspaces.form.slugPreview': [
    '路径预览：{preview}',
    'Path preview: {preview}',
  ],
  'workspaces.form.slugInvalid': [
    '标识必须以小写字母或数字开头和结尾，仅包含小写字母、数字和连字符。',
    'Slug must start and end with a lowercase letter or number, using only lowercase letters, numbers, and hyphens.',
  ],
  'workspaces.form.icon': ['空间图标', 'Workspace icon'],
  'workspaces.form.iconNone': ['无图标', 'None'],
  'workspaces.form.description': ['空间简介', 'Description'],
  'workspaces.form.descriptionPlaceholder': [
    '简要描述该协作空间的用途或所属团队（选填）',
    'Briefly describe the purpose or team for this workspace (optional)',
  ],
  'workspaces.form.descriptionCounter': ['{count} / 500', '{count} / 500'],
  'workspaces.form.createSubmit': ['创建空间', 'Create workspace'],
  'workspaces.form.creating': ['创建中...', 'Creating...'],
  'workspaces.form.createdToast': [
    '协作空间“{name}”已创建。',
    'Workspace "{name}" created.',
  ],
  'workspaces.form.updatedToast': [
    '协作空间“{name}”已更新。',
    'Workspace "{name}" updated.',
  ],
  'workspaces.form.discardTitle': [
    '放弃未保存的更改？',
    'Discard unsaved changes?',
  ],
  'workspaces.form.discardDesc': [
    '您有尚未保存的表单内容，关闭后将丢失这些更改。',
    'You have unsaved changes in this form. Closing will discard them.',
  ],
  'workspaces.form.discardKeep': ['继续编辑', 'Keep editing'],
  'workspaces.form.discardConfirm': ['放弃更改', 'Discard changes'],

  // Workspace Archive / Restore Dialog
  'workspaces.archive.title': [
    '归档协作空间“{name}”？',
    'Archive workspace "{name}"?',
  ],
  'workspaces.archive.desc': [
    '归档后，该空间将立即进入只读锁定状态，所有写入与成员变更操作均会被服务端拒绝。',
    'Archiving immediately locks this workspace in read-only mode. All write and membership changes will be blocked by the server.',
  ],
  'workspaces.archive.impactReadOnly': [
    '空间内容变为只读，无法新增、编辑或删除数据与成员。',
    'Workspace data and membership become read-only; no writes are permitted.',
  ],
  'workspaces.archive.impactVisibility': [
    '普通成员与只读成员将默认不再看到此空间；所有者与管理员可通过“包含已归档空间”查找并随时恢复。',
    'Members and Viewers will no longer see it in default lists; Owners and Admins can still find and restore it via "Include archived".',
  ],
  'workspaces.archive.defaultWarning': [
    '这是当前组织的默认协作空间。归档默认空间被允许，但新成员或默认入口将不再自动进入该空间。',
    'This is the organization default workspace. Archiving is allowed, but default entry fallback will no longer auto-select an archived workspace.',
  ],
  'workspaces.archive.activeWarning': [
    '该空间正是您当前激活的工作空间。归档后，工作区页面将切换为只读横幅提示。',
    'This is your currently active workspace. After archiving, workspace views will display a read-only banner.',
  ],
  'workspaces.archive.confirm': ['确认归档', 'Archive workspace'],
  'workspaces.archive.archiving': ['归档中...', 'Archiving...'],
  'workspaces.archive.successToast': [
    '协作空间“{name}”已归档。',
    'Workspace "{name}" archived.',
  ],
  'workspaces.restore.title': [
    '恢复协作空间“{name}”？',
    'Restore workspace "{name}"?',
  ],
  'workspaces.restore.desc': [
    '恢复后，该空间将重新变为活跃状态，恢复所有活跃成员的默认可见性与写入权限。',
    'Restoring returns this workspace to Active status, re-enabling write operations and default visibility for all active members.',
  ],
  'workspaces.restore.confirm': ['确认恢复', 'Restore workspace'],
  'workspaces.restore.restoring': ['恢复中...', 'Restoring...'],
  'workspaces.restore.successToast': [
    '协作空间“{name}”已恢复为活跃状态。',
    'Workspace "{name}" restored to Active.',
  ],

  // Workspace Icons
  'workspaces.icon.layers': ['层级', 'Layers'],
  'workspaces.icon.rocket': ['火箭', 'Rocket'],
  'workspaces.icon.folder': ['文件夹', 'Folder'],
  'workspaces.icon.building-2': ['大楼', 'Building'],
  'workspaces.icon.briefcase-business': ['公文包', 'Briefcase'],
  'workspaces.icon.package': ['包裹', 'Package'],
  'workspaces.icon.database': ['数据库', 'Database'],
  'workspaces.icon.shield': ['盾牌', 'Shield'],
  'workspaces.icon.book-open': ['文档', 'Book'],
  'workspaces.icon.clipboard-list': ['清单', 'Checklist'],
  'workspaces.icon.messages-square': ['讨论', 'Messages'],
  'workspaces.icon.layout-template': ['布局', 'Template'],

  // Workspace Members Page
  'workspaces.members.title': ['空间成员管理', 'Workspace Members'],
  'workspaces.members.breadcrumb': ['成员', 'Members'],
  'workspaces.members.backToDirectory': [
    '返回协作空间列表',
    'Back to Workspaces',
  ],
  'workspaces.members.activeOwners': [
    '{count} 名活跃所有者',
    '{count} active owners',
  ],
  'workspaces.members.addMember': ['添加成员', 'Add member'],
  'workspaces.members.transferOwnership': ['转让所有权', 'Transfer ownership'],
  'workspaces.members.scopeNoticeTitle': ['作用域隔离说明', 'Scope boundary'],
  'workspaces.members.scopeNoticeDesc': [
    '在此暂停或移除成员仅影响本协作空间，不会影响其组织成员资格或全局账号。如果某成员在组织层面被停用，其所有空间访问权限会被立即撤销，且重新加入组织后不会自动恢复。',
    'Suspending or removing a member here only affects this workspace and does not modify their organization membership or global account. If a user is suspended at the organization level, their workspace access is revoked immediately and will not auto-restore upon rejoining.',
  ],
  'workspaces.members.searchPlaceholder': [
    '按姓名或邮箱搜索空间成员...',
    'Search members by name or email...',
  ],
  'workspaces.members.status.all': [
    '当前成员（正常/暂停）',
    'Current (Active & Suspended)',
  ],
  'workspaces.members.status.active': ['正常', 'Active'],
  'workspaces.members.status.suspended': ['已暂停', 'Suspended'],
  'workspaces.members.status.removed': ['已移除', 'Removed'],
  'workspaces.members.youBadge': ['我', 'You'],
  'workspaces.members.col.member': ['成员', 'Member'],
  'workspaces.members.col.role': ['空间角色', 'Role'],
  'workspaces.members.col.status': ['状态', 'Status'],
  'workspaces.members.col.joinedAt': ['加入时间', 'Joined'],
  'workspaces.members.col.actions': ['操作', 'Actions'],
  'workspaces.members.lastOwnerHint': [
    '最后一位活跃所有者受保护，请先新增其他所有者或转让所有权。',
    'Last active owner is protected. Assign another owner or transfer ownership first.',
  ],
  'workspaces.members.action.suspend': ['暂停', 'Suspend'],
  'workspaces.members.action.reactivate': ['重新激活', 'Reactivate'],
  'workspaces.members.action.remove': ['移除', 'Remove'],
  'workspaces.members.action.readd': ['重新加入', 'Re-add'],
  'workspaces.members.emptyTitle': [
    '暂无匹配的成员记录',
    'No matching members',
  ],
  'workspaces.members.emptyDesc': [
    '当前筛选条件下没有找到成员记录。',
    'No workspace members match the current filters.',
  ],
  'workspaces.members.errorLoad': [
    '加载空间成员失败',
    'Failed to load workspace members',
  ],

  // Add Member Dialog & Combobox
  'workspaces.addMember.title': ['添加空间成员', 'Add workspace member'],
  'workspaces.addMember.desc': [
    '选择组织成员并分配空间角色。',
    'Select organization members and assign a workspace role.',
  ],
  'workspaces.addMember.organization': ['按组织选择', 'Browse organization'],
  'workspaces.addMember.searchPerson': ['搜索单个成员', 'Search for a person'],
  'workspaces.addMember.organizationRoot': ['整个组织 · {name}', 'Entire organization · {name}'],
  'workspaces.addMember.organizationHint': [
    '勾选部门时会选中下级部门的可添加人员。展开可单独勾选人员。',
    'Selecting a department includes eligible people in its subdepartments. Expand it to select individuals.',
  ],
  'workspaces.addMember.unassigned': ['未分配部门', 'No department'],
  'workspaces.addMember.branchCount': ['{count} 人', '{count} people'],
  'workspaces.addMember.selectedCount': ['已选择 {count} 人', '{count} people selected'],
  'workspaces.addMember.clearSelection': ['清空选择', 'Clear selection'],
  'workspaces.addMember.expandBranch': ['展开 {name}', 'Expand {name}'],
  'workspaces.addMember.collapseBranch': ['收起 {name}', 'Collapse {name}'],
  'workspaces.addMember.loadingOrganization': ['正在加载组织机构', 'Loading organization'],
  'workspaces.addMember.organizationEmpty': ['当前组织暂无可批量添加的成员。', 'There are no eligible people to add in this organization.'],
  'workspaces.addMember.organizationError': ['加载组织机构失败。', 'Could not load the organization.'],
  'workspaces.addMember.batchSubmit': ['添加 {count} 人', 'Add {count} people'],
  'workspaces.addMember.batchSuccess': ['已添加 {added} 人。', 'Added {added} people.'],
  'workspaces.addMember.batchSkipped': [
    '已添加 {added} 人，跳过 {skipped} 人（已在空间或当前不可添加）。',
    'Added {added} people and skipped {skipped} people who already belong to the workspace or are no longer eligible.',
  ],
  'workspaces.addMember.userLabel': [
    '选择组织成员',
    'Select organization member',
  ],
  'workspaces.addMember.searchPlaceholder': [
    '输入姓名或邮箱搜索组织成员...',
    'Type name or email to search organization members...',
  ],
  'workspaces.addMember.noCandidates': [
    '未找到匹配的活跃组织成员',
    'No matching active organization members found',
  ],
  'workspaces.addMember.roleLabel': ['分配角色', 'Workspace role'],
  'workspaces.addMember.adminRoleNote': [
    '管理员可分配管理员、成员或只读成员角色；仅所有者可分配所有者角色。',
    'Admins can assign Admin, Member, or Viewer roles; only Owners can assign Owner.',
  ],
  'workspaces.addMember.ownerProtectedNote': [
    '该用户已是本空间所有者，管理员无权修改所有者角色。',
    'This user is already a workspace Owner. Admins cannot modify an Owner.',
  ],
  'workspaces.addMember.pill.active': [
    '已是活跃成员（{role}）',
    'Already active ({role})',
  ],
  'workspaces.addMember.pill.suspended': [
    '已暂停 — 提交将重新激活',
    'Suspended — will reactivate',
  ],
  'workspaces.addMember.pill.removed': [
    '曾被移除 — 提交将重新加入',
    'Previously removed — will re-add',
  ],
  'workspaces.addMember.submit': ['保存成员', 'Add / Update member'],
  'workspaces.addMember.submitting': ['提交中...', 'Saving...'],
  'workspaces.addMember.successToast': [
    '已更新成员“{name}”的空间角色。',
    'Updated workspace membership for "{name}".',
  ],

  // Member Action Confirmations
  'workspaces.memberConfirm.roleUpdated': [
    '已将“{name}”的角色更新为{role}。',
    'Updated role for "{name}" to {role}.',
  ],
  'workspaces.memberConfirm.selfDemoteTitle': [
    '确认降级自己的空间角色？',
    'Confirm self-demotion?',
  ],
  'workspaces.memberConfirm.selfDemoteDesc': [
    '您将把自己的角色从“{fromRole}”变更为“{toRole}”。变更立即生效，可能会减少您在此空间的管理权限。',
    'You are changing your own role from "{fromRole}" to "{toRole}". This takes effect immediately and may reduce your management permissions in this workspace.',
  ],
  'workspaces.memberConfirm.suspendTitle': [
    '暂停成员“{name}”？',
    'Suspend member "{name}"?',
  ],
  'workspaces.memberConfirm.suspendDesc': [
    '暂停后，该成员将无法访问本协作空间，直到由所有者或管理员重新激活。不会影响其组织成员资格。',
    'Suspending revokes access to this workspace until reactivated by an Owner or Admin. Their organization membership is unaffected.',
  ],
  'workspaces.memberConfirm.suspendSelfWarning': [
    '您正在暂停自己的空间成员资格，确认后您将立即失去本空间访问权。',
    'You are suspending your own membership. You will immediately lose access to this workspace.',
  ],
  'workspaces.memberConfirm.suspendSuccess': [
    '已暂停成员“{name}”。',
    'Suspended "{name}".',
  ],
  'workspaces.memberConfirm.reactivateTitle': [
    '重新激活成员“{name}”？',
    'Reactivate member "{name}"?',
  ],
  'workspaces.memberConfirm.reactivateDesc': [
    '重新激活后，该成员将恢复以“{role}”身份访问本协作空间。',
    'Reactivating restores access to this workspace with the "{role}" role.',
  ],
  'workspaces.memberConfirm.reactivateSuccess': [
    '已重新激活成员“{name}”。',
    'Reactivated "{name}".',
  ],
  'workspaces.memberConfirm.removeTitle': [
    '从协作空间移除“{name}”？',
    'Remove "{name}" from workspace?',
  ],
  'workspaces.memberConfirm.removeDesc': [
    '该操作将软移除此成员在本空间的成员资格，立即撤销访问权限；不会影响其组织账号，日后仍可重新添加。',
    'This soft-removes the member from this workspace and immediately revokes access. Their organization account is unaffected and they can be re-added later.',
  ],
  'workspaces.memberConfirm.removeSelfWarning': [
    '警告：您正在移除自己！确认后您将立即退出该协作空间，系统将清理该空间本地缓存并返回协作空间列表。',
    'Warning: You are removing yourself! You will immediately lose access, local workspace cache will be purged, and you will be redirected to Workspaces.',
  ],
  'workspaces.memberConfirm.removeSuccess': [
    '已移除成员“{name}”。',
    'Removed "{name}" from workspace.',
  ],

  // Transfer Ownership Dialog
  'workspaces.transfer.title': [
    '转让协作空间所有权',
    'Transfer workspace ownership',
  ],
  'workspaces.transfer.desc': [
    '选择一位当前空间的活跃成员作为新的所有者。',
    'Choose an active member of this workspace to become the new Owner.',
  ],
  'workspaces.transfer.targetLabel': ['选择新所有者', 'Select new Owner'],
  'workspaces.transfer.searchPlaceholder': [
    '搜索本空间的活跃成员...',
    'Search active workspace members...',
  ],
  'workspaces.transfer.noCandidates': [
    '没有其他可转让的活跃空间成员，请先添加成员。',
    'No other active workspace members available. Add a member first.',
  ],
  'workspaces.transfer.warningTitle': [
    '重要影响提示',
    'Important ownership transfer notice',
  ],
  'workspaces.transfer.warningDesc': [
    '转让完成后，所选成员将立即成为所有者，而您的空间角色将立即降级为管理员（Admin），且不再拥有转让所有权或管理其他所有者的权限。',
    'Immediately upon transfer, the selected member becomes Owner and your role will be demoted to Admin. You will no longer be able to transfer ownership or manage Owners.',
  ],
  'workspaces.transfer.confirmCheckbox': [
    '我已了解：确认转让后，我的角色将立即降级为管理员（Admin）',
    'I understand that my role will be demoted to Admin immediately',
  ],
  'workspaces.transfer.submit': ['确认转让所有权', 'Transfer ownership'],
  'workspaces.transfer.submitting': ['转让中...', 'Transferring...'],
  'workspaces.transfer.successToast': [
    '所有权已转让给“{name}”，您的角色已变更为管理员。',
    'Ownership transferred to "{name}". Your role is now Admin.',
  ],

  // W2.2 Error code messages
  'workspaces.error.SLUG_CONFLICT': [
    '当前组织下已存在相同的空间标识，请更换其他标识。',
    'A workspace with this slug already exists in your organization.',
  ],
  'workspaces.error.WORKSPACE_INACTIVE': [
    '该协作空间已归档，当前仅支持只读浏览。您的输入已保留，已刷新最新空间状态。',
    'This workspace is archived and read-only. Your draft was preserved and workspace state was refreshed.',
  ],
  'workspaces.error.LAST_OWNER_REQUIRED': [
    '协作空间必须至少保留一名活跃的所有者。请先添加其他所有者或执行所有权转让。',
    'A workspace must retain at least one active Owner. Assign another Owner or transfer ownership first.',
  ],
  'workspaces.error.WORKSPACE_MEMBER_NOT_FOUND': [
    '未找到该空间成员记录，列表已尝试刷新。',
    'Workspace member record was not found.',
  ],
  'workspaces.error.WORKSPACE_TRANSFER_SELF_NOT_ALLOWED': [
    '新所有者必须是与您不同的其他活跃空间成员。',
    'New owner must be a different active member of this workspace.',
  ],
  'workspaces.error.WORKSPACE_MEMBER_NOT_ACTIVE': [
    '目标用户必须是本协作空间的活跃成员才能接收所有权。',
    'Target user must be an active member of this workspace.',
  ],
  'workspaces.error.TARGET_TENANT_MEMBERSHIP_INACTIVE': [
    '目标用户在当前组织中没有活跃的组织成员资格，无法添加或转让。',
    'Target user does not have an active organization membership and cannot be added or promoted.',
  ],
  'workspaces.error.USER_FORBIDDEN': [
    '您当前的空间角色没有权限执行此操作。',
    'Your current workspace role does not have permission for this action.',
  ],
  'workspaces.error.CONTEXT_MISMATCH': [
    '请求的协作空间上下文与目标路径不一致，请刷新页面后重试。',
    'Workspace context header did not match the requested workspace. Please refresh and try again.',
  ],
  'workspaces.error.VALIDATION_ERROR': [
    '提交的参数不符合校验要求，请检查输入后重试。',
    'Submitted fields failed validation. Please review your input and try again.',
  ],
  'workspaces.error.NETWORK_ERROR': [
    '网络请求失败，请检查网络连接后重试。',
    'Network request failed. Check your connection and retry.',
  ],
  ...ORIGINAL_UI_MESSAGES,
  ...TENANT_CENTER_MESSAGES,
  ...RBAC_MESSAGES,
  ...MENUS_MESSAGES,
  ...CONFIGURATION_MESSAGES,
  ...FILES_MESSAGES,
  ...GATEWAY_MESSAGES,
  ...IDENTITY_MESSAGES,
  ...ITEMS_MESSAGES,
  ...LOGS_MESSAGES,
  ...MAIL_MESSAGES,
  ...NOTICES_MESSAGES,
  ...OAUTH2_MESSAGES,
  ...SMS_MESSAGES,
}

const LEGACY_TEXT_MAP: Record<string, string> = {
  Light: 'common.light',
  Dark: 'common.dark',
  System: 'common.system',
  Cancel: 'common.cancel',
  Continue: 'common.confirm',
  'Toggle theme': 'common.toggleTheme',
  'Show password': 'common.showPassword',
  'Hide password': 'common.hidePassword',
  'Skip to Main': 'common.skipToMain',
}

export function translate(
  keyOrText: string,
  target: Locale = currentLocale,
  params?: Record<string, string | number>
): string {
  const trimmed = keyOrText.trim()
  const mappedKey = MESSAGES[trimmed] ? trimmed : LEGACY_TEXT_MAP[trimmed]
  let resolved = mappedKey
    ? MESSAGES[mappedKey][target === 'en-US' ? 1 : 0]
    : keyOrText
  if (params) {
    resolved = resolved.replace(/\{(\w+)\}/g, (_, name: string) =>
      params[name] !== undefined ? String(params[name]) : `{${name}}`
    )
  }
  return resolved
}

export const t = translate

export function useI18n() {
  const locale = useLocale()
  return {
    locale,
    setLocale,
    t: (keyOrText: string, params?: Record<string, string | number>) =>
      translate(keyOrText, locale, params),
  }
}

export function useLocaleText() {
  const { t: translateText } = useI18n()
  return (text: string) => translateText(text)
}
