import { describe, expect, it } from 'vitest'
import {
  buildAlertConfigUpdate,
  parseAlertRecipients,
} from '@/modules/gateway/lib/alert-config'

describe('gateway alert config helpers', () => {
  it('parses recipient emails separated by comma, semicolon, or newline', () => {
    expect(
      parseAlertRecipients(' ops@example.com,oncall@example.com;\n\n backup@example.com '),
    ).toEqual([
      'ops@example.com',
      'oncall@example.com',
      'backup@example.com',
    ])
  })

  it('builds a save payload containing the current form recipients', () => {
    expect(
      buildAlertConfigUpdate({
        enabled: true,
        mailAccountId: '__default__',
        toEmailsText: 'ops@example.com, oncall@example.com',
        cooldownMinutes: 20,
        alertOnFailover: true,
        alertOnAllFailed: false,
        alertOnLowBalance: true,
      }),
    ).toEqual({
      enabled: true,
      mail_account_id: null,
      clear_mail_account: true,
      to_emails: ['ops@example.com', 'oncall@example.com'],
      cooldown_minutes: 20,
      alert_on_failover: true,
      alert_on_all_failed: false,
      alert_on_low_balance: true,
    })
  })
})
