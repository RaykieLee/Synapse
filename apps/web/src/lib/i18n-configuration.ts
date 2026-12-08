export const CONFIGURATION_MESSAGES: Record<
  string,
  readonly [zh: string, en: string]
> = {
  'configuration.loginRoute.title': ['登录与首页', 'Sign in and landing page'],
  'configuration.loginRoute.description': [
    '设置登录后默认页面和 OIDC 连接。安全的站内回跳链接仍优先使用。',
    'Choose the post sign in landing page and OIDC connection. Safe in app return links take priority.',
  ],
  'configuration.loginRoute.connection': [
    '默认 OIDC 连接',
    'Default OIDC connection',
  ],
  'configuration.loginRoute.connectionPlaceholder': [
    '选择登录连接',
    'Choose a sign in connection',
  ],
  'configuration.loginRoute.connectionAutomatic': [
    '自动选择唯一可用连接',
    'Automatically use the only available connection',
  ],
  'configuration.loginRoute.connectionFailed': [
    '无法读取 OIDC 连接，请稍后重试。',
    'Could not load OIDC connections. Try again later.',
  ],
  'configuration.loginRoute.connectionEmpty': [
    '当前没有可用的 OIDC 登录连接。',
    'No OIDC sign in connections are available.',
  ],
  'configuration.loginRoute.landingPage': [
    '登录后的默认页面',
    'Default page after sign in',
  ],
  'configuration.loginRoute.landingPlaceholder': [
    '选择登录后的默认页面',
    'Choose the page to open after sign in',
  ],
  'configuration.loginRoute.platformDashboard': [
    '平台仪表盘',
    'Platform dashboard',
  ],
  'configuration.loginRoute.landingUnavailable': [
    '当前默认空间不可用，请改选一个有权访问的空间页面。',
    'The selected workspace is unavailable. Choose a page in a workspace you can access.',
  ],
  'configuration.loginRoute.autoRedirect': [
    '自动跳转 OIDC 登录',
    'Automatically redirect to OIDC sign in',
  ],
  'configuration.loginRoute.autoRedirectDescription': [
    '设置默认连接后，访问登录页会直接跳转身份认证。',
    'When a default connection is set, opening the sign in page goes directly to identity authentication.',
  ],
  'configuration.loginRoute.saveSuccess': [
    '登录与首页设置已保存',
    'Sign in and landing page settings saved',
  ],
  'configuration.loginRoute.uninitialized': [
    '登录配置尚未初始化。请重新部署 API 后刷新本页。',
    'Sign in settings are not initialized. Redeploy the API and reload this page.',
  ],
  'configuration.loginRoute.connectionCount': [
    '可用 OIDC 连接：{count} 个；可访问工作空间：{workspaces} 个。',
    'Available OIDC connections: {count}; accessible workspaces: {workspaces}.',
  ],
  'configuration.loginRoute.save': [
    '保存登录与首页设置',
    'Save sign in and landing page settings',
  ],
  'configuration.dictionaries.title': ['数据字典', 'Data Dictionaries'],
  'configuration.dictionaries.desc': [
    '维护租户级字典类型及其键值项，供表单与业务模块统一引用。',
    'Manage tenant dictionary types and items for consistent use across forms and modules.',
  ],
  'configuration.dictionaries.createType': [
    '新增字典类型',
    'New dictionary type',
  ],
  'configuration.dictionaries.createItem': [
    '新增字典项',
    'New dictionary item',
  ],
  'configuration.dictionaries.typeSearchPlaceholder': [
    '搜索字典类型…',
    'Search dictionary types…',
  ],
  'configuration.dictionaries.itemSearchPlaceholder': [
    '搜索标签或键值…',
    'Search label or value…',
  ],
  'configuration.dictionaries.colLabel': ['标签', 'Label'],
  'configuration.dictionaries.colValue': ['键值', 'Value'],
  'configuration.dictionaries.colColor': ['颜色', 'Color'],
  'configuration.dictionaries.colSort': ['排序', 'Sort'],
  'configuration.dictionaries.colStatus': ['状态', 'Status'],
  'configuration.dictionaries.colExtra': ['扩展数据', 'Extra data'],
  'configuration.dictionaries.noTypeSelected': [
    '请选择左侧字典类型查看字典项',
    'Select a dictionary type to view its items',
  ],
  'configuration.dictionaries.noTypes': [
    '尚未创建字典类型',
    'No dictionary types yet',
  ],
  'configuration.dictionaries.itemCount': ['{count} 项', '{count} items'],
  'configuration.dictionaries.createTypeTitle': [
    '新增字典类型',
    'Create Dictionary Type',
  ],
  'configuration.dictionaries.editTypeTitle': [
    '编辑字典类型',
    'Edit Dictionary Type',
  ],
  'configuration.dictionaries.createItemTitle': [
    '新增字典项',
    'Create Dictionary Item',
  ],
  'configuration.dictionaries.editItemTitle': [
    '编辑字典项',
    'Edit Dictionary Item',
  ],
  'configuration.dictionaries.form.typeCode': ['类型编码', 'Type code'],
  'configuration.dictionaries.form.typeCodePlaceholder': [
    '如 order_status',
    'e.g. order_status',
  ],
  'configuration.dictionaries.form.typeName': ['类型名称', 'Type name'],
  'configuration.dictionaries.form.typeDesc': ['说明', 'Description'],
  'configuration.dictionaries.form.itemLabel': ['标签', 'Label'],
  'configuration.dictionaries.form.itemValue': ['键值', 'Value'],
  'configuration.dictionaries.form.itemColor': [
    '颜色 / 样式标签',
    'Color / style tag',
  ],
  'configuration.dictionaries.form.itemColorPlaceholder': [
    '如 success 或 #16a34a',
    'e.g. success or #16a34a',
  ],
  'configuration.dictionaries.form.itemExtra': [
    '扩展数据（JSON 或文本）',
    'Extra data (JSON or text)',
  ],
  'configuration.dictionaries.form.sort': ['排序', 'Sort'],
  'configuration.dictionaries.form.isActive': ['启用', 'Active'],
  'configuration.dictionaries.form.parentType': [
    '所属字典类型',
    'Dictionary type',
  ],
  'configuration.dictionaries.typeCreated': [
    '字典类型“{name}”已创建',
    'Dictionary type "{name}" created',
  ],
  'configuration.dictionaries.typeUpdated': [
    '字典类型“{name}”已更新',
    'Dictionary type "{name}" updated',
  ],
  'configuration.dictionaries.typeDeleted': [
    '字典类型“{name}”已删除',
    'Dictionary type "{name}" deleted',
  ],
  'configuration.dictionaries.itemCreated': [
    '字典项“{name}”已创建',
    'Dictionary item "{name}" created',
  ],
  'configuration.dictionaries.itemUpdated': [
    '字典项“{name}”已更新',
    'Dictionary item "{name}" updated',
  ],
  'configuration.dictionaries.itemDeleted': [
    '字典项“{name}”已删除',
    'Dictionary item "{name}" deleted',
  ],
  'configuration.dictionaries.deleteTypeTitle': [
    '删除字典类型 · {name}',
    'Delete dictionary type · {name}',
  ],
  'configuration.dictionaries.deleteTypeDesc': [
    '仅当该类型下没有任何字典项时可删除。此操作不可撤销。',
    'Can only be deleted when no dictionary items belong to it. This cannot be undone.',
  ],
  'configuration.dictionaries.deleteItemTitle': [
    '删除字典项 · {name}',
    'Delete dictionary item · {name}',
  ],
  'configuration.dictionaries.deleteItemDesc': [
    '此操作不可撤销。',
    'This cannot be undone.',
  ],
  'configuration.dictionaries.typeHasItems': [
    '该类型下仍有字典项，无法删除。请先清空其字典项。',
    'This type still has items and cannot be deleted. Remove its items first.',
  ],
  'configuration.dictionaries.readOnlyHint': [
    '你缺少管理数据字典所需的权限，当前为只读视图。',
    'You lack permission to manage dictionaries; this view is read-only.',
  ],

  'configuration.settings.title': ['系统参数配置', 'System Settings'],
  'configuration.settings.desc': [
    '查看并编辑当前租户的系统参数。内置参数受保护，敏感参数的值已脱敏。',
    'View and edit system settings for the current tenant. Built-in settings are protected and sensitive values are masked.',
  ],
  'configuration.settings.searchPlaceholder': [
    '搜索参数键或名称…',
    'Search key or name…',
  ],
  'configuration.settings.filterGroup': ['分组', 'Group'],
  'configuration.settings.colKey': ['参数键', 'Key'],
  'configuration.settings.colName': ['名称', 'Name'],
  'configuration.settings.colValue': ['当前值', 'Value'],
  'configuration.settings.colType': ['类型', 'Type'],
  'configuration.settings.colGroup': ['分组', 'Group'],
  'configuration.settings.colUpdated': ['更新时间', 'Updated'],
  'configuration.settings.badgeSystem': ['内置', 'Built-in'],
  'configuration.settings.badgePublic': ['公开', 'Public'],
  'configuration.settings.badgeSensitive': ['敏感', 'Sensitive'],
  'configuration.settings.systemLockHint': [
    '内置参数由系统维护，仅允许修改值，不允许更改类型、分组或删除。',
    'Built-in settings are system-managed: only the value can be edited; type, group and deletion are locked.',
  ],
  'configuration.settings.sensitiveHint': [
    '该参数可能包含凭据，列表中的值已脱敏；编辑时留空表示不修改。',
    'This setting may contain credentials. Its value is masked; leave blank while editing to keep it unchanged.',
  ],
  'configuration.settings.editTitle': [
    '编辑参数 · {key}',
    'Edit setting · {key}',
  ],
  'configuration.settings.form.name': ['名称', 'Name'],
  'configuration.settings.form.value': ['参数值', 'Value'],
  'configuration.settings.form.valueType': ['值类型', 'Value type'],
  'configuration.settings.form.group': ['分组', 'Group'],
  'configuration.settings.form.description': ['说明', 'Description'],
  'configuration.settings.form.isPublic': [
    '允许匿名读取（公开参数）',
    'Publicly readable',
  ],
  'configuration.settings.form.isPublicHint': [
    '公开参数可被未登录用户通过 /settings/public 读取，请勿勾选包含敏感信息的参数。',
    'Public settings are readable by anonymous users via /settings/public. Do not enable for sensitive data.',
  ],
  'configuration.settings.updated': [
    '参数“{key}”已更新',
    'Setting "{key}" updated',
  ],
  'configuration.settings.readOnlyHint': [
    '你缺少修改系统参数的权限，当前为只读视图。',
    'You lack permission to update settings; this view is read-only.',
  ],
  'configuration.settings.valueType.string': ['字符串', 'String'],
  'configuration.settings.valueType.number': ['数字', 'Number'],
  'configuration.settings.valueType.boolean': ['布尔', 'Boolean'],
  'configuration.settings.valueType.json': ['JSON', 'JSON'],
  'configuration.settings.emptyValueHint': ['（空）', '(empty)'],

  'configuration.error.generic': [
    '操作失败，请稍后重试。',
    'Operation failed. Please try again.',
  ],
  'configuration.error.forbidden': [
    '你没有执行此操作的权限。',
    'You do not have permission to do this.',
  ],
  'configuration.error.notFound': [
    '记录不存在或已被删除。',
    'Record not found or already deleted.',
  ],
  'configuration.error.typeCodeConflict': [
    '该类型编码在当前租户下已存在。',
    'This type code already exists in the current tenant.',
  ],
  'configuration.error.itemValueConflict': [
    '该键值在同一字典类型下已存在。',
    'This value already exists in the same dictionary type.',
  ],
  'configuration.error.typeHasItems': [
    '该类型下仍有字典项，无法删除。',
    'This type still has items and cannot be deleted.',
  ],
  'configuration.error.valueInvalidJson': [
    '参数值不是合法的 JSON。',
    'The value is not valid JSON.',
  ],
  'configuration.error.valueInvalidNumber': [
    '参数值必须是数字。',
    'The value must be a number.',
  ],
  'configuration.error.valueInvalidBoolean': [
    '参数值必须是 true 或 false。',
    'The value must be true or false.',
  ],
  'configuration.error.nameRequired': ['请填写名称。', 'Name is required.'],
}
