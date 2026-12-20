import { describe, expect, it } from 'vitest'
import { ACTIVE_M2_PAGES } from '../agent-pages-nav'
import {
  clampKnowledgeTopK,
  formatPlatformFileSize,
  resolveSignedDownloadUrl,
} from '../api/knowledge'
import { isAuditDateRangeValid } from '../mcp-page'
import {
  isValidScheduleInterval,
  SCHEDULE_INTERVAL_PRESETS,
} from '../schedules-page'
import { DEFERRED_AGENT_FEATURES } from '../unsupported-notice'

describe('M2 and M2.5 navigation, governance, and knowledge helper contracts', () => {
  it('exposes /knowledge, /sop, and /channel and keeps voice profiles deferred', () => {
    expect(ACTIVE_M2_PAGES.map((p) => p.suffix)).toEqual([
      '/agents',
      '/agent-library',
      '/chat',
      '/sessions',
      '/credential',
      '/knowledge',
      '/mcp',
      '/skills',
      '/schedule',
      '/sop',
      '/channel',
    ])
    expect(Object.keys(DEFERRED_AGENT_FEATURES)).toEqual([
      'sop',
      'voice-profile',
    ])
    for (const meta of Object.values(DEFERRED_AGENT_FEATURES)) {
      expect(meta.milestone).toBe('M2.5')
    }
  })

  it('validates tool audit time ranges and schedule interval bounds cleanly', () => {
    expect(isAuditDateRangeValid('', '')).toBe(true)
    expect(
      isAuditDateRangeValid('2026-12-01T00:00', '2026-12-01T12:00'),
    ).toBe(true)
    expect(
      isAuditDateRangeValid('2026-12-02T00:00', '2026-12-01T12:00'),
    ).toBe(false)

    expect(isValidScheduleInterval(1)).toBe(true)
    expect(isValidScheduleInterval(43200)).toBe(true)
    expect(isValidScheduleInterval(0)).toBe(false)
    expect(isValidScheduleInterval(43201)).toBe(false)
    expect(isValidScheduleInterval(1.5)).toBe(false)
    for (const preset of SCHEDULE_INTERVAL_PRESETS) {
      expect(isValidScheduleInterval(preset.minutes)).toBe(true)
    }
  })

  it('clamps knowledge search top_k, formats sizes, and resolves signed download URLs', () => {
    expect(clampKnowledgeTopK(Number.NaN)).toBe(5)
    expect(clampKnowledgeTopK(0)).toBe(1)
    expect(clampKnowledgeTopK(8.9)).toBe(8)
    expect(clampKnowledgeTopK(99)).toBe(20)

    expect(formatPlatformFileSize(512)).toBe('512 B')
    expect(formatPlatformFileSize(2048)).toBe('2.0 KB')
    expect(formatPlatformFileSize(3 * 1024 * 1024)).toBe('3.0 MB')

    expect(
      resolveSignedDownloadUrl('https://s3.example.com/bucket/key?sig=1', '/api/v1'),
    ).toBe('https://s3.example.com/bucket/key?sig=1')
    expect(
      resolveSignedDownloadUrl('/api/v1/files/abc/download?exp=1&sig=2', '/api/v1'),
    ).toBe('/api/v1/files/abc/download?exp=1&sig=2')
    expect(
      resolveSignedDownloadUrl(
        '/api/v1/files/abc/download?exp=1&sig=2',
        'https://gateway.synapse.local/api/v1',
      ),
    ).toBe('https://gateway.synapse.local/api/v1/files/abc/download?exp=1&sig=2')
  })
})
