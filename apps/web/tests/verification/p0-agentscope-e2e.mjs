import assert from 'node:assert/strict'
import { mkdir, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright'

const web = process.env.P0_WEB_URL ?? 'http://127.0.0.1:15173'
const upstream = process.env.P0_UPSTREAM_URL ?? 'http://127.0.0.1:18013/v1'
const repository = fileURLToPath(new URL('../../../../', import.meta.url))
const output = resolve(repository, 'docs/verification/artifacts/p0')
const fixtureDir = process.env.P0_FIXTURE_DIR ?? resolve(tmpdir(), 'synapse-p0-e2e')
const password = (await readFile(resolve(fixtureDir, 'login-password'), 'utf8')).trim()
const authStore = await readFile(new URL('../../src/stores/auth-store.ts', import.meta.url), 'utf8')
const tokenKey = authStore.match(/const ACCESS_TOKEN_KEY = '([^']+)'/)[1]

async function json(path, options = {}, expected) {
  const response = await fetch(new URL('/api/v1' + path, web), options)
  const body = await response.json()
  assert(expected ? response.status === expected : response.ok, path + ' ' + response.status + ' ' + JSON.stringify(body))
  return body
}

const login = await json('/login/access-token', {
  method: 'POST',
  body: new URLSearchParams({ username: 'p0@example.com', password }),
})
const admin = { Authorization: 'Bearer ' + login.access_token }
const workspace = (await json('/workspaces', { headers: admin })).items[0]
const headers = { ...admin, 'X-Workspace-ID': workspace.id, 'Content-Type': 'application/json' }
const post = (path, body) => json(path, { headers, method: 'POST', body: JSON.stringify(body) })
const run = 'p0-' + Date.now().toString(36)
const provider = await post('/gateway/providers', {
  name: 'P0 deterministic stub', slug: run, protocol: 'openai_compatible',
  base_url: upstream, api_key: 'p0-local-stub', models: ['e2e'], timeout_seconds: 45,
})
await post('/gateway/groups', {
  name: 'P0 route', slug: run, members: [{ provider_id: provider.id, model_id: 'e2e' }],
})
const key = await post('/gateway/keys', { name: run, workspace_id: workspace.id, allowed_groups: [run] })
const credential = await post('/ai/credentials', { name: run, api_key: key.raw_key })
const model = run
const agent = await post('/ai/agents', { name: 'P0 assistant', default_credential_id: credential.id, default_model: model })
for (const tool of ['P0Echo', 'P0Wait']) {
  await json('/ai/tool-policies', { headers, method: 'PUT', body: JSON.stringify({ tool_name: tool, action: tool === 'P0Echo' ? 'ask' : 'allow' }) })
}

await mkdir(output, { recursive: true })
const browser = await chromium.launch({ headless: false, slowMo: 120, channel: process.env.P0_BROWSER_CHANNEL })
const context = await browser.newContext({
  viewport: { width: 1360, height: 900 },
  recordVideo: { dir: fixtureDir, size: { width: 1360, height: 900 } },
})
await context.addInitScript(({ token, storageKey, tenant }) => {
  localStorage.setItem(storageKey, token)
  localStorage.setItem('synapse:tenant-id', tenant)
}, { storageKey: tokenKey, token: login.access_token, tenant: workspace.tenant_id })
const page = await context.newPage()
const failures = []
page.on('pageerror', (err) => { failures.push(err.message); console.error('Browser error', err.message) })
page.on('response', (response) => {
  if (response.status() >= 400 && response.url().includes('/api/v1/ai/')) console.error('API error', response.status(), response.url())
})
const video = page.video()
const text = (value, timeout = 25000) => page.getByText(value, { exact: false }).first().waitFor({ state: 'visible', timeout })
const button = (label) => page.getByRole('button', { name: label, exact: true })
let session
async function newSession(label) {
  session = await post('/ai/sessions', { name: label, agent_id: agent.id, credential_id: credential.id, model })
  await page.goto(web + '/w/' + workspace.id + '/chat?sessionId=' + session.id)
  await page.getByRole('heading', { name: label, exact: true }).waitFor()
}
async function send(message, queued = false) {
  await page.getByRole('textbox', { name: '发送对话消息' }).fill(message)
  try {
    await button(queued ? '加入队列' : '发送').click({ timeout: 8000 })
  } catch (error) {
    console.error((await page.locator('main').innerText()).slice(-3000))
    throw error
  }
}
async function expectPost(urlPart, action, status) {
  const [response] = await Promise.all([
    page.waitForResponse((res) => res.url().includes(urlPart) && res.request().method() === 'POST'),
    action(),
  ])
  assert.equal(response.status(), status)
  return response.request().postDataJSON()
}

