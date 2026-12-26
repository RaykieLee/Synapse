import assert from 'node:assert/strict'
import { mkdir, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { resolve } from 'node:path'
import { chromium } from 'playwright'

const origin = new URL(process.env.MAIL_E2E_URL ?? 'http://127.0.0.1:15186')
assert.equal(origin.hostname, '127.0.0.1')
const fixture = resolve(tmpdir(), 'synapse-mail-task2195')
const output = resolve(process.env.MAIL_E2E_OUTPUT ?? resolve(fixture, 'final-p3'))
const password = (await readFile(resolve(fixture, 'login-password'), 'utf8')).trim()
const authStore = await readFile(new URL('../../src/stores/auth-store.ts', import.meta.url), 'utf8')
const storageKey = authStore.match(/const ACCESS_TOKEN_KEY = '([^']+)'/)[1]
const login = await fetch(new URL('/api/v1/login/access-token', origin), {
  method: 'POST',
  body: new URLSearchParams({ username: 'mail-p0@example.com', password }),
})
assert.equal(login.status, 200)
const { access_token: token } = await login.json()
const headers = { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' }
const mailboxResponse = await fetch(new URL('/api/v1/mail/inbox/mailboxes', origin), { headers })
assert.equal(mailboxResponse.status, 200)
const code = process.env.MAIL_E2E_P2_CODE ?? 'p2-14d49fe2'
const mailbox = (await mailboxResponse.json()).find((item) => item.name === 'P2 ' + code)
assert.ok(mailbox)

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
const action = (name) => page.getByRole('button', { name, exact: true })
const subject = code + '-live'
const message = page.getByRole('button', { name: new RegExp(subject) })

async function update(name, expected) {
  const [response] = await Promise.all([
    page.waitForResponse((item) => item.request().method() === 'PATCH' && item.url().endsWith('/mail/inbox/flags')),
    action(name).click(),
  ])
  assert.equal(response.status(), 200)
  const result = await response.json()
  assert.equal(result.updated.length, expected)
  assert.deepEqual(result.unavailable, [])
}

try {
  await page.goto(new URL('/system/message-center/mail/inbox', origin).href)
  await page.getByRole('heading', { name: '收件箱', exact: true }).waitFor()
  await page.getByLabel('邮箱', { exact: true }).selectOption(mailbox.id)
  await page.getByRole('textbox', { name: '搜索邮件' }).fill(code)
  await page.getByRole('button', { name: new RegExp(code + '-historical') }).waitFor()
  await message.click()
  await page.getByText('Local synchronization evidence', { exact: false }).waitFor()
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    action('下载 proof.bin').click(),
  ])
  assert.equal(download.suggestedFilename(), 'proof.bin')
  assert.equal(await readFile(await download.path(), 'utf8'), 'proof')
  await page.keyboard.press('Escape')
  await page.getByLabel('选择本页').check()
  await update('标为已读', 2)
  await page.getByLabel('仅未读').check()
  await page.getByText('没有符合条件的邮件。').waitFor()
  await page.getByLabel('仅未读').uncheck()
  await page.getByLabel('选择 ' + subject, { exact: true }).check()
  await update('加星标', 1)
  await page.getByLabel('仅星标').check()
  await message.waitFor()
  assert.equal(await page.getByRole('button', { name: new RegExp(code + '-historical') }).count(), 0)
  await page.getByLabel('选择 ' + subject, { exact: true }).check()
  await update('归档', 1)
  await page.getByLabel('文件夹').selectOption('archive')
  await message.waitFor()
  await page.getByLabel('选择 ' + subject, { exact: true }).check()
  await action('移到回收站').click()
  await update('确认移动', 1)
  await page.getByLabel('文件夹').selectOption('trash')
  await message.waitFor()
  await page.getByLabel('选择 ' + subject, { exact: true }).check()
  await update('恢复', 1)
  await page.getByLabel('文件夹').selectOption('archive')
  await message.waitFor()
  await action('同步记录').click()
  await page.getByRole('dialog').getByText(/接收 [1-9] 封/).first().waitFor()
  assert.deepEqual(errors, [])
  console.log('PASS search, mailbox filter, detail, attachment, bulk read, star, archive, trash, restore and sync records')
} finally {
  await context.close()
  await video.saveAs(resolve(output, 'p3-inbound-mail-browser.webm'))
  await browser.close()
}
