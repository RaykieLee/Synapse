import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { mkdir, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { promisify } from 'node:util'
import { chromium } from 'playwright'

const exec = promisify(execFile)
const origin = new URL(process.env.MAIL_E2E_URL ?? 'http://127.0.0.1:15185')
assert.equal(origin.hostname, '127.0.0.1')
const fixture = resolve(tmpdir(), 'synapse-mail-task2195')
const output = resolve(process.env.MAIL_E2E_OUTPUT ?? resolve(fixture, 'final-p2'))
const python = resolve('../api/.venv/Scripts/python.exe')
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
const code = 'p2-' + randomUUID().slice(0, 8)

async function send(subject) {
  await exec(python, ['-c', `
import smtplib, sys
from email.message import EmailMessage
message = EmailMessage()
message['From'] = 'sender@example.com'
message['To'] = 'mailbox@localhost'
message['Subject'] = sys.argv[1]
message['Message-ID'] = f'<{sys.argv[1]}@example.com>'
message.set_content('Local synchronization evidence')
message.add_attachment(b'proof', maintype='application', subtype='octet-stream', filename='../proof.bin')
with smtplib.SMTP('127.0.0.1', 15325, timeout=5) as smtp:
    smtp.send_message(message)
`, subject])
}

const past = code + '-historical'
const current = code + '-live'
await send(past)
const created = await fetch(new URL('/api/v1/mail/accounts', origin), {
  method: 'POST', headers,
  body: JSON.stringify({
    name: 'P2 ' + code, code, email: 'sender@example.com', host: '127.0.0.1',
    port: 15325, ssl_enable: false, imap_enabled: true, imap_host: '127.0.0.1',
    imap_port: 15993, imap_username: 'mailbox', imap_password: mailPassword,
  }),
})
assert.equal(created.status, 200)
const account = await created.json()
await mkdir(output, { recursive: true })
const browser = await chromium.launch({ channel: 'msedge', slowMo: 100 })
const context = await browser.newContext({
  viewport: { width: 1360, height: 900 },
  recordVideo: { dir: output, size: { width: 1360, height: 900 } },
})
await context.addInitScript(({ key, token }) => localStorage.setItem(key, token), { key: storageKey, token })
const page = await context.newPage()
const video = page.video()

function readImportedMail() {
  return exec(python, ['-c', `
import json, psycopg, sys
with psycopg.connect(host='127.0.0.1', port=15483, dbname='synapse_mail', user='synapse_mail_admin') as db:
    with db.cursor() as cur:
        cur.execute("""
            SELECT m.subject, m.historical, a.filename, m.body, octet_length(a.content)
            FROM received_mail m JOIN received_mail_attachment a ON a.mail_id = m.id
            WHERE m.account_id = %s AND m.subject IN (%s, %s) ORDER BY m.uid
        """, (sys.argv[1], sys.argv[2], sys.argv[3]))
        print(json.dumps(cur.fetchall()))
`, account.id, past, current]).then(({ stdout }) => JSON.parse(stdout))
}

try {
  await page.goto(new URL('/system/message-center/mail/accounts', origin).href)
  await page.getByRole('row').filter({ hasText: code }).getByRole('button', { name: /操作|Actions/ }).click()
  await page.getByRole('menuitem', { name: /编辑|Edit/ }).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByText(/正在监听新邮件|Listening for new mail/).waitFor({ timeout: 45000 })
  assert.ok(await dialog.locator('time').getAttribute('datetime'))
  const [checked] = await Promise.all([
    page.waitForResponse((response) => response.url().endsWith('/test-imap')),
    dialog.getByRole('button', { name: /测试已保存的 IMAP 连接|Test saved IMAP connection/ }).click(),
  ])
  assert.equal(checked.status(), 204)
  await dialog.getByText(/已连接收件箱|Inbox connected/).waitFor()
  await send(current)
  const deadline = Date.now() + 30000
  let imported = []
  while (Date.now() < deadline && imported.length < 2) {
    imported = await readImportedMail()
    if (imported.length < 2) await delay(1000)
  }
  assert.deepEqual(imported.map(([subject, historical, filename, body, size]) =>
    [subject, historical, filename, body.trim(), size]), [
    [past, true, 'proof.bin', 'Local synchronization evidence', 5],
    [current, false, 'proof.bin', 'Local synchronization evidence', 5],
  ])
  console.log('PASS', JSON.stringify({ code, account: account.id, historical: 1, live: 1 }))
} finally {
  await context.close()
  await video.saveAs(resolve(output, 'p2-inbound-mail-browser.webm'))
  await browser.close()
}
