import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { copyFile, mkdir, readFile, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright'

const web = process.env.P4_WEB_URL ?? 'http://127.0.0.1:15285'
const upstream = process.env.P4_UPSTREAM_URL ?? 'http://127.0.0.1:18233'
const root = process.env.P4_FIXTURE_DIR ?? resolve(tmpdir(), 'synapse-p4-e2e')
const out = fileURLToPath(new URL('../../../../docs/verification/artifacts/p4/', import.meta.url))
const stamp = Date.now().toString(36)
const pass = (await readFile(resolve(root, 'login-password'), 'utf8')).trim()
const tokenKey = (await readFile(new URL('../../src/stores/auth-store.ts', import.meta.url), 'utf8')).match(/const ACCESS_TOKEN_KEY = '([^']+)'/)[1]
const evidence = async () => {
  const res = await fetch(upstream + '/evidence')
  assert(res.ok)
  return res.json()
}
const before = await evidence()

async function json(path, options = {}, status) {
  const res = await fetch(web + '/api/v1' + path, options)
  const raw = await res.text()
  assert(status === undefined ? res.ok : res.status === status, path + ' ' + res.status + ' ' + raw.slice(0, 600))
  return raw ? JSON.parse(raw) : null
}

const login = await json('/login/access-token', { method: 'POST', body: new URLSearchParams({ username: 'p4@example.com', password: pass }) })
const auth = { Authorization: 'Bearer ' + login.access_token }
const headersFor = id => ({ ...auth, 'Content-Type': 'application/json', ...(id ? { 'X-Workspace-ID': id } : {}) })
const post = (path, body, id) => json(path, { headers: headersFor(id), method: 'POST', body: JSON.stringify(body) })
const createSpace = (label, slug) => post('/workspaces', { name: label + ' ' + stamp, slug })
const workspace = await createSpace('P4 Media and Scheduling', 'p4-' + stamp)
const other = await createSpace('P4 Separate Workspace', 'p4-other-' + stamp)
const scoped = headersFor(workspace.id)
const otherScoped = headersFor(other.id)
const model = 'p4-chat-' + stamp
const asrModel = 'p4-asr-' + stamp
const ttsModel = 'p4-tts-' + stamp
const provider = await post('/gateway/providers', { name: 'P4 deterministic audio/vision fixture', slug: 'p4-' + stamp, protocol: 'openai_compatible',
  base_url: upstream + '/v1', api_key: 'fixture-key-' + stamp, models: ['p4-chat', 'p4-asr', 'p4-tts'], timeout_seconds: 30 }, workspace.id)
