import assert from 'node:assert/strict'
import { createHash, createHmac, generateKeyPairSync, sign } from 'node:crypto'
import { copyFile, mkdir, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { chromium } from 'playwright'

const web = process.env.P5_WEB_URL ?? 'http://127.0.0.1:15286'
const fixture = process.env.P5_PLATFORM_URL ?? 'http://127.0.0.1:18245'
const upstream = process.env.P5_UPSTREAM_URL ?? 'http://127.0.0.1:18243'
const root = process.env.P5_FIXTURE_DIR ?? resolve(tmpdir(), 'synapse-p5-e2e')
const dir = fileURLToPath(new URL('../../../../docs/verification/artifacts/p5/', import.meta.url))
const artifact = resolve(dir, 'p5-agentscope-im-channels.webm')
const stamp = Date.now().toString(36)
const pass = (await readFile(resolve(root, 'login-password'), 'utf8')).trim()
const tokenKey = (await readFile(new URL('../../src/stores/auth-store.ts', import.meta.url), 'utf8')).match(/const ACCESS_TOKEN_KEY = '([^']+)'/)[1]
const { privateKey, publicKey } = generateKeyPairSync('ed25519')
const verificationKey = publicKey.export({ type: 'spki', format: 'der' }).subarray(-32).toString('hex')
const synthetic = (key) => 'p5-fixture-' + key + '-' + stamp
const fixtureConfig = {
  feishu_app: synthetic('feishu-app'), feishu_secret: synthetic('feishu-secret'),
  ding_id: synthetic('ding-id'), ding_secret: synthetic('ding-secret'), ding_code: synthetic('ding-code'),
  discord_app: String(Date.now()), discord_token: synthetic('discord-token'), discord_key: verificationKey,
}
const feishuToken = synthetic('verification')
const keys = [fixtureConfig.feishu_secret, fixtureConfig.ding_secret, fixtureConfig.discord_token, feishuToken]
const names = { feishu: 'P5 飞书客服', dingtalk: 'P5 钉钉客服', discord: 'P5 Discord 客服' }
const details = {
  feishu: { 'App ID': fixtureConfig.feishu_app, 'App Secret': fixtureConfig.feishu_secret, 'Verification Token': feishuToken, '机器人 Open ID（群聊提及检测）': 'p5_bot' },
  dingtalk: { 'Client ID': fixtureConfig.ding_id, 'Client Secret': fixtureConfig.ding_secret, 'Robot Code': fixtureConfig.ding_code },
  discord: { 'Application ID': fixtureConfig.discord_app, 'Bot Token': fixtureConfig.discord_token, 'Public Key': verificationKey },
}
function redacted(raw) { return keys.reduce((memo, value) => memo.replaceAll(value, '[fixture credential]'), raw) }
async function checked(res, expected) {
  const raw = await res.text()
  assert(expected ? res.status === expected : res.ok, res.url + ' ' + res.status + ' ' + redacted(raw).slice(0, 300))
  return raw ? JSON.parse(raw) : null
}
async function json(path, options = {}, expected) { return checked(await fetch(web + '/api/v1' + path, options), expected) }
await checked(await fetch(fixture + '/configure', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(fixtureConfig) }))
const login = await json('/login/access-token', { method: 'POST', body: new URLSearchParams({ username: 'p5@example.com', password: pass }) })
const headers = (workspaceId) => ({ Authorization: 'Bearer ' + login.access_token, 'Content-Type': 'application/json', ...(workspaceId ? { 'X-Workspace-ID': workspaceId } : {}) })
const post = (path, body, id) => json(path, { method: 'POST', headers: headers(id), body: JSON.stringify(body) })
const workspace = await post('/workspaces', { name: 'P5 外部渠道验证', slug: 'p5-' + stamp })
const other = await post('/workspaces', { name: 'P5 隔离 Workspace', slug: 'p5-other-' + stamp })
const model = 'p5-chat-' + stamp
const provider = await post('/gateway/providers', { name: 'P5 模拟模型', slug: 'p5-' + stamp, protocol: 'openai_compatible', base_url: upstream + '/v1', api_key: synthetic('model'), models: ['p5-chat'], timeout_seconds: 30 }, workspace.id)
await post('/gateway/groups', { name: model, slug: model, members: [{ provider_id: provider.id, model_id: 'p5-chat' }] }, workspace.id)
const key = await post('/gateway/keys', { name: model, workspace_id: workspace.id, allowed_groups: [model] }, workspace.id)
const credential = await post('/ai/credentials', { name: model, api_key: key.raw_key, scope: 'workspace' }, workspace.id)
const addAgent = (name, system_prompt) => post('/ai/agents', { name, scope: 'workspace', system_prompt, default_credential_id: credential.id, default_model: model }, workspace.id)
const primary = await addAgent('P5 默认智能体', 'P5 default instructions')
const second = await addAgent('P5 分流智能体', 'P5 secondary instructions')
const viewport = { width: 1360, height: 900 }
const browser = await chromium.launch({ headless: false, channel: 'msedge', slowMo: 65 })
const context = await browser.newContext({ viewport, recordVideo: { dir: root, size: viewport } })
await context.addInitScript(({ auth, key, tenant }) => {
  localStorage.setItem(key, auth)
  localStorage.setItem('synapse:tenant-id', tenant)
}, { auth: login.access_token, key: tokenKey, tenant: workspace.tenant_id })
const page = await context.newPage()
page.setDefaultTimeout(15_000)
const video = page.video()
const errors = []
page.on('pageerror', (error) => errors.push(redacted(error.message)))
const button = (name, source = page) => source.getByRole('button', { name, exact: true })
const row = (kind) => page.getByRole('article', { name: names[kind], exact: true })
const waitText = (text, locator = page) => locator.getByText(text, { exact: false }).first().waitFor({ timeout: 20_000 })
const action = async (suffix, method, run, status) => {
  const [response] = await Promise.all([page.waitForResponse((res) => new URL(res.url()).pathname.endsWith(suffix) && res.request().method() === method), run()])
  assert.equal(response.status(), status, redacted((await response.text()).slice(0, 350)))
  return response.status() === 204 ? null : response.json()
}
const made = {}
const delay = (ms) => new Promise((done) => setTimeout(done, ms))
async function until(fn, limit = 40_000) {
  const end = Date.now() + limit
  let last
  while (Date.now() < end) {
    last = await fn()
    if (last) return last
    await delay(350)
  }
  assert.fail('Expected mock evidence or delivery event did not arrive before timeout: ' + String(last))
}
async function callback(kind, path, data, expected = 200, invalid = false) {
  const now = String(Math.floor(Date.now() / 1000))
  const raw = Buffer.from(JSON.stringify(data))
  const extra = {}
  if (kind === 'dingtalk') {
    extra.timestamp = String(Date.now())
    extra.sign = createHmac('sha256', fixtureConfig.ding_secret).update(extra.timestamp + '\n' + fixtureConfig.ding_secret).digest('base64')
    if (invalid) extra.sign = 'invalid-signature'
  }
  if (kind === 'discord') {
    extra['x-signature-timestamp'] = now
    extra['x-signature-ed25519'] = invalid ? '00'.repeat(64) : sign(null, Buffer.concat([Buffer.from(now), raw]), privateKey).toString('hex')
  }
  return checked(await fetch(web + path, { method: 'POST', headers: { 'Content-Type': 'application/json', ...extra }, body: raw }), expected)
}
const feishu = (id, text, chat = 'p5_feishu_default') => ({
  schema: '2.0', header: { event_id: id, event_type: 'im.message.receive_v1', token: feishuToken, app_id: fixtureConfig.feishu_app },
  event: { sender: { sender_type: 'user', sender_id: { open_id: 'p5_feishu_sender' } }, message: {
    message_id: id, message_type: 'text', chat_id: chat, chat_type: 'p2p', content: JSON.stringify({ text }),
  } },
})
const ding = (id, text) => ({ msgId: id, msgtype: 'text', robotCode: fixtureConfig.ding_code, conversationId: 'cid-p5',
  conversationType: '2', senderStaffId: 'p5_ding_sender', isInAtList: true, text: { content: text } })
