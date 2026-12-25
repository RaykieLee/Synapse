import {
  extractTemplateVariables,
  isNoticeStatus,
  noticeStatusTone,
  parseNoticesSearch,
  renderTemplate,
} from '@/modules/platform/notices/notice-helpers'
import { describe, expect, it } from 'vitest'

describe('notice-helpers', () => {
  it('parses notices search params', () => {
    expect(
      parseNoticesSearch({ keyword: ' update ', status: 'published' })
    ).toEqual({ keyword: 'update', status: 'published' })
    expect(parseNoticesSearch({ keyword: '', status: '  ' })).toEqual({})
  })

  it('validates notice statuses', () => {
    expect(isNoticeStatus('draft')).toBe(true)
    expect(isNoticeStatus('published')).toBe(true)
    expect(isNoticeStatus('archived')).toBe(false)
    expect(noticeStatusTone('published')).toContain('emerald')
    expect(noticeStatusTone('withdrawn')).toContain('amber')
  })

  it('extracts template variables in order without duplicates', () => {
    expect(
      extractTemplateVariables(
        'Hi {{name}}, your order {{order.id}} is {{ name }}'
      )
    ).toEqual(['name', 'order.id'])
    expect(extractTemplateVariables('no variables')).toEqual([])
  })

  it('renders templates and keeps unknown variables intact', () => {
    expect(renderTemplate('Hi {{name}}, code={{code}}', { name: 'Ada' })).toBe(
      'Hi Ada, code={{code}}'
    )
  })
})
