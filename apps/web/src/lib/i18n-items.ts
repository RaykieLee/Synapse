export const ITEMS_MESSAGES: Record<string, readonly [zh: string, en: string]> =
  {
    'items.desc': [
      '在当前协作空间中管理业务条目，支持新建、编辑、删除与 CSV 导入导出。',
      'Manage business items in the active workspace with create, edit, delete, and CSV import/export.',
    ],
    'items.create': ['新建条目', 'New item'],
    'items.searchPlaceholder': [
      '搜索标题或描述…',
      'Search title or description…',
    ],
    'items.colTitle': ['标题', 'Title'],
    'items.colDescription': ['描述', 'Description'],
    'items.colOwner': ['创建人', 'Owner'],
    'items.colUpdated': ['更新时间', 'Updated'],
    'items.createTitle': ['新建条目', 'Create Item'],
    'items.editTitle': ['编辑条目', 'Edit Item'],
    'items.form.title': ['标题', 'Title'],
    'items.form.description': ['描述', 'Description'],
    'items.created': ['条目“{name}”已创建', 'Item "{name}" created'],
    'items.updated': ['条目“{name}”已更新', 'Item "{name}" updated'],
    'items.deleted': ['条目“{name}”已删除', 'Item "{name}" deleted'],
    'items.deleteTitle': ['删除条目 · {name}', 'Delete item · {name}'],
    'items.deleteDesc': ['此操作不可撤销。', 'This cannot be undone.'],
    'items.export': ['导出 CSV', 'Export CSV'],
    'items.import': ['导入 CSV', 'Import CSV'],
    'items.importTitle': ['导入 CSV', 'Import CSV'],
    'items.importDesc': [
      '上传 UTF-8 编码的 CSV 文件，必须包含 title 列，可选 description 列。',
      'Upload a UTF-8 CSV file with a required title column and optional description column.',
    ],
    'items.importTemplate': ['下载导入模板', 'Download template'],
    'items.importResult': [
      '导入完成：成功 {success} 条，失败 {failed} 条',
      'Import finished: {success} succeeded, {failed} failed',
    ],
    'items.importNoFile': ['请选择 CSV 文件。', 'Choose a CSV file.'],
    'items.importErrors': ['失败明细', 'Failure details'],
    'items.importRow': ['第 {row} 行', 'Row {row}'],
    'items.readOnlyHint': [
      '当前空间已归档或你缺少写权限，无法创建、编辑或删除条目。',
      'This workspace is archived or you lack write permission; items are read-only.',
    ],
    'items.error.generic': [
      '操作失败，请稍后重试。',
      'Operation failed. Please try again.',
    ],
    'items.error.forbidden': [
      '你没有执行此操作的权限。',
      'You do not have permission to do this.',
    ],
    'items.error.notFound': [
      '条目不存在或已被删除。',
      'Item not found or already deleted.',
    ],
    'items.error.invalidCsv': [
      'CSV 文件格式不正确，请使用 UTF-8 编码并包含 title 列。',
      'Invalid CSV file. Use UTF-8 encoding and include a title column.',
    ],
    'items.error.titleRequired': ['请填写标题。', 'Title is required.'],
  }
