import assert from 'node:assert/strict'
import { mkdir, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { resolve } from 'node:path'
import { chromium } from 'playwright'

const origin = new URL(process.env.MAIL_E2E_URL ?? 'http://127.0.0.1:15183')
assert.equal(origin.hostname, '127.0.0.1')
const fixture = resolve(tmpdir(), 'synapse-mail-task2195')
const output = resolve(process.env.MAIL_E2E_OUTPUT ?? fixture)
const password = (await readFile(resolve(fixture, 'login-password'), 'utf8')).trim()
const authStore = await readFile(new URL('../../src/stores/auth-store.ts', import.meta.url), 'utf8')
const storageKey = authStore.match(/const ACCESS_TOKEN_KEY = '([^']+)'/)[1]

const login = await fetch(new URL('/api/v1/login/access-token', origin), {
  method: 'POST',
  body: new URLSearchParams({ username: 'mail-p0@example.com', password }),
})
assert.equal(login.status, 200, 'local test login')
const { access_token: token } = await login.json()
const workspaces = await fetch(new URL('/api/v1/workspaces', origin), {
  headers: { Authorization: 'Bearer ' + token },
})
assert.equal(workspaces.status, 200, 'local workspace lookup')
const workspace = (await workspaces.json()).items[0]
assert.ok(workspace?.id && workspace?.tenant_id)

await mkdir(output, { recursive: true })
const browser = await chromium.launch({ channel: 'msedge', slowMo: 160 })
const context = await browser.newContext({
  viewport: { width: 1360, height: 900 },
  recordVideo: { dir: output, size: { width: 1360, height: 900 } },
})
await context.addInitScript(({ storageKey, tenant, token }) => {
  localStorage.setItem(storageKey, token)
  localStorage.setItem('synapse:tenant-id', tenant)
}, { storageKey, tenant: workspace.tenant_id, token })
const page = await context.newPage()
const video = page.video()
const errors = []
page.on('pageerror', (error) => errors.push(error.message))

async function open(path, apiPath, heading) {
  const [navigation, response] = await Promise.all([
    page.goto(new URL(path, origin).href),
    page.waitForResponse((item) =>
      new URL(item.url()).pathname === '/api/v1/' + apiPath &&
      item.request().method() === 'GET',
    ),
  ])
  assert.equal(navigation.status(), 200, path)
  assert.equal(response.status(), 200, apiPath)
  await page.getByRole('heading', { name: heading }).first().waitFor()
  console.log('PASS', path, apiPath)
}

try {
  const mail = '/system/message-center/mail'
  await open(mail + '/accounts', 'mail/accounts', /邮件账户|Mail Accounts/)
  await page.getByRole('button', { name: /新增账户|New account/ }).click()
  const dialog = page.getByRole('dialog')
  await dialog.waitFor()
  assert.ok(await dialog.locator('input[type="password"]').isVisible())
  assert.equal(await dialog.getByText(/IMAP/i).count(), 0)
  await page.keyboard.press('Escape')
  await dialog.waitFor({ state: 'hidden' })
  await open(mail + '/templates', 'mail/templates', /邮件模板|Mail Templates/)
  await open(mail + '/logs', 'mail/logs', /邮件发送记录|Mail Logs/)
  await open('/w/' + workspace.id + '/agent-library', 'ai/agents', /^(智能体|数字员工|Digital Employees?|Agent Library)$/i)
  await page.getByRole('link', { name: '新建智能体', exact: true }).waitFor()
  assert.deepEqual(errors, [])
} finally {
  await context.close()
  await video.saveAs(resolve(output, 'p0-inbound-mail-browser.webm'))
  await browser.close()
}
