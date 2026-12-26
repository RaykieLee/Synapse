import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdir, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { resolve } from 'node:path'
import { chromium } from 'playwright'

const origin = new URL(process.env.MAIL_E2E_URL ?? 'http://127.0.0.1:15184')
assert.equal(origin.hostname, '127.0.0.1')
const fixture = resolve(tmpdir(), 'synapse-mail-task2195')
const output = resolve(process.env.MAIL_E2E_OUTPUT ?? resolve(fixture, 'final-p1'))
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
async function post(path, payload) {
  const response = await fetch(new URL('/api/v1/mail/' + path, origin), {
    method: 'POST', headers, body: JSON.stringify(payload),
  })
  assert.equal(response.status, 200, path)
  return response.json()
}

const code = 'p1-' + randomUUID().slice(0, 8)
await post('accounts', {
  name: 'P1 ' + code, code, email: 'sender@example.com',
  host: '127.0.0.1', port: 15325, ssl_enable: false, starttls_enable: false,
})
await mkdir(output, { recursive: true })
const browser = await chromium.launch({ channel: 'msedge', slowMo: 120 })
const context = await browser.newContext({
  viewport: { width: 1360, height: 900 },
  recordVideo: { dir: output, size: { width: 1360, height: 900 } },
})
await context.addInitScript(({ key, token }) => localStorage.setItem(key, token), { key: storageKey, token })
const page = await context.newPage()
const video = page.video()
const errors = []
page.on('pageerror', (error) => errors.push(error.message))
const dialog = page.getByRole('dialog')

async function editAccount() {
  const row = page.getByRole('row').filter({ hasText: code })
  await row.getByRole('button', { name: /操作|Actions/ }).click()
  await page.getByRole('menuitem', { name: /编辑|Edit/ }).click()
  await dialog.waitFor()
}

try {
  await page.goto(new URL('/system/message-center/mail/accounts', origin).href)
  await editAccount()
  const enabled = dialog.getByRole('switch', { name: /启用收信|Enable receiving/ })
  assert.equal(await enabled.getAttribute('aria-checked'), 'false')
  await enabled.click()
  await dialog.getByLabel(/IMAP 服务器|IMAP server/).fill('127.0.0.1')
  await dialog.getByLabel(/IMAP 端口|IMAP port/).fill('15993')
  await dialog.getByLabel(/IMAP 用户名|IMAP username/).fill('mailbox')
  const secretInput = dialog.getByLabel(/IMAP 密码|IMAP password/)
  assert.equal(await secretInput.getAttribute('type'), 'password')
  await secretInput.fill(mailPassword)
  const [saved] = await Promise.all([
    page.waitForResponse((response) => response.request().method() === 'PATCH' && response.url().includes('/mail/accounts/')),
    dialog.getByRole('button', { name: /^(保存|Save)$/ }).click(),
  ])
  assert.equal(saved.status(), 200)
  const account = await saved.json()
  assert.equal(account.imap_enabled, true)
  assert.equal(account.imap_password_configured, true)
  assert.equal(account.imap_password, undefined)
  assert.equal(account.imap_password_encrypted, undefined)
  assert.equal(account.port, 15325)
  await dialog.waitFor({ state: 'hidden' })
  await editAccount()
  assert.equal(await secretInput.inputValue(), '')
  const [checked] = await Promise.all([
    page.waitForResponse((response) => response.url().endsWith('/test-imap')),
    dialog.getByRole('button', { name: /测试已保存的 IMAP 连接|Test saved IMAP connection/ }).click(),
  ])
  assert.equal(checked.status(), 204)
  await dialog.getByText(/已连接收件箱|Inbox connected/).waitFor()

  const template = await post('templates', {
    name: 'P1 ' + code, code, account_id: account.id, title: code,
    content: '<p>Local SMTP regression</p>',
  })
  await page.goto(new URL('/system/message-center/mail/templates', origin).href)
  const templateRow = page.getByRole('row').filter({ hasText: code })
  await templateRow.getByRole('button', { name: /发送测试|测试发送|Send test/i }).click()
  await dialog.getByRole('textbox').first().fill('mailbox@localhost.localdomain')
  const [smtp] = await Promise.all([
    page.waitForResponse((response) => response.url().endsWith('/send-test')),
    dialog.getByRole('button', { name: /发送|Send/ }).click(),
  ])
  assert.equal(smtp.status(), 200)
  assert.equal((await smtp.json()).send_code, 'SMTP_ACCEPTED')
  assert.deepEqual(errors, [])
  console.log('PASS', JSON.stringify({ code, account: account.id, template: template.id }))
} finally {
  await context.close()
  await video.saveAs(resolve(output, 'p1-inbound-mail-browser.webm'))
  await browser.close()
}
