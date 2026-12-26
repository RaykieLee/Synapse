import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { resolve } from 'node:path'
import { promisify } from 'node:util'
import { setTimeout as delay } from 'node:timers/promises'
import { chromium } from 'playwright'

const origin = new URL(process.env.MAIL_E2E_URL ?? 'http://127.0.0.1:15188')
assert.equal(origin.hostname, '127.0.0.1')
const fixture = resolve(tmpdir(), 'synapse-mail-task2195')
const output = resolve(process.env.MAIL_E2E_OUTPUT ?? resolve(fixture, 'final-p4'))
const python = resolve('../api/.venv/Scripts/python.exe')
const exec = promisify(execFile)
const password = (await readFile(resolve(fixture, 'login-password'), 'utf8')).trim()
const mailPassword = (await readFile(resolve(fixture, 'mail-password'), 'utf8')).trim()
const authStore = await readFile(new URL('../../src/stores/auth-store.ts', import.meta.url), 'utf8')
const storageKey = authStore.match(/const ACCESS_TOKEN_KEY = '([^']+)'/)[1]
const login = await fetch(new URL('/api/v1/login/access-token', origin), {
  method: 'POST',
  body: new URLSearchParams({ username: 'mail-p0@example.com', password }),
})
assert.equal(login.status, 200)
const { access_token: token } = await login.json()
const headers = { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' }
async function api(path, { method = 'GET', body, workspace, status = 200 } = {}) {
  const response = await fetch(new URL('/api/v1' + path, origin), {
    method,
    headers: { ...headers, ...(workspace ? { 'X-Workspace-ID': workspace } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  })
  assert.equal(response.status, status, path + ' ' + (response.status === status ? '' : await response.text()))
  return status === 204 ? null : response.json()
}
const code = 'p4-' + randomUUID().slice(0, 8)
const workspace = (await api('/workspaces')).items.find((item) => item.is_default)
assert.ok(workspace?.id)
const other = await api('/workspaces', {
  method: 'POST', body: { name: 'Unshared ' + code, slug: 'other-' + code },
})
const agent = await api('/ai/agents', {
  method: 'POST', workspace: workspace.id, status: 201, body: { name: 'Mail employee ' + code },
})
const otherAgent = await api('/ai/agents', {
  method: 'POST', workspace: other.id, status: 201, body: { name: 'Unshared employee ' + code },
})
const account = await api('/mail/accounts', {
  method: 'POST',
  body: {
    name: 'Mailbox ' + code, code, email: 'sender@example.com', host: '127.0.0.1', port: 15325,
    ssl_enable: false, imap_enabled: true, imap_host: '127.0.0.1', imap_port: 15993,
    imap_username: 'mailbox', imap_password: mailPassword,
  },
})
await mkdir(output, { recursive: true })
const browser = await chromium.launch({ channel: 'msedge', slowMo: 100 })
const context = await browser.newContext({
  viewport: { width: 1360, height: 900 },
  recordVideo: { dir: output, size: { width: 1360, height: 900 } },
})
await context.addInitScript(({ key, token }) => localStorage.setItem(key, token), { key: storageKey, token })
const page = await context.newPage()
const video = page.video()
const button = (name) => page.getByRole('button', { name, exact: true })
const rulesPath = '/ai/mail-rules/' + agent.id
const studioPath = '/w/' + workspace.id + '/agent-library/' + agent.id

async function sendTwice() {
  await exec(python, ['-c', `
import smtplib, sys
from email.message import EmailMessage
message = EmailMessage()
message['From'] = 'sender@example.com'
message['To'] = 'mailbox@localhost'
message['Subject'] = sys.argv[1]
message['Message-ID'] = f'<{sys.argv[1]}@example.com>'
message.set_content('Mail trigger test.')
with smtplib.SMTP('127.0.0.1', 15325, timeout=5) as smtp:
    smtp.send_message(message)
    smtp.send_message(message)
`, code])
}

function inspect() {
  return exec(python, ['-c', `
import json, psycopg, sys
with psycopg.connect(host='127.0.0.1', port=15483, dbname='synapse_mail', user='synapse_mail_admin') as db:
    with db.cursor() as cur:
        account, subject, agent, other = sys.argv[1:]
        cur.execute("SELECT count(*) FROM received_mail WHERE account_id=%s AND subject=%s", (account, subject))
        deliveries = cur.fetchone()[0]
        cur.execute("""
          SELECT count(*), count(r.event_id) FROM received_mail m
          JOIN outboxevent e ON e.aggregate_id=m.id::text AND e.event_type='mail.received'
          LEFT JOIN inboxreceipt r ON r.event_id=e.id AND r.consumer_name='agentscope.mail_received'
          WHERE m.account_id=%s AND m.subject=%s
        """, (account, subject))
        outbox, receipts = cur.fetchone()
        cur.execute("""
          SELECT count(*), count(e.id) FROM received_mail m
          LEFT JOIN outboxevent e ON e.aggregate_id=m.id::text AND e.event_type='mail.received'
          WHERE m.account_id=%s AND m.historical
        """, (account,))
        historical, historical_events = cur.fetchone()
        cur.execute("SELECT count(*) FROM agentscope.runtime_mail_run WHERE agent_id=%s", (other,))
        unauthorized = cur.fetchone()[0]
        cur.execute("SELECT rule_version, status, snapshot_json->>'match_mode' FROM agentscope.runtime_mail_run WHERE agent_id=%s", (agent,))
        print(json.dumps([deliveries,outbox,receipts,historical,historical_events,unauthorized,cur.fetchall()]))
`, account.id, code, agent.id, otherAgent.id]).then(({ stdout }) => JSON.parse(stdout))
}

try {
  await page.goto(new URL('/system/message-center/mail/accounts', origin).href)
  await page.getByRole('row').filter({ hasText: code }).getByRole('button', { name: /操作|Actions/ }).click()
  await page.getByRole('menuitem', { name: /编辑|Edit/ }).click()
  await page.getByRole('combobox', { name: '选择空间' }).selectOption(workspace.id)
  await button('授权邮箱').click()
  await button('撤回授权').waitFor()
  assert.equal((await api('/ai/mail-rules/mailboxes', { workspace: other.id })).length, 0)

  await page.goto(new URL(studioPath, origin).href)
  await page.getByRole('tab', { name: '邮件触发' }).click()
  await page.getByLabel('规则名称').fill('Rule ' + code)
  await page.getByRole('combobox', { name: '授权邮箱' }).selectOption(account.id)
  await page.getByRole('combobox', { name: '条件 1 字段' }).selectOption('recipient')
  await page.getByRole('combobox', { name: '条件 1 运算符' }).selectOption('equals')
  await page.getByLabel('条件 1 值').fill('mailbox@localhost')
  await button('添加条件').click()
  await page.getByRole('combobox', { name: '条件 2 字段' }).selectOption('subject')
  await page.getByLabel('条件 2 值').fill(code)
  await page.getByLabel('执行指令').fill('Draft a short local test reply.')
  await page.getByRole('combobox', { name: '会话方式' }).selectOption('per_thread')
  await page.getByLabel('每日执行上限').fill('1')
  await button('试跑规则').click()
  await page.getByLabel('样例收件人').fill('Mailbox <MAILBOX@LOCALHOST>')
  await page.getByLabel('样例主题').fill('non-matching subject')
  await button('检查匹配').click()
  await page.getByText('未匹配规则 · 1/2 项条件匹配').waitFor()
  await page.getByRole('combobox', { name: '匹配方式' }).selectOption('any')
  await button('检查匹配').click()
  await page.getByText('匹配规则 · 1/2 项条件匹配', { exact: true }).waitFor()
  await page.getByRole('combobox', { name: '匹配方式' }).selectOption('all')
  await page.getByLabel('样例主题').fill(code)
  await button('检查匹配').click()
  await page.getByText('匹配规则 · 2/2 项条件匹配', { exact: true }).waitFor()
  await button('保存规则').click()
  await button('启用规则').click()
  await button('停用规则').waitFor()
  const rule = (await api(rulesPath, { workspace: workspace.id }))[0]
  await api('/ai/mail-rules/' + otherAgent.id, {
    method: 'POST', workspace: other.id, status: 404, body: rule.config,
  })

  await api('/mail/accounts/' + account.id + '/receive-status').then(async (initial) => {
    let status = initial
    const deadline = Date.now() + 45000
    while (!status.last_synced_at && Date.now() < deadline) {
      await delay(1000)
      status = await api('/mail/accounts/' + account.id + '/receive-status')
    }
    assert.ok(status.last_synced_at, 'initial IMAP baseline complete')
  })
  await sendTwice()
  await page.getByText(/规则版本 2 · 等待执行/).waitFor({ timeout: 45000 })
  const deadline = Date.now() + 20000
  let evidence
  do {
    evidence = await inspect()
    if (evidence[2] === 2) break
    await delay(1000)
  } while (Date.now() < deadline)
  assert.deepEqual(evidence.slice(0, 3), [2, 2, 2])
  assert.ok(evidence[3] > 0, 'historical mail was imported')
  assert.deepEqual(evidence.slice(4), [0, 0, [[2, 'queued', 'all']]])
  await button('停用规则').click()
  await button('启用规则').waitFor()
  await writeFile(resolve(output, 'fixture.json'), JSON.stringify({ code, workspace: workspace.id, agent: agent.id, account: account.id }))
  console.log('PASS', JSON.stringify({ code, evidence }))
} finally {
  await context.close()
  await video.saveAs(resolve(output, 'p4-inbound-mail-browser.webm'))
  await browser.close()
}