let passed = false
try {
  await newSession('P0 Basic chat')
  await send('p0-basic')
  await text('P0 basic response')
  console.log('PASS basic chat')

  for (const [command, action, answer, approved] of [
    ['p0-approve', '允许一次', 'P0 approve resumed', true],
    ['p0-reject', '拒绝', 'P0 reject resumed', false],
  ]) {
    await newSession('P0 HITL ' + command)
    await send(command)
    const card = page.getByRole('region', { name: '工具执行审批' })
    await card.getByText('P0Echo', { exact: true }).waitFor()
    const decision = await expectPost('/approvals/', () => button(action).click(), 200)
    assert.equal(decision.approved, approved)
    assert.ok(decision.reply_id && decision.tool_calls[0].name === 'P0Echo')
    await text(answer)
    console.log('PASS HITL', command)
  }

  await newSession('P0 HITL remembered rule')
  await send('p0-remember')
  const always = await expectPost('/approvals/', () => button('始终允许建议规则').click(), 200)
  assert.equal(always.decision, 'allow_always')
  assert.ok(always.tool_calls[0].suggested_rules?.some((rule) => rule.behavior === 'allow'))
  await text('P0 approve resumed')
  await button('发送').waitFor()
  await send('p0-remember again')
  await page.getByText('P0 approve resumed', { exact: true }).nth(1).waitFor()
  console.log('PASS HITL native suggested rule persisted for the personal session')

  await newSession('P0 AskUser')
  await send('p0-ask')
  await page.getByRole('radio', { name: /North/ }).check()
  await page.getByRole('group', { name: 'What project name?' }).getByRole('textbox', { name: /其他/ }).fill('Orchid')
  const answer = await expectPost('/external-results', () => button('提交回答').click(), 202)
  assert.deepEqual(answer.answers.map(({ selected, other }) => [selected, other]), [[['North'], null], [[], 'Orchid']])
  await text('P0 AskUser resumed')
  await text('Orchid')
  console.log('PASS AskUser select and Other')

  await newSession('P0 Queue and steer')
  await send('p0-slow')
  await text('P0 slow generation started.')
  for (const input of ['p0-queued-first', 'p0-queued-delete', 'p0-queued-edit']) {
    await send(input, true)
    await text(input)
  }
  const row = (label) => page.getByRole('listitem').filter({ hasText: label })
  await row('p0-queued-edit').getByRole('button', { name: '编辑', exact: true }).click()
  await page.getByRole('textbox', { name: '编辑排队消息' }).fill('p0-steer')
  await button('保存队列消息').click()
  await row('p0-steer').getByRole('button', { name: '上移' }).click()
  await row('p0-queued-delete').getByRole('button', { name: '删除' }).click()
  await row('p0-queued-delete').waitFor({ state: 'hidden' })
  await expectPost('/steer', () => row('p0-steer').getByRole('button', { name: '引导当前回复' }).click(), 200)
  await text('P0 steering received')
  await text('P0 queued message consumed')
  console.log('PASS queue edit, reorder, delete, steer and next turn')

  const tasks = page.getByRole('dialog', { name: '后台任务' })
  const taskButton = (state) => tasks.getByRole('button', { name: new RegExp('^P0Wait[ ]+' + state + '$') })
  await newSession('P0 Background tasks')
  await send('p0-background-complete')
  await text('P0 background task offloaded')
  await button('后台任务').click()
  await taskButton('运行中').click()
  await taskButton('已完成').waitFor({ timeout: 35000 })
  await tasks.getByText('P0 background result', { exact: false }).waitFor()
  await page.keyboard.press('Escape')
  await newSession('P0 Cancel background task')
  await send('p0-background-cancel')
  await text('P0 background task offloaded')
  await button('后台任务').click()
  await taskButton('运行中').click()
  await expectPost('/cancel', () => button('取消任务').click(), 202)
  await taskButton('已取消').waitFor({ timeout: 20000 })
  await page.keyboard.press('Escape')
  await newSession('P0 Failed background task')
  await send('p0-background-fail')
  await text('P0 background task offloaded')
  await button('后台任务').click()
  await taskButton('失败').click({ timeout: 35000 })
  await tasks.getByRole('alert').filter({ hasText: 'P0 fixture task failed' }).waitFor()
  await page.waitForTimeout(900)
  assert.deepEqual(failures, [])
  console.log('PASS background running, completed, output, cancelled and failed')
  passed = true
} finally {
  await context.close()
  if (passed) {
    const destination = resolve(output, 'p0-agentscope-browser.webm')
    await video.saveAs(destination)
    console.log('VIDEO', destination)
  } else {
    console.log('Failed attempt video kept outside the repository', await video.path())
  }
  await browser.close()
}
