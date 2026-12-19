import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { copyFile, mkdir, readFile, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright'

const web = process.env.P3_WEB_URL ?? 'http://127.0.0.1:15284'
const upstream = process.env.P3_UPSTREAM_URL ?? 'http://127.0.0.1:18223'
const root = process.env.P3_FIXTURE_DIR ?? resolve(tmpdir(), 'synapse-p3-e2e')
const out = fileURLToPath(new URL('../../../../docs/verification/artifacts/p3/', import.meta.url))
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

const login = await json('/login/access-token', { method: 'POST', body: new URLSearchParams({ username: 'p3@example.com', password: pass }) })
const auth = { Authorization: 'Bearer ' + login.access_token }
const headersFor = id => ({ ...auth, 'Content-Type': 'application/json', ...(id ? { 'X-Workspace-ID': id } : {}) })
const post = (path, body, id) => json(path, { headers: headersFor(id), method: 'POST', body: JSON.stringify(body) })
const createSpace = (label, slug) => post('/workspaces', { name: label + ' ' + stamp, slug })
const workspace = await createSpace('P3 Observatory', 'p3-' + stamp)
const other = await createSpace('P3 Separate Workspace', 'p3-other-' + stamp)
const scoped = headersFor(workspace.id)
const otherScoped = headersFor(other.id)
const provider = await post('/gateway/providers', { name: 'P3 fixture', slug: 'p3-' + stamp, protocol: 'openai_compatible',
  base_url: upstream + '/v1', api_key: 'fixture-p3-' + stamp, models: ['p3-chat', 'p3-embed'], timeout_seconds: 30 }, workspace.id)
const model = 'p3-chat-' + stamp
await post('/gateway/groups', { name: model, slug: model, members: [{ provider_id: provider.id, model_id: 'p3-chat' }] }, workspace.id)
async function credential(space) {
  const key = await post('/gateway/keys', { name: model, workspace_id: space.id, allowed_groups: [model] }, space.id)
  return post('/ai/credentials', { name: model, api_key: key.raw_key, scope: 'workspace' }, space.id)
}
const cred = await credential(workspace)
const otherCred = await credential(other)
const otherAgent = await post('/ai/agents', { name: 'Isolation Control', reme: { enabled: true, mode: 'agent_control' } }, other.id)
const session = (space, agent, credential, name) => post('/ai/sessions', { name, agent_id: agent.id, credential_id: credential.id, model }, space.id)
const nativePath = id => '/ai/sessions/' + id
const base = id => web + '/w/' + id

await mkdir(out, { recursive: true })
const browser = await chromium.launch({ headless: false, channel: 'msedge', slowMo: 65 })
const viewport = { width: 1360, height: 900 }
const context = await browser.newContext({ viewport, recordVideo: { dir: root, size: viewport } })
await context.addInitScript(({ token, key, tenant }) => {
  localStorage.setItem(key, token)
  localStorage.setItem('synapse:tenant-id', tenant)
}, { token: login.access_token, key: tokenKey, tenant: workspace.tenant_id })
const page = await context.newPage()
page.setDefaultTimeout(10000)
const video = page.video()
const pageErrors = []
page.on('pageerror', error => pageErrors.push(error.message))
const button = (name, within = page) => within.getByRole('button', { name, exact: typeof name === 'string' })
const exact = (value, within = page) => within.getByText(value, { exact: true })
const visible = (locator, timeout = 25000) => locator.waitFor({ state: 'visible', timeout })
const label = name => page.getByLabel(new RegExp('^' + name))
const toggle = name => page.getByRole('checkbox', { name, exact: true })
const pause = () => page.waitForTimeout(700)
const progress = line => console.log('PASS', line)
async function poll(description, read, condition) {
  const deadline = Date.now() + 25000
  let value
  do {
    value = await read()
    if (condition(value)) return value
    await new Promise(done => setTimeout(done, 300))
  } while (Date.now() < deadline)
  throw new Error(description + ' timed out: ' + JSON.stringify(value).slice(0, 1600))
}
async function agentSave(method, code) {
  const [res] = await Promise.all([
    page.waitForResponse(r => /\/ai\/agents(?:\/[^/?]+)?$/.test(r.url()) && r.request().method() === method),
    button('保存智能体').click(),
  ])
  assert.equal(res.status(), code, await res.text())
  return res.json()
}
async function sections() {
  for (const name of ['对话与生成参数', '权限与安全模式', '团队与中间件']) {
    const summary = page.locator('summary').filter({ hasText: name })
    if (!await summary.evaluate(el => el.parentElement.open)) await summary.click()
    assert(await summary.evaluate(el => el.parentElement.open), 'Could not expand ' + name)
  }
}
async function chat(space, sess) {
  await page.goto(base(space.id) + '/chat?sessionId=' + sess.id)
  await visible(page.getByRole('heading', { name: sess.name, exact: true }))
}
async function turn(prompt, reply) {
  await page.getByRole('textbox', { name: '发送对话消息' }).fill(prompt)
  await button('发送').click()
  await visible(exact(reply), 35000)
}
async function panel(name) {
  await button(new RegExp('^' + name)).click()
  return page.getByRole('dialog', { name, exact: true })
}
const closePanel = () => page.keyboard.press('Escape')
const observe = s => json(nativePath(s.id) + '/observations', { headers: scoped }).then(x => x.items)
const policy = name => json('/ai/tool-policies', { headers: scoped, method: 'PUT', body: JSON.stringify({ tool_name: name, action: 'allow' }) })

let passed = false
try {
  const agentName = 'P3 Observatory Agent'
  await page.goto(base(workspace.id) + '/agent-library')
  await button('新建智能体').click()
  await label('智能体名称').fill(agentName)
  await sections()
  await label('最大推理轮数').fill('12')
  await label('权限模式').selectOption('accept_edits')
  for (const name of ['启用智能体团队', '启用 ReMe 长期记忆', '启用回复预算', '启用回复追踪']) await toggle(name).check()
  await label('记忆检索方式').selectOption('agent_control')
  await label('加权 token 预算').fill('600')
  const created = await agentSave('POST', 201)
  assert.equal(created.chat_config.react_config.max_iters, 12)
  assert.equal(created.permission_mode, 'accept_edits')
  for (const settings of [created.team, created.reme, created.reply_budget]) assert(settings.enabled)
  assert(created.tracing_enabled)
  const card = page.locator('[data-slot="card"]').filter({ hasText: agentName })
  await button('编辑', card).click()
  await sections()
  await label('最大推理轮数').fill('14')
  await label('权限模式').selectOption('dont_ask')
  await label('团队成员上限').fill('2')
  await label('每次检索记忆条数').fill('3')
  await label('加权 token 预算').fill('500')
  await agentSave('PATCH', 200)
  await page.reload()
  await button('编辑', card).click()
  await sections()
  for (const [name, value] of [['最大推理轮数', '14'], ['权限模式', 'dont_ask'], ['团队成员上限', '2'],
    ['记忆检索方式', 'agent_control'], ['每次检索记忆条数', '3'], ['加权 token 预算', '500']]) assert.equal(await label(name).inputValue(), value)
  for (const name of ['启用智能体团队', '启用 ReMe 长期记忆', '启用回复预算', '启用回复追踪']) assert(await toggle(name).isChecked())
  await pause()
  progress('Agent v2 settings created, edited and persisted after browser reload')

  for (const name of ['TeamCreate', 'AgentCreate', 'TeamSay', 'memory_search']) await policy(name)
  const team = await session(workspace, created, cred, 'P3 Team Session')
  await chat(workspace, team)
  await turn('P3 team: create the observatory team and delegate the spectra count.', 'P3 team complete: task delivered to spectrograph.')
  const teamPath = nativePath(team.id) + '/team'
  const roster = await poll('team roster', () => json(teamPath, { headers: scoped }), x => x.members.some(m => m.name === 'spectrograph'))
  const child = roster.members.find(m => m.name === 'spectrograph')
  const transcriptPath = teamPath + '/' + child.session_id + '/messages'
  await poll('worker transcript', () => json(transcriptPath, { headers: scoped }), x => x.items.some(m => m.text.includes('17 usable spectra')))
  await poll('TeamSay evidence', () => observe(team), list => list.some(x => x.kind === 'team_message' && x.sender === 'spectrograph' && x.text.includes('17 usable spectra')))
  let dialog = await panel('智能体团队')
  await visible(exact('P3 Observatory Team', dialog))
  await dialog.getByText(/^spectrograph · 新建/).click()
  await visible(exact('P3 transcript: reduced 17 usable spectra.', dialog))
  await visible(exact('P3 worker report: 17 usable spectra.', dialog))
  await pause()
  await closePanel()
  await json(transcriptPath, { headers: otherScoped }, 404)
  await json(teamPath + '/foreign-child/messages', { headers: scoped }, 404)
  progress('Native team, worker TeamSay and private worker transcript')

  const fact = 'cobalt telescope ' + stamp
  const a = await session(workspace, created, cred, 'P3 ReMe Session A')
  const b = await session(workspace, created, cred, 'P3 ReMe Session B')
  const isolated = await session(other, otherAgent, otherCred, 'P3 Isolation Control')
  const memoryPath = '/ai/memory?q=' + encodeURIComponent(stamp)
  await chat(workspace, a)
  await turn('P3 remember my observatory preference: ' + fact, 'P3 memory input recorded.')
  await poll('ReMe write-back', () => json(memoryPath, { headers: scoped }), x => x.items.some(m => m.text === fact))
  await poll('ReMe saved event', () => observe(a), list => list.some(x => x.kind === 'memory' && x.status === 'saved'))
  await chat(workspace, b)
  await turn('P3 recall my observatory preference from earlier conversations.', 'P3 recall: ' + fact)
  dialog = await panel('长期记忆')
  await visible(exact(fact, dialog))
  await pause()
  await chat(other, isolated)
  await turn('P3 recall my observatory preference from earlier conversations.', 'P3 recall: no saved observatory fact')
  dialog = await panel('长期记忆')
  await visible(exact('尚无已保存的记忆。', dialog))
  assert.deepEqual((await json(memoryPath, { headers: otherScoped })).items, [])
  await pause()
  progress('Native ReMe write-back, recall from Session B and workspace isolation')

  const budget = await session(workspace, created, cred, 'P3 Budget and Trace')
  await chat(workspace, budget)
  await turn('P3 budget: start the staged token-budget test.', 'P3 budget complete: concise final answer.')
  await visible(page.getByText(/已达到本轮回复预算（500 加权 token）/))
  const obs = await poll('span summary', () => observe(budget), list => list.some(x => x.kind === 'trace' && x.spans.some(s => s.operation === 'execute_tool')))
  const trace = obs.find(x => x.kind === 'trace' && x.spans.some(s => s.operation === 'execute_tool'))
  assert.match(trace.trace_id, /^[a-f0-9]{32}$/)
  assert(trace.spans.some(s => s.operation === 'invoke_agent') && trace.spans.some(s => s.operation === 'chat'))
  assert(obs.some(x => x.kind === 'budget' && x.status === 'wrapping_up' && x.limit === 500 && x.weighted_tokens >= 500))
  dialog = await panel('回复追踪')
  await exact(trace.trace_id, dialog).click()
  await visible(dialog.getByText(/^invoke_agent ·/))
  await visible(dialog.getByText(/^execute_tool ·/).first())
  await pause()
  progress('Native trace ' + trace.trace_id + ' with ' + trace.spans.length + ' spans and graceful weighted budget wrap-up')

  const after = await evidence()
  const diff = Object.fromEntries(Object.entries(after).map(([key, value]) => [key, value - (before[key] ?? 0)]))
  for (const name of ['team_create', 'agent_create', 'leader_say', 'worker_say', 'daily_write', 'memory_search', 'recall_hit', 'recall_miss', 'budget_high_usage', 'budget_wrap']) {
    assert(diff[name] > 0, 'Missing model fixture evidence for ' + name)
  }
  assert.equal(diff.memory_search, 2, 'Both workspace turns must ask ReMe to search')
  assert.deepEqual(pageErrors, [])
  console.log('FIXTURE', JSON.stringify(diff))
  passed = true
} finally {
  if (!passed) await page.screenshot({ path: resolve(root, 'p3-failure.png'), fullPage: true }).catch(() => undefined)
  await context.close()
  try {
    if (passed) {
      const path = resolve(out, 'p3-agentscope-team-reme.webm')
      await copyFile(await video.path(), path)
      const playback = await browser.newPage()
      await playback.route('http://p3-video.local/recording.webm', route => route.fulfill({ path, contentType: 'video/webm' }))
      await playback.route('http://p3-video.local/', route => route.fulfill({ contentType: 'text/html', body: '<video src="/recording.webm" muted></video>' }))
      await playback.goto('http://p3-video.local/')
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
