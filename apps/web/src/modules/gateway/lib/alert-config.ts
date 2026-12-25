export interface AlertConfigFormValues {
  enabled: boolean
  mailAccountId: string
  toEmailsText: string
  cooldownMinutes: number
  alertOnFailover: boolean
  alertOnAllFailed: boolean
  alertOnLowBalance: boolean
}

export function parseAlertRecipients(text: string): string[] {
  return text
    .split(/[\n,;]+/)
    .map((value) => value.trim())
    .filter(Boolean)
}

export function buildAlertConfigUpdate(
  values: AlertConfigFormValues,
): Record<string, unknown> {
  const useDefault = values.mailAccountId === '__default__'
  return {
    enabled: values.enabled,
    mail_account_id: useDefault ? null : values.mailAccountId,
    clear_mail_account: useDefault,
    to_emails: parseAlertRecipients(values.toEmailsText),
    cooldown_minutes: Number(values.cooldownMinutes) || 15,
    alert_on_failover: values.alertOnFailover,
    alert_on_all_failed: values.alertOnAllFailed,
    alert_on_low_balance: values.alertOnLowBalance,
  }
}