const discord = (id, text) => ({ id, type: 2, application_id: fixtureConfig.discord_app, token: 'p5-fixture-interaction-' + id,
  guild_id: '2001', channel_id: '2002', member: { user: { id: '2003' } }, data: { name: 'ask', options: [{ name: 'message', type: 3, value: text }] } })

let verified = false
try {
  await page.goto(web + '/w/' + workspace.id + '/agents')
  const sidebar = page.getByRole('link', { name: '外部渠道', exact: true }).filter({ visible: true })
  await sidebar.first().click()
  assert(page.url().includes('/channel'))
  await page.getByRole('heading', { name: '外部渠道', exact: true }).waitFor()
  for (const kind of Object.keys(names)) {
    await button('新建渠道').click()
    const dialog = page.getByRole('dialog', { name: '新建渠道' })
    await dialog.getByLabel('渠道名称', { exact: true }).fill(names[kind])
    await dialog.getByLabel('渠道平台', { exact: true }).selectOption(kind)
    for (const [field, value] of Object.entries(details[kind])) {
      const input = dialog.getByLabel(field, { exact: true })
      assert.equal(await input.getAttribute('type'), 'password')
      await input.fill(value)
    }
    await dialog.getByLabel('默认智能体', { exact: true }).selectOption(primary.id)
    made[kind] = await action('/ai/channels', 'POST', () => button('保存渠道', dialog).click(), 201)
    await row(kind).waitFor()
    await dialog.waitFor({ state: 'hidden' })
    assert(!keys.some((secret) => JSON.stringify(made[kind]).includes(secret)))
  }
  await page.getByLabel('平台筛选').selectOption('discord')
  await row('feishu').waitFor({ state: 'hidden' })
  await page.reload()
  await row('discord').waitFor()
  assert.equal(await page.getByLabel('平台筛选').inputValue(), 'discord')
  await page.getByLabel('平台筛选').selectOption('')
  await row('feishu').waitFor()
  for (const val of keys) assert(!(await page.content()).includes(val))
  const listing = await json('/ai/channels', { headers: headers(workspace.id) })
  assert(!keys.some((value) => JSON.stringify(listing).includes(value)))
  await button('编辑', row('feishu')).click()
  const edit = page.getByRole('dialog', { name: '编辑渠道' })
  assert.equal(await edit.getByLabel('App Secret', { exact: true }).inputValue(), '')
  await edit.getByLabel('渠道名称', { exact: true }).fill('P5 飞书客服（保留凭据）')
  await action('/ai/channels/' + made.feishu.id, 'PATCH', () => button('保存渠道', edit).click(), 200)
  names.feishu = 'P5 飞书客服（保留凭据）'
  await row('feishu').waitFor()
  console.log('PASS browser creation, masked inputs, reload, URL filter and blank secret edit')

  await button('路由规则', row('feishu')).click()
  const rules = page.getByRole('dialog', { name: '路由规则' })
  await rules.getByRole('textbox', { name: 'Webhook 回调地址' }).waitFor()
  await button('添加规则', rules).click()
  await rules.getByLabel('聊天 ID', { exact: true }).fill('p5_route')
  await rules.getByLabel('消息前缀').fill('route:')
  await rules.getByLabel('目标智能体').selectOption(second.id)
  await rules.getByLabel('优先级').fill('10')
  const rule = await action('/routes', 'POST', () => button('保存规则', rules).click(), 201)
  await waitText('优先级 10', rules)
  await page.keyboard.press('Escape')
  await rules.waitFor({ state: 'hidden' })
  for (const kind of Object.keys(made)) {
    await action('/ai/channels/' + made[kind].id, 'PATCH', () => button('启用', row(kind)).click(), 200)
    await waitText('运行中', row(kind))
    const health = await action('/sync', 'POST', () => button('连通性检查', row(kind)).click(), 200)
    assert.equal(health.sync_status, 'healthy', health.last_error)
    await waitText('Worker 健康', row(kind))
  }
  console.log('PASS priority routing and signed worker connectivity checks for the three platforms')

  const baseline = (await checked(await fetch(fixture + '/evidence'))).length
  assert.deepEqual(await callback('feishu', made.feishu.webhook_path, { type: 'url_verification', token: feishuToken, challenge: 'p5-challenge' }), { challenge: 'p5-challenge' })
  assert.deepEqual(await callback('discord', made.discord.webhook_path, { type: 1 }), { type: 1 })
  await callback('feishu', made.feishu.webhook_path, { ...feishu('rejected', 'invalid'), header: { token: 'incorrect' } }, 401)
  await callback('dingtalk', made.dingtalk.webhook_path, ding('rejected', 'invalid'), 401, true)
  await callback('discord', made.discord.webhook_path, { type: 1 }, 401, true)
  const readEvents = (kind) => json('/ai/channels/' + made[kind].id + '/events', { headers: headers(workspace.id) })
  const delivered = async (kind, id) => until(async () => (await readEvents(kind)).items.find((item) => {
    if (item.external_message_id === id && item.status === 'failed') assert.fail(kind + ' ' + item.error_summary)
    return item.external_message_id === id && item.direction === 'outbound' && item.status === 'delivered'
  }))
  const routedId = synthetic('route')
  const firstId = synthetic('first')
  const replayId = synthetic('follow')
  const discordId = synthetic('discord')
  const dingId = synthetic('dingtalk')
  await callback('feishu', made.feishu.webhook_path, feishu(firstId, 'P5 first'))
  const first = await delivered('feishu', firstId)
  await callback('feishu', made.feishu.webhook_path, feishu(replayId, 'P5 second turn'))
  assert.equal((await delivered('feishu', replayId)).session_id, first.session_id)
  await callback('feishu', made.feishu.webhook_path, feishu(routedId, 'route: P5 special case', 'p5_route'))
  const routed = await delivered('feishu', routedId)
  assert.equal(routed.route_id, rule.id)
  assert.equal(routed.agent_id, second.id)
  assert.notEqual(routed.session_id, first.session_id)
  await callback('dingtalk', made.dingtalk.webhook_path, ding(dingId, 'P5 DingTalk inbound'))
  assert.deepEqual(await callback('discord', made.discord.webhook_path, discord(discordId, 'P5 Discord inbound')), { type: 5 })
  await Promise.all([delivered('dingtalk', dingId), delivered('discord', discordId)])
  await callback('feishu', made.feishu.webhook_path, feishu(firstId, 'P5 first'))
  const evidence = (await checked(await fetch(fixture + '/evidence'))).slice(baseline)
  assert.equal(evidence.length, 5)
  assert(evidence.some((event) => event.platform === 'feishu' && event.text.includes('secondary')))
  assert(evidence.some((event) => event.platform === 'feishu' && event.text.includes('(2 turns)')))
  assert(evidence.some((event) => event.platform === 'discord' && event.text.includes('P5 Discord inbound')))
  assert(evidence.some((event) => event.platform === 'dingtalk' && event.text.includes('P5 DingTalk inbound')))
  for (const kind of Object.keys(made)) {
    await button('事件日志', row(kind)).click()
    const log = page.getByRole('dialog', { name: '事件日志' })
    await waitText('已送达', log)
    await log.getByRole('link', { name: '打开会话' }).first().waitFor()
    if (kind === 'feishu') await waitText('命中规则 · 优先级 10', log)
    await delay(900)
    await page.keyboard.press('Escape')
    await log.waitFor({ state: 'hidden' })
  }
  console.log('PASS signed callbacks, rejected signatures, real AgentScope turns, Gateway, session reuse, dedupe, and mock outbound delivery')

  await json('/ai/channels/' + made.discord.id, { headers: headers(other.id) }, 404)
  const path = new URL(web + made.discord.webhook_path)
  path.searchParams.set('workspace', other.id)
  await callback('discord', path.pathname + path.search, { type: 1 }, 404)
  await action('/ai/channels/' + made.discord.id, 'PATCH', () => button('停用', row('discord')).click(), 200)
  await waitText('已停用', row('discord'))
  await callback('discord', made.discord.webhook_path, discord(synthetic('disabled'), 'Disabled'), 404)
  await button('删除', row('discord')).click()
  await action('/ai/channels/' + made.discord.id, 'DELETE', () => button('确认删除', page.getByRole('alertdialog')).click(), 204)
  await row('discord').waitFor({ state: 'hidden' })
  await callback('discord', made.discord.webhook_path, { type: 1 }, 404)
  assert.deepEqual(errors, [])
  console.log('PASS cross-workspace isolation and disabled/deleted ingress cleanup')
  await delay(1000)
  verified = true
} finally {
  if (!verified) await page.screenshot({ path: resolve(root, 'p5-failure.png') }).catch(() => undefined)
  await context.close()
  await browser.close()
}
await mkdir(dir, { recursive: true })
await copyFile(await video.path(), artifact)
const bytes = await readFile(artifact)
const verifier = await chromium.launch({ headless: true, channel: 'msedge', args: ['--autoplay-policy=no-user-gesture-required'] })
try {
  const playback = await verifier.newPage()
  await playback.goto(pathToFileURL(artifact).href)
  const metrics = await playback.evaluate(async () => {
    const video = document.querySelector('video')
    if (!video) throw new Error('Browser did not load the recording')
    video.muted = true
    video.playbackRate = 4
    await new Promise((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error('Recording did not play to ended')), 60_000)
      video.addEventListener('ended', () => { clearTimeout(timeout); resolve() }, { once: true })
      video.addEventListener('error', () => { clearTimeout(timeout); reject(new Error('Playback failed')) }, { once: true })
      if (video.ended) { clearTimeout(timeout); resolve() } else video.play().catch(reject)
    })
    const quality = video.getVideoPlaybackQuality()
    return { ended: video.ended, duration: Number.isFinite(video.duration) ? video.duration : video.currentTime,
      width: video.videoWidth, height: video.videoHeight, frames: quality.totalVideoFrames, droppedFrames: quality.droppedVideoFrames }
  })
  assert(metrics.ended && metrics.frames > 0 && metrics.duration > 0)
  assert.equal(metrics.width, viewport.width)
  assert.equal(metrics.height, viewport.height)
  console.log(JSON.stringify({ artifact, bytes: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex'), ...metrics }))
} finally { await verifier.close() }
