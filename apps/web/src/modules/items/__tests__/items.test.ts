import {
  formatImportSummary,
  validateItemDraft,
} from '@/modules/items/views/item-helpers'
import { describe, expect, it } from 'vitest'

describe('item-helpers', () => {
  it('validates item drafts', () => {
    expect(validateItemDraft({ title: 'Demo' })).toBeNull()
    expect(validateItemDraft({ title: '   ' })).toBe('TITLE_REQUIRED')
  })

  it('summarizes import results', () => {
    expect(
      formatImportSummary({
        errors: [{ row: 3, error: 'title is required' }],
        failed: 1,
        success: 9,
        total: 10,
      })
    ).toBe('9/10 imported (1 failed)')
  })
})
