import { useSyncExternalStore } from 'react'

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
    (): Locale => 'zh-CN',
  )
}

type TranslationPair = readonly [zh: string, en: string]

export const MESSAGES: Record<string, TranslationPair> = {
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
  'auth.login.useTotpCode': ['改用 6 位验证码', 'Use 6-digit authenticator code'],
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
  'auth.slider.ready': ['向右拖动滑块完成拼图', 'Slide right to complete the puzzle'],
  'auth.slider.verifying': ['正在校验...', 'Verifying...'],
  'auth.slider.failed': ['拼图未对齐，正在刷新...', 'Puzzle did not align, refreshing...'],
  'auth.slider.expired': ['验证码已过期，请刷新重试。', 'Challenge expired. Please refresh.'],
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
  'auth.reset.subtitle': ['请输入您的新密码（8–128 位字符）。', 'Enter your new password (8–128 characters).'],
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
  'auth.register.disabledTitle': ['自助注册已关闭', 'Self-registration is disabled'],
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
  'auth.register.debugHint': ['本地调试验证码：{code}', 'Local debug code: {code}'],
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
  'shell.menuEmpty': ['当前账号暂无更多菜单权限', 'No additional menus assigned'],
  'shell.switchedTenant': ['已切换至组织：{name}', 'Switched organization to {name}'],
  'shell.switchedWorkspace': ['已切换至协作空间：{name}', 'Switched workspace to {name}'],
  'shell.tenantPartialError': [
    '已切换至新组织，但部分上下文数据刷新失败，请点击重试。',
    'Switched organization, but some context queries failed to refresh. Please retry.',
  ],

  // Manifest Banner
  'manifest.criticalTitle': ['前后端版本不兼容', 'Frontend / Backend Version Mismatch'],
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
  'workspace.recovery.accessRevokedTitle': ['无权访问此协作空间', 'Workspace access unavailable'],
  'workspace.recovery.accessRevokedDesc': [
    '您不再是该协作空间的活跃成员，或当前组织成员资格已停用。',
    'You are no longer an active member of this workspace, or your organization membership is inactive.',
  ],
  'workspace.recovery.unavailableTitle': ['协作空间不存在或不可访问', 'Workspace not found'],
  'workspace.recovery.unavailableDesc': [
    '该协作空间不存在、已被移除或不在当前所选组织下。',
    'This workspace does not exist or is not accessible in your current organization.',
  ],
  'workspace.recovery.inactiveTitle': ['协作空间已归档', 'Workspace is archived'],
  'workspace.recovery.inactiveDesc': [
    '该协作空间当前处于归档状态，无法执行所请求的操作。',
    'This workspace is archived and cannot perform the requested action.',
  ],
  'workspace.recovery.contextInvalidTitle': ['协作空间上下文无效', 'Invalid workspace context'],
  'workspace.recovery.contextInvalidDesc': [
    '请求中的协作空间标识无效或不匹配，请重新选择有效的协作空间。',
    'The requested workspace context is invalid or mismatched. Please select a valid workspace.',
  ],
  'workspace.recovery.unverifiedTitle': ['无法验证协作空间上下文', 'Unable to verify workspace'],
  'workspace.recovery.unverifiedDesc': [
    '由于网络或服务暂时异常，未能验证您对该协作空间的访问权限，请稍后重试。',
    'A network or server error prevented verifying access to this workspace. Please retry.',
  ],
  'workspace.recovery.chooseAnother': ['选择其他协作空间', 'Choose another workspace'],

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
  'profile.password.warningTitle': ['安全提示：将撤销全部活跃会话', 'Security notice: all active sessions will be revoked'],
  'profile.password.warningDesc': [
    '修改密码后，您在所有设备上的当前会话都会立即失效，并跳转回登录页重新认证。',
    'Changing your password immediately revokes all active sessions across devices and redirects you to sign in again.',
  ],
  'profile.password.current': ['当前密码', 'Current password'],
  'profile.password.new': ['新密码', 'New password'],
  'profile.password.confirm': ['确认新密码', 'Confirm new password'],
  'profile.password.submit': ['更新密码', 'Update password'],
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
  'profile.mfa.recoveryRemaining': ['剩余恢复码：{count} 个', 'Recovery codes remaining: {count}'],
  'profile.mfa.recoveryLow': [
    '您的恢复码剩余不足，请妥善保管并尽快重新配置。',
    'You are running low on recovery codes. Store them safely or reconfigure MFA soon.',
  ],
  'profile.mfa.recoveryEmpty': [
    '您的恢复码已全部用完，如丢失验证器设备请联系管理员重置 MFA。',
    'No recovery codes remaining. Contact an administrator if you lose your authenticator device.',
  ],
  'profile.mfa.setupTitle': ['配置双重身份验证 (TOTP)', 'Set up two-factor authentication'],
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
  'profile.mfa.step3Title': ['请立即保存您的恢复码', 'Save your recovery codes now'],
  'profile.mfa.step3Desc': [
    '以下 10 个一次性恢复码仅展示这一次。请复制或下载妥善保存。',
    'These 10 one-time recovery codes are shown only once. Copy or download them now.',
  ],
  'profile.mfa.copyAll': ['复制全部', 'Copy all'],
  'profile.mfa.downloadTxt': ['下载 .txt', 'Download .txt'],
  'profile.mfa.savedCheckbox': ['我已妥善保存这 10 个恢复码', 'I have securely saved my recovery codes'],
  'profile.mfa.disableTitle': ['停用双重身份验证', 'Disable two-factor authentication'],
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
  'dashboard.noWorkspaceTitle': ['尚未加入或选择协作空间', 'No workspace available'],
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
  'dashboard.chart.hourly': ['今日活动趋势（登录 / 操作）', 'Today Activity Trend (Logins / Operations)'],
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
  'items.empty': ['当前协作空间暂无业务条目。', 'No items in this workspace yet.'],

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
}

const LEGACY_TEXT_MAP: Record<string, string> = {
  Light: 'common.light',
  Dark: 'common.dark',
  System: 'common.system',
  'Toggle theme': 'common.toggleTheme',
  'Show password': 'common.showPassword',
  'Hide password': 'common.hidePassword',
  'Skip to Main': 'common.skipToMain',
}

export function translate(
  keyOrText: string,
  target: Locale = currentLocale,
  params?: Record<string, string | number>,
): string {
  const trimmed = keyOrText.trim()
  const mappedKey = MESSAGES[trimmed] ? trimmed : LEGACY_TEXT_MAP[trimmed]
  let resolved = mappedKey
    ? MESSAGES[mappedKey][target === 'en-US' ? 1 : 0]
    : keyOrText
  if (params) {
    resolved = resolved.replace(/\{(\w+)\}/g, (_, name: string) =>
      params[name] !== undefined ? String(params[name]) : `{${name}}`,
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
