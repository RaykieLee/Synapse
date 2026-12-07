export const OAUTH2_MESSAGES: Record<
  string,
  readonly [zh: string, en: string]
> = {
  'oauth2.clients.title': ['OAuth2 客户端', 'OAuth2 Clients'],
  'oauth2.clients.desc': [
    '管理 OAuth2 协议客户端，用于外部系统接入授权码、刷新令牌等流程。',
    'Manage OAuth2 protocol clients for external systems using authorization code and refresh token flows.',
  ],
  'oauth2.clients.create': ['新增客户端', 'New client'],
  'oauth2.clients.searchPlaceholder': [
    '搜索 client_id 或名称…',
    'Search client_id or name…',
  ],
  'oauth2.clients.colClientId': ['Client ID', 'Client ID'],
  'oauth2.clients.colName': ['名称', 'Name'],
  'oauth2.clients.colGrantTypes': ['授权类型', 'Grant types'],
  'oauth2.clients.colScopes': ['Scopes', 'Scopes'],
  'oauth2.clients.colRedirectUris': ['回调地址', 'Redirect URIs'],
  'oauth2.clients.colStatus': ['状态', 'Status'],
  'oauth2.clients.colUpdated': ['更新时间', 'Updated'],
  'oauth2.clients.createTitle': ['新增 OAuth2 客户端', 'Create OAuth2 Client'],
  'oauth2.clients.editTitle': [
    '编辑 OAuth2 客户端 · {name}',
    'Edit OAuth2 client · {name}',
  ],
  'oauth2.clients.form.clientId': ['Client ID', 'Client ID'],
  'oauth2.clients.form.clientSecret': ['Client Secret', 'Client Secret'],
  'oauth2.clients.form.clientSecretPlaceholder': [
    '留空表示不修改（已保存的密钥不会回显）',
    'Leave blank to keep unchanged (saved secret is not echoed)',
  ],
  'oauth2.clients.form.name': ['名称', 'Name'],
  'oauth2.clients.form.logo': ['Logo URL', 'Logo URL'],
  'oauth2.clients.form.description': ['描述', 'Description'],
  'oauth2.clients.form.accessTokenTtl': [
    'Access Token 有效期（秒）',
    'Access token TTL (seconds)',
  ],
  'oauth2.clients.form.refreshTokenTtl': [
    'Refresh Token 有效期（秒）',
    'Refresh token TTL (seconds)',
  ],
  'oauth2.clients.form.grantTypes': [
    '授权类型（逗号分隔）',
    'Grant types (comma-separated)',
  ],
  'oauth2.clients.form.scopes': [
    'Scopes（逗号分隔）',
    'Scopes (comma-separated)',
  ],
  'oauth2.clients.form.autoApproveScopes': [
    '自动批准的 Scopes',
    'Auto-approved scopes',
  ],
  'oauth2.clients.form.redirectUris': [
    '回调地址（每行一个）',
    'Redirect URIs (one per line)',
  ],
  'oauth2.clients.form.authorities': ['Authorities', 'Authorities'],
  'oauth2.clients.form.resourceIds': ['Resource IDs', 'Resource IDs'],
  'oauth2.clients.form.additionalInfo': [
    '附加信息（JSON 或文本）',
    'Additional information (JSON or text)',
  ],
  'oauth2.clients.form.isActive': ['启用', 'Active'],
  'oauth2.clients.created': ['客户端“{name}”已创建', 'Client "{name}" created'],
  'oauth2.clients.updated': ['客户端“{name}”已更新', 'Client "{name}" updated'],
  'oauth2.clients.deleted': ['客户端“{name}”已删除', 'Client "{name}" deleted'],
  'oauth2.clients.deleteTitle': [
    '删除 OAuth2 客户端 · {name}',
    'Delete OAuth2 client · {name}',
  ],
  'oauth2.clients.deleteDesc': [
    '删除后该客户端已签发的令牌将失效。此操作不可撤销。',
    'All tokens issued to this client become invalid. This cannot be undone.',
  ],
  'oauth2.clients.readOnlyHint': [
    '你缺少管理 OAuth2 客户端所需的权限，当前为只读视图。',
    'You lack permission to manage OAuth2 clients; this view is read-only.',
  ],

  'oauth2.tokens.title': ['OAuth2 令牌', 'OAuth2 Tokens'],
  'oauth2.tokens.desc': [
    '查看当前租户已签发的访问令牌，并可吊销指定令牌。',
    'View issued access tokens for the current tenant and revoke specific tokens.',
  ],
  'oauth2.tokens.searchPlaceholder': [
    '搜索用户邮箱或 client_id…',
    'Search user email or client_id…',
  ],
  'oauth2.tokens.colUser': ['用户', 'User'],
  'oauth2.tokens.colClient': ['客户端', 'Client'],
  'oauth2.tokens.colScopes': ['Scopes', 'Scopes'],
  'oauth2.tokens.colAccessToken': ['Access Token', 'Access Token'],
  'oauth2.tokens.colExpires': ['过期时间', 'Expires'],
  'oauth2.tokens.colCreated': ['创建时间', 'Created'],
  'oauth2.tokens.colStatus': ['状态', 'Status'],
  'oauth2.tokens.active': ['有效', 'Active'],
  'oauth2.tokens.revoked': ['已吊销', 'Revoked'],
  'oauth2.tokens.expired': ['已过期', 'Expired'],
  'oauth2.tokens.revoke': ['吊销', 'Revoke'],
  'oauth2.tokens.revokedToast': ['令牌已吊销', 'Token revoked'],
  'oauth2.tokens.readOnlyHint': [
    '你缺少吊销令牌所需的权限，当前为只读视图。',
    'You lack permission to revoke tokens; this view is read-only.',
  ],

  'oauth2.error.generic': [
    '操作失败，请稍后重试。',
    'Operation failed. Please try again.',
  ],
  'oauth2.error.forbidden': [
    '你没有执行此操作的权限。',
    'You do not have permission to do this.',
  ],
  'oauth2.error.notFound': [
    '记录不存在或已被删除。',
    'Record not found or already deleted.',
  ],
  'oauth2.error.conflict': [
    'Client ID 已存在。',
    'This Client ID already exists.',
  ],
  'oauth2.error.redirectUriInvalid': [
    '回调地址格式不合法，每行需为一个完整 URI。',
    'Invalid redirect URI. Provide one complete URI per line.',
  ],
  'oauth2.error.clientIdRequired': [
    '请填写 Client ID。',
    'Client ID is required.',
  ],
  'oauth2.error.nameRequired': ['请填写名称。', 'Name is required.'],
  'oauth2.error.redirectUriRequired': [
    '请至少填写一个回调地址。',
    'Provide at least one redirect URI.',
  ],
  'oauth2.error.passwordInvalid': [
    '当前管理员密码错误或未填写。',
    'Current password is required or incorrect.',
  ],
}