for (const [group, providerModel] of [[model, 'p4-chat'], [asrModel, 'p4-asr'], [ttsModel, 'p4-tts']]) {
  await post('/gateway/groups', { name: group, slug: group, members: [{ provider_id: provider.id, model_id: providerModel }] }, workspace.id)
}
const key = await post('/gateway/keys', { name: model, workspace_id: workspace.id, allowed_groups: [model, asrModel, ttsModel] }, workspace.id)
const cred = await post('/ai/credentials', { name: model, api_key: key.raw_key, scope: 'workspace' }, workspace.id)
const agent = await post('/ai/agents', { name: 'P4 Media Agent', default_credential_id: cred.id, default_model: model }, workspace.id)
const chat = await post('/ai/sessions', { name: 'P4 Media Test', agent_id: agent.id, credential_id: cred.id, model }, workspace.id)
const headers = headersFor(workspace.id)
const location = web + '/w/' + workspace.id
const wav = Buffer.alloc(44 + 1600)
wav.write('RIFF', 0); wav.writeUInt32LE(wav.length - 8, 4); wav.write('WAVEfmt ', 8)
wav.writeUInt32LE(16, 16); wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22)
wav.writeUInt32LE(8000, 24); wav.writeUInt32LE(16000, 28); wav.writeUInt16LE(2, 32)
wav.writeUInt16LE(16, 34); wav.write('data', 36); wav.writeUInt32LE(1600, 40)
for (let p = 44; p < wav.length; p += 2) wav.writeInt16LE(Math.round(500 * Math.sin(p / 8)), p)
const hash = data => createHash('sha256').update(data).digest('hex')
const viewport = { width: 1360, height: 900 }
await mkdir(out, { recursive: true })
const browser = await chromium.launch({ headless: false, channel: 'msedge', slowMo: 60 })
const context = await browser.newContext({ viewport, recordVideo: { dir: root, size: viewport } })
await context.addInitScript(({ token, key, tenant }) => {
  localStorage.setItem(key, token)
  localStorage.setItem('synapse:tenant-id', tenant)
}, { token: login.access_token, key: tokenKey, tenant: workspace.tenant_id })
const page = await context.newPage()
page.setDefaultTimeout(12000)
const video = page.video()
const pageErrors = []
page.on('pageerror', error => pageErrors.push(error.message))
const button = (name, within = page) => within.getByRole('button', { name, exact: true })
const visible = (locator, timeout = 20000) => locator.waitFor({ state: 'visible', timeout })
const result = async (suffix, method, action, status) => {
  const [response] = await Promise.all([
    page.waitForResponse(r => new URL(r.url()).pathname.endsWith(suffix) && r.request().method() === method, { timeout: 45000 }),
    action(),
  ])
  assert.equal(response.status(), status, suffix + ' ' + (response.status() === status ? '' : await response.text()))
  return response
}
let passed = false
try {
  await page.goto(location + '/chat?sessionId=' + chat.id)
  const input = page.getByRole('textbox', { name: '发送对话消息' })
  await visible(input)
  const png = Buffer.from(await page.evaluate(() => {
    const canvas = document.createElement('canvas'); canvas.width = 48; canvas.height = 32
    const draw = canvas.getContext('2d'); draw.fillStyle = '#078a84'; draw.fillRect(0, 0, 48, 32)
    draw.fillStyle = '#f9be5c'; draw.fillRect(6, 4, 20, 18)
    return canvas.toDataURL('image/png').split(',')[1]
  }), 'base64')
  const [imagePicker] = await Promise.all([page.waitForEvent('filechooser'), button('上传图片/附件').click()])
  await imagePicker.setFiles({ name: 'p4-verification.png', mimeType: 'image/png', buffer: png })
  await visible(button('移除图片 p4-verification.png'))
  await input.fill('P4 image: read the dimensions in this PNG.')
  await button('发送').click()
  await visible(page.getByText('P4 fixture received a 48 × 32 PNG.', { exact: true }))
  await visible(page.getByRole('log').getByRole('img', { name: 'p4-verification.png' }))
  assert((await evidence()).slice(before.length).some(e => e.kind === 'chat' && e.images.some(image => image.sha256 === hash(png))))
  const imageHistory = await json('/ai/sessions/' + chat.id + '/messages', { headers })
  const withImage = imageHistory.items.find(item => item.attachments?.length)
  assert(withImage && !withImage.content.some(block => block.type === 'data'))
  assert.equal(withImage.attachments[0].size_bytes, png.length)
  const imagePath = '/ai/sessions/' + chat.id + '/messages/' + withImage.id + '/attachments/' + withImage.attachments[0].index
  const denied = await fetch(web + '/api/v1' + imagePath, { headers: headersFor(other.id) })
  assert.equal(denied.status, 404)
  await page.reload()
  await visible(page.getByRole('link', { name: '打开图片 p4-verification.png' }))
  await page.waitForFunction(() => [...document.querySelectorAll('img')].some(img => img.alt === 'p4-verification.png' && img.naturalWidth === 48))
  console.log('PASS PNG upload, native DataBlock, exact upstream bytes, persisted thumbnail, cross-workspace 404')

  await page.getByText('音频模型与声音设置', { exact: true }).click()
  await page.getByLabel('转写模型').fill(asrModel)
  await page.getByLabel('朗读模型').fill(ttsModel)
  const [audioPicker] = await Promise.all([page.waitForEvent('filechooser'), button('语音转文字 (ASR)').click()])
  await result('/ai/audio/transcriptions', 'POST', () => audioPicker.setFiles({ name: 'p4-verification.wav', mimeType: 'audio/wav', buffer: wav }), 200)
  await page.waitForFunction(() => document.querySelector('textarea')?.value === 'P4 transcription from the WAV fixture.')
  await input.fill('P4 transcription, edited in the composer.')
  await button('发送').click()
  await visible(page.getByText('P4 fixture confirmed the edited transcript.', { exact: true }))
  assert((await evidence()).slice(before.length).some(e => e.kind === 'asr' && e.sha256 === hash(wav) && e.model === 'p4-asr'))
  console.log('PASS WAV upload, Gateway ASR, editable composer without auto-send')

  const speaker = button('朗读', page.getByRole('log')).last()
  const audioResponse = await result('/ai/audio/speech', 'POST', () => speaker.click(), 200)
  assert.equal(audioResponse.headers()['content-type'], 'audio/wav')
  assert.equal(audioResponse.headers()['cache-control'], 'no-store')
  assert.equal((await audioResponse.body()).subarray(0, 4).toString(), 'RIFF')
  await page.waitForFunction(() => [...document.querySelectorAll('audio')].some(a => !a.paused && a.currentTime > 0.15))
  await result('/ai/audio/speech', 'POST', () => button('朗读', page.getByRole('log')).first().click(), 200)
  await page.waitForFunction(() => document.querySelectorAll('audio').length === 1 && !document.querySelector('audio').paused)
  await button('停止朗读').click()
  assert.equal(await page.locator('audio').count(), 0)
  console.log('PASS real WAV playback, single active player and stop')

  await page.goto(location + '/schedule')
  const create = async (mode, tz, invalid) => {
    await button('新建定时任务').first().click()
    const dialog = page.getByRole('dialog')
    await dialog.getByLabel('任务名称').fill('P4 ' + mode)
    await dialog.getByLabel('执行提示词').fill('P4 scheduled run ' + mode)
    await dialog.getByLabel('会话模式').selectOption(mode)
    await dialog.getByLabel('IANA 时区').fill(tz)
    await dialog.getByLabel('Cron 表达式').fill('15 9 * * 1-5')
    if (invalid) {
      await dialog.getByLabel('Cron 表达式').fill('61 9 * * 1-5')
      await result('/ai/schedules', 'POST', () => button('保存任务', dialog).click(), 422)
      await visible(dialog.getByRole('alert').getByText(/五段 Cron/))
      await dialog.getByLabel('Cron 表达式').fill('15 9 * * 1-5')
      await dialog.getByLabel('IANA 时区').fill('Mars/Olympus')
      await result('/ai/schedules', 'POST', () => button('保存任务', dialog).click(), 422)
      await visible(dialog.getByRole('alert').getByText(/无效的 IANA 时区/))
      await dialog.getByLabel('IANA 时区').fill(tz)
    }
    await visible(dialog.getByText(/^下次执行 /))
    const response = await result('/ai/schedules', 'POST', () => button('保存任务', dialog).click(), 201)
    return response.json()
  }
  const runTwice = async (schedule, expectSame) => {
    const title = page.getByText(schedule.name, { exact: true })
    const card = page.locator('[data-slot="card"]').filter({ has: title })
    const ids = []
    for (let run = 0; run < 2; run++) {
      const response = await result('/' + schedule.id + '/run', 'POST', () => button('立即执行', card).click(), 200)
      const dispatch = await response.json()
      assert.equal(dispatch.status, 'succeeded', JSON.stringify(dispatch))
      ids.push(dispatch.session_id)
    }
    assert(ids.every(Boolean))
    assert.equal(ids[0] === ids[1], expectSame)
    await button('执行记录', card).click()
    const drawer = page.getByRole('dialog')
    await visible(drawer.getByRole('link', { name: '打开本次会话' }).first())
    const links = await drawer.getByRole('link', { name: '打开本次会话' }).evaluateAll(elements => elements.map(x => new URL(x.href).searchParams.get('sessionId')))
    assert.deepEqual(links, ids.toReversed())
    const history = await json('/ai/schedules/' + schedule.id + '/runs', { headers })
    assert.deepEqual(history.items.map(item => item.session_id), ids.toReversed())
    await drawer.getByRole('link', { name: '打开本次会话' }).first().click()
    await visible(page.getByText('P4 cron session contains ' + (expectSame ? 2 : 1) + ' user turn(s).', { exact: true }))
    const messages = await json('/ai/sessions/' + ids[1] + '/messages', { headers })
    assert.equal(messages.items.filter(msg => msg.role === 'user').length, expectSame ? 2 : 1)
    await page.goto(location + '/schedule')
    return ids
  }
  const stateful = await create('stateful', 'Asia/Shanghai', true)
  const statefulIds = await runTwice(stateful, true)
  const stateless = await create('stateless', 'UTC', false)
  const statelessIds = await runTwice(stateless, false)
  console.log('PASS cron inline 422, stateful ' + statefulIds.join(',') + ', stateless ' + statelessIds.join(','))
  console.log('FIXTURE', JSON.stringify((await evidence()).slice(before.length)))
  assert.deepEqual(pageErrors, [])
  passed = true
} finally {
  if (!passed) await page.screenshot({ path: resolve(root, 'p4-failure.png'), fullPage: true }).catch(() => undefined)
  await context.close()
  try {
    if (passed) {
      const path = resolve(out, 'p4-agentscope-multimodal-cron.webm')
      await copyFile(await video.path(), path)
      const playback = await browser.newPage()
      await playback.route('http://p4-video.local/recording.webm', route => route.fulfill({ path, contentType: 'video/webm' }))
      await playback.route('http://p4-video.local/', route => route.fulfill({ contentType: 'text/html', body: '<video src="/recording.webm" muted></video>' }))
      await playback.goto('http://p4-video.local/')
      const result = await playback.evaluate(async () => {
        const video = document.querySelector('video')
        const ended = new Promise((resolve, reject) => {
          video.addEventListener('ended', resolve, { once: true })
          video.addEventListener('error', () => reject(new Error(video.error?.message)), { once: true })
          setTimeout(() => reject(new Error('Playback timeout')), 120000)
        })
        await video.play()
        await ended
        const { totalVideoFrames, droppedVideoFrames } = video.getVideoPlaybackQuality()
        return { ended: video.ended, duration: video.duration, width: video.videoWidth, height: video.videoHeight, frames: totalVideoFrames, dropped: droppedVideoFrames }
      })
      assert(result.ended && result.duration > 1 && result.frames > 0)
      assert.equal(result.width, viewport.width)
      assert.equal(result.height, viewport.height)
      console.log('VIDEO', path, (await stat(path)).size, createHash('sha256').update(await readFile(path)).digest('hex'))
      console.log('PLAYBACK', JSON.stringify(result))
    }
  } finally {
    await browser.close()
  }
}
