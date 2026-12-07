export const FILES_MESSAGES: Record<string, readonly [zh: string, en: string]> =
  {
    'files.list.title': ['文件列表', 'File List'],
    'files.list.desc': [
      '查看当前租户已上传的文件，可复制下载链接或删除文件。',
      'View uploaded files for the current tenant, copy download links, or delete files.',
    ],
    'files.list.upload': ['上传文件', 'Upload file'],
    'files.list.searchPlaceholder': [
      '搜索文件名、类型或扩展名…',
      'Search name, type or extension…',
    ],
    'files.list.filterProvider': ['存储渠道', 'Storage'],
    'files.list.filterVisibility': ['可见性', 'Visibility'],
    'files.list.colName': ['文件名', 'Name'],
    'files.list.colSize': ['大小', 'Size'],
    'files.list.colType': ['类型', 'Type'],
    'files.list.colProvider': ['存储', 'Storage'],
    'files.list.colVisibility': ['可见性', 'Visibility'],
    'files.list.colUploader': ['上传人', 'Uploader'],
    'files.list.colCreated': ['上传时间', 'Uploaded'],
    'files.list.public': ['公开', 'Public'],
    'files.list.private': ['私有', 'Private'],
    'files.list.download': ['获取下载链接', 'Get download link'],
    'files.list.linkCopied': [
      '下载链接已复制到剪贴板',
      'Download link copied to clipboard',
    ],
    'files.list.deleted': ['文件“{name}”已删除', 'File "{name}" deleted'],
    'files.list.deleteTitle': ['删除文件 · {name}', 'Delete file · {name}'],
    'files.list.deleteDesc': [
      '删除后文件及其下载链接将立即失效。此操作不可撤销。',
      'The file and its download links will stop working immediately. This cannot be undone.',
    ],
    'files.list.readOnlyHint': [
      '你缺少管理文件所需的权限，当前为只读视图。',
      'You lack permission to manage files; this view is read-only.',
    ],

    'files.upload.title': ['上传文件', 'Upload File'],
    'files.upload.desc': [
      '单个文件大小上限为 {max} MB，允许的扩展名：{extensions}',
      'Each file may be up to {max} MB. Allowed extensions: {extensions}',
    ],
    'files.upload.selectFile': ['选择文件', 'Choose file'],
    'files.upload.noFile': ['尚未选择文件', 'No file selected'],
    'files.upload.isPublic': ['公开可访问', 'Publicly accessible'],
    'files.upload.isPublicHint': [
      '公开文件可通过链接直接访问；私有文件需要签名下载链接。',
      'Public files are directly accessible by link; private files need a signed download link.',
    ],
    'files.upload.success': ['文件“{name}”上传成功', 'File "{name}" uploaded'],
    'files.upload.readOnlyHint': [
      '你缺少上传文件所需的权限。',
      'You lack permission to upload files.',
    ],

    'files.channels.title': ['存储渠道', 'Storage Channels'],
    'files.channels.desc': [
      '管理本地或 S3 兼容对象存储渠道。密钥在保存后脱敏显示，留空表示不修改。',
      'Manage local or S3-compatible storage channels. Secrets are masked after saving; leave blank to keep unchanged.',
    ],
    'files.channels.create': ['新增渠道', 'New channel'],
    'files.channels.searchPlaceholder': [
      '搜索渠道名称或编码…',
      'Search channel name or code…',
    ],
    'files.channels.colName': ['名称', 'Name'],
    'files.channels.colCode': ['编码', 'Code'],
    'files.channels.colProvider': ['类型', 'Provider'],
    'files.channels.colBucket': ['Bucket', 'Bucket'],
    'files.channels.colDefault': ['默认', 'Default'],
    'files.channels.colStatus': ['状态', 'Status'],
    'files.channels.badgeDefault': ['默认', 'Default'],
    'files.channels.test': ['连通性测试', 'Test connection'],
    'files.channels.testOk': [
      '渠道“{name}”连通性正常',
      'Channel "{name}" is reachable',
    ],
    'files.channels.createTitle': ['新增存储渠道', 'Create Storage Channel'],
    'files.channels.editTitle': [
      '编辑存储渠道 · {name}',
      'Edit storage channel · {name}',
    ],
    'files.channels.form.name': ['名称', 'Name'],
    'files.channels.form.code': ['编码', 'Code'],
    'files.channels.form.codePlaceholder': ['如 oss-main', 'e.g. oss-main'],
    'files.channels.form.provider': ['存储类型', 'Provider'],
    'files.channels.form.provider.local': ['本地磁盘', 'Local disk'],
    'files.channels.form.provider.s3': [
      'S3 兼容对象存储',
      'S3-compatible object storage',
    ],
    'files.channels.form.endpoint': ['Endpoint URL', 'Endpoint URL'],
    'files.channels.form.region': ['Region', 'Region'],
    'files.channels.form.bucket': ['Bucket', 'Bucket'],
    'files.channels.form.accessKey': ['Access Key ID', 'Access Key ID'],
    'files.channels.form.secretKey': ['Secret Access Key', 'Secret Access Key'],
    'files.channels.form.secretKeyPlaceholder': [
      '留空表示不修改（已保存的密钥不会回显）',
      'Leave blank to keep unchanged (saved secret is not echoed)',
    ],
    'files.channels.form.objectPrefix': ['对象前缀', 'Object prefix'],
    'files.channels.form.addressingStyle': ['寻址方式', 'Addressing style'],
    'files.channels.form.autoCreateBucket': [
      '自动创建 Bucket',
      'Auto-create bucket',
    ],
    'files.channels.form.isDefault': ['设为默认渠道', 'Set as default channel'],
    'files.channels.form.isActive': ['启用', 'Active'],
    'files.channels.form.remark': ['备注', 'Remark'],
    'files.channels.form.s3FieldsHint': [
      '以下字段仅 S3 渠道需要填写。',
      'These fields are only required for S3 channels.',
    ],
    'files.channels.created': [
      '渠道“{name}”已创建',
      'Channel "{name}" created',
    ],
    'files.channels.updated': [
      '渠道“{name}”已更新',
      'Channel "{name}" updated',
    ],
    'files.channels.deleted': [
      '渠道“{name}”已删除',
      'Channel "{name}" deleted',
    ],
    'files.channels.deleteTitle': [
      '删除存储渠道 · {name}',
      'Delete storage channel · {name}',
    ],
    'files.channels.deleteDesc': [
      '默认渠道不能删除，请先将其他渠道设为默认。此操作不可撤销。',
      'The default channel cannot be deleted; set another channel as default first. This cannot be undone.',
    ],
    'files.channels.readOnlyHint': [
      '你缺少管理存储渠道所需的权限，当前为只读视图。',
      'You lack permission to manage storage channels; this view is read-only.',
    ],

    'files.config.title': ['上传配置', 'Upload Configuration'],
    'files.config.desc': [
      '设置文件上传大小上限、允许的扩展名与默认可见性。',
      'Set the upload size limit, allowed extensions, and default visibility.',
    ],
    'files.config.maxSize': ['单文件大小上限（MB）', 'Max file size (MB)'],
    'files.config.allowedExtensions': [
      '允许的扩展名（逗号分隔）',
      'Allowed extensions (comma-separated)',
    ],
    'files.config.allowedExtensionsHint': [
      '例如：jpg,png,pdf,docx。留空表示不限制扩展名。',
      'Example: jpg,png,pdf,docx. Leave empty to allow all extensions.',
    ],
    'files.config.defaultPublic': ['默认公开', 'Public by default'],
    'files.config.defaultPublicHint': [
      '开启后，新上传的文件默认公开可访问。',
      'When enabled, newly uploaded files are public by default.',
    ],
    'files.config.presignExpire': [
      '签名链接有效期（秒）',
      'Signed link expiry (seconds)',
    ],
    'files.config.presignExpireHint': [
      '范围 60–86400 秒。',
      'Range: 60–86400 seconds.',
    ],
    'files.config.currentChannel': ['当前默认渠道', 'Current default channel'],
    'files.config.noChannel': [
      '尚未配置存储渠道',
      'No storage channel configured',
    ],
    'files.config.saved': ['上传配置已保存', 'Upload configuration saved'],
    'files.config.readOnlyHint': [
      '你缺少修改上传配置所需的权限，当前为只读视图。',
      'You lack permission to update upload configuration; this view is read-only.',
    ],

    'files.error.generic': [
      '操作失败，请稍后重试。',
      'Operation failed. Please try again.',
    ],
    'files.error.forbidden': [
      '你没有执行此操作的权限。',
      'You do not have permission to do this.',
    ],
    'files.error.notFound': [
      '记录不存在或已被删除。',
      'Record not found or already deleted.',
    ],
    'files.error.channelCodeConflict': [
      '该渠道编码已存在。',
      'This channel code already exists.',
    ],
    'files.error.defaultChannel': [
      '默认渠道不能删除。',
      'The default channel cannot be deleted.',
    ],
    'files.error.extensionNotAllowed': [
      '该文件类型不允许上传。',
      'This file type is not allowed.',
    ],
    'files.error.fileTooLarge': [
      '文件大小超出上限。',
      'The file exceeds the size limit.',
    ],
    'files.error.maxSizeRange': [
      '大小上限必须是 1–1024 之间的整数。',
      'Max size must be an integer between 1 and 1024.',
    ],
    'files.error.expireRange': [
      '有效期必须是 60–86400 之间的整数。',
      'Expiry must be an integer between 60 and 86400.',
    ],
    'files.error.extensionsRequired': [
      '请至少填写一个允许的扩展名。',
      'Provide at least one allowed extension.',
    ],
    'files.error.nameRequired': ['请填写名称。', 'Name is required.'],
    'files.error.codeRequired': ['请填写编码。', 'Code is required.'],
  }
