import {
  formatDuration,
  formatLogDateTime,
  isLogMethod,
  methodTone,
  parseLoginLogsSearch,
  parseOperationLogsSearch,
  statusCodeTone,
} from '@/modules/platform/logs/log-helpers'
import { describe, expect, it } from 'vitest'

describe('log-helpers', () => {
  it('parses login log search params', () => {
    expect(
      parseLoginLogsSearch({
        keyword: ' fail ',
        status: 'failure',
        created_from: '2026-12-01T00:00:00',
      })
    ).toEqual({
      keyword: 'fail',
      status: 'failure',
      created_from: '2026-12-01T00:00:00',
    })
    expect(parseLoginLogsSearch({ status: '', keyword: '   ' })).toEqual({})
  })

  it('parses operation log search params and rejects invalid methods', () => {
    expect(
      parseOperationLogsSearch({
        keyword: 'users',
        method: 'DELETE',
        status_code: 500,
      })
    ).toEqual({ keyword: 'users', method: 'DELETE', status_code: 500 })
    expect(
      parseOperationLogsSearch({ method: 'FETCH', status_code: '500' })
    ).toEqual({})
    expect(isLogMethod('GET')).toBe(true)
    expect(isLogMethod('TRACE')).toBe(false)
  })

  it('formats durations and status tones', () => {
    expect(formatDuration(0)).toBe('0 ms')
    expect(formatDuration(250)).toBe('250 ms')
    expect(formatDuration(1500)).toBe('1.50 s')
    expect(formatDuration(null)).toBe('—')
    expect(statusCodeTone(200)).toBe('success')
    expect(statusCodeTone(404)).toBe('warning')
    expect(statusCodeTone(500)).toBe('danger')
    expect(statusCodeTone(null)).toBe('neutral')
    expect(methodTone('GET')).toContain('sky')
    expect(methodTone('DELETE')).toContain('rose')
    expect(methodTone('unknown')).toBe('')
  })

  it('formats log dates with fallback', () => {
    expect(formatLogDateTime(null)).toBe('—')
    expect(formatLogDateTime('not-a-date')).toBe('not-a-date')
    expect(typeof formatLogDateTime('2026-12-07T10:00:00Z')).toBe('string')
  })
})
