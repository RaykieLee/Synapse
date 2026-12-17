import { useState } from 'react'
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  Info,
  Mail,
  RefreshCw,
  Send,
  XCircle,
} from 'lucide-react'
import { Link } from '@tanstack/react-router'
import {
  api,
  type AlertConfig,
  type AlertLogItem,
} from '@/modules/gateway/api/gateway'
import { useI18n } from '@/modules/gateway/lib/i18n'
import {
  buildAlertConfigUpdate,
  parseAlertRecipients,
  type AlertConfigFormValues,
} from '@/modules/gateway/lib/alert-config'
import { PageHeader } from '@/modules/gateway/components/PageHeader'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { Switch } from '@/components/ui/switch'

interface AlertsPageProps {
  config: AlertConfig | null
  logs: AlertLogItem[]
  onRefresh: () => Promise<void>
}

export function AlertsPage({ config, logs, onRefresh }: AlertsPageProps) {
  const { locale, formatRelativeTime } = useI18n()
  const zh = locale === 'zh'

  const [prevConfig, setPrevConfig] = useState<AlertConfig | null>(null)
  const [enabled, setEnabled] = useState(config?.enabled ?? false)
  const [mailAccountId, setMailAccountId] = useState<string>(
    config?.mail_account_id ?? '__default__',
  )
  const [toEmailsText, setToEmailsText] = useState(
    (config?.to_emails || []).join(', '),
  )
  const [cooldownMinutes, setCooldownMinutes] = useState(
    config?.cooldown_minutes || 15,
  )
  const [alertOnFailover, setAlertOnFailover] = useState(
    config?.alert_on_failover ?? true,
  )
  const [alertOnAllFailed, setAlertOnAllFailed] = useState(
    config?.alert_on_all_failed ?? true,
  )
  const [alertOnLowBalance, setAlertOnLowBalance] = useState(
    config?.alert_on_low_balance ?? true,
  )

  const [saving, setSaving] = useState(false)
  const [testing, setTesting] = useState(false)
  const [notice, setNotice] = useState<{ ok: boolean; msg: string } | null>(null)

  if (config !== prevConfig) {
    setPrevConfig(config)
    if (config) {
      setEnabled(config.enabled)
      setMailAccountId(config.mail_account_id ?? '__default__')
      setToEmailsText((config.to_emails || []).join(', '))
      setCooldownMinutes(config.cooldown_minutes || 15)
      setAlertOnFailover(config.alert_on_failover)
      setAlertOnAllFailed(config.alert_on_all_failed)
      setAlertOnLowBalance(config.alert_on_low_balance)
    }
  }

  function currentFormValues(): AlertConfigFormValues {
    return {
      enabled,
      mailAccountId,
      toEmailsText,
      cooldownMinutes,
      alertOnFailover,
      alertOnAllFailed,
      alertOnLowBalance,
    }
  }

  async function handleSave() {
    setSaving(true)
    setNotice(null)
    try {
      await api.updateAlertConfig(buildAlertConfigUpdate(currentFormValues()))
      await onRefresh()
      setNotice({
        ok: true,
        msg: zh ? '告警策略已保存' : 'Alert policy saved',
      })
    } catch (err) {
      setNotice({
        ok: false,
        msg: err instanceof Error ? err.message : 'Save failed',
      })
    } finally {
      setSaving(false)
    }
  }

  async function handleTestEmail() {
    setNotice(null)
    const recipients = parseAlertRecipients(toEmailsText)
    if (recipients.length === 0) {
      setNotice({
        ok: false,
        msg: zh
          ? '请先填写至少一个收件人邮箱'
          : 'Please enter at least one recipient email address first.',
      })
      return
    }
    setTesting(true)
    try {
      await api.updateAlertConfig(buildAlertConfigUpdate(currentFormValues()))
      const res = await api.testAlertEmail()
      await onRefresh()
      if (res.ok) {
        setNotice({
          ok: true,
          msg: zh
            ? '测试告警邮件已通过 Synapse 平台邮箱发送，请检查收件箱与邮件日志！'
            : 'Test alert email sent via Synapse Platform Mail Account!',
        })
      } else {
        setNotice({
          ok: false,
          msg: res.error || (zh ? '测试邮件发送失败' : 'Failed to send test email'),
        })
      }
    } catch (err) {
      setNotice({
        ok: false,
        msg: err instanceof Error ? err.message : 'Test failed',
      })
    } finally {
      setTesting(false)
    }
  }

  const accounts = config?.available_mail_accounts ?? []

  return (
    <div className="space-y-5">
      <PageHeader
        title={zh ? '网关告警配置' : 'Gateway Email Alerts'}
        description={
          zh
            ? '直接复用 Synapse 平台邮箱账号（MailAccount）发送故障转移、全链路失败与低余额预警邮件，并统一沉淀至平台邮件日志。'
            : 'Reuse your tenant Synapse Platform Mail Accounts to dispatch failover, outage, and low-balance alerts with anti-storm deduplication.'
        }
        actions={
          <div className="flex items-center gap-2">
            <Button
              variant="outline"
              size="sm"
              onClick={handleTestEmail}
              disabled={testing}
            >
              <Send className="h-3.5 w-3.5" />
              {testing
                ? zh
                  ? '发送中…'
                  : 'Sending…'
                : zh
                  ? '发送测试邮件'
                  : 'Send test email'}
            </Button>
            <Button size="sm" onClick={handleSave} disabled={saving}>
              {saving
                ? zh
                  ? '保存中…'
                  : 'Saving…'
                : zh
                  ? '保存告警策略'
                  : 'Save policy'}
            </Button>
          </div>
        }
      />

      {notice && (
        <div
          className={`flex items-center gap-2 rounded-lg border px-3.5 py-2.5 text-[12.5px] ${
            notice.ok
              ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
              : 'border-destructive/30 bg-destructive/10 text-destructive'
          }`}
        >
          {notice.ok ? (
            <CheckCircle2 className="h-4 w-4 shrink-0" />
          ) : (
            <XCircle className="h-4 w-4 shrink-0" />
          )}
          <span>{notice.msg}</span>
        </div>
      )}

      {/* Platform Mail Account & Recipients */}
      <Card className="space-y-4 p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Mail className="h-4 w-4 text-primary" />
            <h3 className="text-[14px] font-semibold">
              {zh ? '发信账号与收件人（复用平台邮箱）' : 'Sender Account & Recipients'}
            </h3>
          </div>
          <div className="flex items-center gap-2">
            <Label className="text-[12.5px] text-muted-foreground">
              {zh ? '启用自动邮件告警' : 'Enable automatic alerts'}
            </Label>
            <Switch checked={enabled} onCheckedChange={setEnabled} />
          </div>
        </div>

        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          <div className="space-y-1.5">
            <Label className="text-[12.5px]">
              {zh ? 'Synapse 平台发信邮箱账号' : 'Synapse Platform Mail Account'}
            </Label>
            <Select value={mailAccountId} onValueChange={setMailAccountId}>
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="__default__">
                  {zh
                    ? '自动使用当前租户默认启用邮箱'
                    : 'Use tenant default active mail account'}
                </SelectItem>
                {accounts.map((acc) => (
                  <SelectItem key={acc.id} value={acc.id}>
                    {acc.name} ({acc.email} · {acc.host}:{acc.port})
                    {acc.is_default ? (zh ? ' [默认]' : ' [Default]') : ''}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <p className="flex items-center gap-1.5 text-[11.5px] text-muted-foreground">
              <Info className="h-3.5 w-3.5 shrink-0" />
              {accounts.length === 0 ? (
                <span>
                  {zh
                    ? '当前租户尚未配置启用中的平台邮箱账号，请前往系统消息中心配置。'
                    : 'No active Synapse MailAccount found for this tenant yet.'}{' '}
                  <Link
                    to="/dashboard"
                    className="font-medium text-primary underline underline-offset-2"
                  >
                    {zh ? '返回工作台' : 'Dashboard'}
                  </Link>
                </span>
              ) : (
                <span>
                  {zh
                    ? `已检测到 ${accounts.length} 个平台邮箱账号，SMTP 凭据由平台统一托管，无需在网关重复配置。`
                    : `${accounts.length} active platform mail account(s) available; SMTP credentials are centrally managed by Synapse.`}
                </span>
              )}
            </p>
          </div>

          <div className="space-y-1.5">
            <Label className="text-[12.5px]">
              {zh ? '收件人邮箱（逗号或换行分隔）' : 'Recipient Emails (comma-separated)'}
            </Label>
            <Input
              value={toEmailsText}
              onChange={(e) => setToEmailsText(e.target.value)}
              placeholder="ops@company.com, oncall@company.com"
            />
            <p className="text-[11.5px] text-muted-foreground">
              {zh
                ? '同一类告警在冷却期内自动去重，避免上游抖动触发邮件风暴。'
                : 'Identical events are deduplicated within the cooldown window to prevent alert storms.'}
            </p>
          </div>
        </div>

        {/* Trigger Rules & Cooldown */}
        <div className="grid grid-cols-1 gap-3 border-t border-border pt-3 md:grid-cols-4">
          <div className="flex items-center justify-between rounded-lg border border-border/70 bg-secondary/20 px-3 py-2.5">
            <div>
              <div className="text-[12.5px] font-medium">
                {zh ? '触发故障转移时' : 'On Failover'}
              </div>
              <div className="text-[11px] text-muted-foreground">
                {zh ? '主节点异常切备用时通知' : 'Primary fails over to backup'}
              </div>
            </div>
            <Switch checked={alertOnFailover} onCheckedChange={setAlertOnFailover} />
          </div>

          <div className="flex items-center justify-between rounded-lg border border-border/70 bg-secondary/20 px-3 py-2.5">
            <div>
              <div className="text-[12.5px] font-medium">
                {zh ? '全链路失败时' : 'On All Failed'}
              </div>
              <div className="text-[11px] text-muted-foreground">
                {zh ? '候选池全部失败严重告警' : 'All candidates failed'}
              </div>
            </div>
            <Switch checked={alertOnAllFailed} onCheckedChange={setAlertOnAllFailed} />
          </div>

          <div className="flex items-center justify-between rounded-lg border border-border/70 bg-secondary/20 px-3 py-2.5">
            <div>
              <div className="text-[12.5px] font-medium">
                {zh ? '余额低于阈值' : 'On Low Balance'}
              </div>
              <div className="text-[11px] text-muted-foreground">
                {zh ? '供应商 Key 余额不足' : 'Key balance drops below limit'}
              </div>
            </div>
            <Switch
              checked={alertOnLowBalance}
              onCheckedChange={setAlertOnLowBalance}
            />
          </div>

          <div className="space-y-1 rounded-lg border border-border/70 bg-secondary/20 px-3 py-2">
            <Label className="flex items-center gap-1 text-[11.5px] text-muted-foreground">
              <Clock className="h-3 w-3" />
              {zh ? '冷却去重时间（分钟）' : 'Cooldown (minutes)'}
            </Label>
            <Input
              type="number"
              min={1}
              max={1440}
              value={cooldownMinutes}
              onChange={(e) => setCooldownMinutes(Number(e.target.value))}
              className="h-7 font-mono text-[12.5px]"
            />
          </div>
        </div>
      </Card>

      {/* Alert Logs */}
      <Card className="p-4">
        <div className="mb-3 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <AlertTriangle className="h-4 w-4 text-amber-500" />
            <h3 className="text-[14px] font-semibold">
              {zh ? '近期告警记录' : 'Recent Alert Logs'}
            </h3>
            <Badge variant="secondary">{logs.length}</Badge>
          </div>
          <Button variant="ghost" size="sm" onClick={() => void onRefresh()}>
            <RefreshCw className="h-3.5 w-3.5" />
            {zh ? '刷新' : 'Refresh'}
          </Button>
        </div>

        {logs.length === 0 ? (
          <div className="py-10 text-center text-[13px] text-muted-foreground">
            {zh
              ? '暂无告警触发记录。你可以点击右上角「发送测试邮件」验证平台邮箱连通性。'
              : 'No alerts triggered yet. Click "Send test email" to verify your platform mail setup.'}
          </div>
        ) : (
          <div className="space-y-2">
            {logs.map((log) => (
              <div
                key={log.id}
                className="flex flex-col gap-1.5 rounded-lg border border-border/70 bg-secondary/20 p-3 text-[12.5px]"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Badge
                      variant={log.status === 'sent' ? 'default' : 'destructive'}
                      className="text-[10.5px]"
                    >
                      {log.status}
                    </Badge>
                    <Badge variant="outline" className="font-mono text-[10.5px]">
                      {log.event_type}
                    </Badge>
                    <span className="font-medium">{log.subject}</span>
                  </div>
                  <span className="text-[11.5px] text-muted-foreground">
                    {formatRelativeTime(log.created_at)}
                  </span>
                </div>
                <div className="whitespace-pre-wrap text-[12px] text-muted-foreground">
                  {log.message}
                </div>
                <div className="flex flex-wrap items-center gap-2 text-[11px] text-muted-foreground">
                  <span>
                    {zh ? '收件人' : 'To'}: {(log.recipients || []).join(', ') || '—'}
                  </span>
                  {log.error_message && (
                    <span className="text-destructive">· {log.error_message}</span>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </Card>
    </div>
  )
}
