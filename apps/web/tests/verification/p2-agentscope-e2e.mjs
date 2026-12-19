import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { copyFile, mkdir, readFile, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright'

const web = process.env.P2_WEB_URL ?? 'http://127.0.0.1:15283'
const upstream = process.env.P2_UPSTREAM_URL ?? 'http://127.0.0.1:18213'
const root = process.env.P2_FIXTURE_DIR ?? resolve(tmpdir(), 'synapse-p2-e2e')
const repo = fileURLToPath(new URL('../../../../', import.meta.url))
const out = resolve(repo, 'docs/verification/artifacts/p2')
const run = 'p2-' + Date.now().toString(36)
const marker = 'p2-verify-' + run
const pass = (await readFile(resolve(root, 'login-password'), 'utf8')).trim()
const tokenKey = (await readFile(new URL('../../src/stores/auth-store.ts', import.meta.url), 'utf8')).match(/const ACCESS_TOKEN_KEY = '([^']+)'/)[1]
const hubName = 'Observatory Log Skill'
const mcpName = 'Observatory Inventory ' + run
const skillName = 'Transit Label Skill ' + run
const edited = 'Updated in the workspace editor\n17 amber lenses\nsilver transit\n'
const browserName = process.env.P2_BROWSER_CHANNEL || 'msedge'
async function fixtureEvidence() {
  const res = await fetch(upstream + '/evidence')
  assert.equal(res.status, 200)
  return res.json()
}
const before = await fixtureEvidence()

async function json(path, options = {}, expected) {
  const res = await fetch(web + '/api/v1' + path, options)
  const raw = await res.text()
  assert(expected ? res.status === expected : res.ok, path + ' ' + res.status + ' ' + raw.slice(0, 600))
  return raw ? JSON.parse(raw) : null
}

const login = await json('/login/access-token', { method: 'POST', body: new URLSearchParams({ username: 'p2@example.com', password: pass }) })
const auth = { Authorization: 'Bearer ' + login.access_token }
const workspace = await json('/workspaces', { method: 'POST', body: JSON.stringify({ name: 'P2 Observatory ' + run, slug: run }),
  headers: { ...auth, 'Content-Type': 'application/json' } })
const scoped = { ...auth, 'X-Workspace-ID': workspace.id }
const headers = { ...scoped, 'Content-Type': 'application/json' }
const post = (path, body) => json(path, { headers, method: 'POST', body: JSON.stringify(body) })
const provider = await post('/gateway/providers', { name: 'P2 fixture', slug: run, protocol: 'openai_compatible',
  base_url: upstream + '/v1', api_key: 'fixture-upstream-' + run, models: ['p2-chat'], timeout_seconds: 30 })
const chatRoute = run + '-chat'
await post('/gateway/groups', { name: chatRoute, slug: chatRoute, members: [{ provider_id: provider.id, model_id: 'p2-chat' }] })
const gateway = await post('/gateway/keys', { name: run, workspace_id: workspace.id, allowed_groups: [chatRoute] })
const cred = await post('/ai/credentials', { name: run, api_key: gateway.raw_key, scope: 'workspace' })
const agent = await post('/ai/agents', { name: 'P2 Observatory Agent', default_credential_id: cred.id, default_model: chatRoute })
const session = await post('/ai/sessions', { name: 'P2 Observatory Session', agent_id: agent.id, credential_id: cred.id, model: chatRoute })
const otherSession = await post('/ai/sessions', { name: 'P2 Separate Session', agent_id: agent.id, credential_id: cred.id, model: chatRoute })
const otherWorkspace = await post('/workspaces', { name: 'Isolation control ' + run, slug: run + '-other' })
const base = web + '/w/' + workspace.id

await mkdir(out, { recursive: true })
const browser = await chromium.launch({ headless: false, slowMo: 65, channel: browserName })
const context = await browser.newContext({ acceptDownloads: true, viewport: { width: 1360, height: 900 },
  recordVideo: { dir: root, size: { width: 1360, height: 900 } } })
await context.addInitScript(({ token, key, tenant }) => {
  localStorage.setItem(key, token)
  localStorage.setItem('synapse:tenant-id', tenant)
}, { token: login.access_token, key: tokenKey, tenant: workspace.tenant_id })
const page = await context.newPage()
const video = page.video()
const issues = []
page.on('pageerror', reason => { issues.push(reason.message); console.error('PAGE', reason.message) })
const visible = (locator, timeout = 25000) => locator.waitFor({ state: 'visible', timeout })
const btn = name => page.getByRole('button', { name, exact: true })
const card = name => page.locator('[data-slot="card"]').filter({ has: page.getByText(name, { exact: true }) })
async function response(method, path, action, status) {
  const [result] = await Promise.all([page.waitForResponse(res => res.url().includes(path) && res.request().method() === method), action()])
  assert.equal(result.status(), status, await result.text())
  return status === 204 ? null : result.json()
}

let passed = false
try {
  await page.goto(base + '/mcp')
  await btn('添加 MCP 服务').click()
  await page.getByLabel('服务名称').fill('Rejected stdio ' + run)
  await page.getByRole('radio', { name: '受限本地命令 (stdio)' }).check()
  await page.getByLabel('可执行命令（单个命令名）').fill('unapproved-test-tool')
  const rejection = await response('POST', '/ai/resources/mcp', () => btn('保存').click(), 422)
  assert.equal(rejection.code, 'STDIO_COMMAND_NOT_ALLOWED')
  await visible(page.getByText(/允许的命令/).first())
  await page.keyboard.press('Escape')

  await btn('添加 MCP 服务').click()
  await page.getByLabel('服务名称').fill(mcpName)
  await page.getByLabel('远端 MCP 端点 URL').fill(upstream + '/mcp')
  const secret = 'fixture-header-' + run
  await page.getByLabel(/鉴权请求头值/).fill('Bearer ' + secret)
  const mcp = await response('POST', '/ai/resources/mcp', () => btn('保存').click(), 201)
  assert.equal(mcp.mount_state, 'synced')
  assert(mcp.has_auth_header && !JSON.stringify(mcp).includes(secret))
  await visible(card(mcpName).getByText('已同步至工作区'))
  console.log('PASS native HTTP MCP mounted, masked, and disallowed stdio rejected (422)')

  await page.getByRole('link', { name: 'Skill 技能', exact: true }).click()
  await btn('新建技能').click()
  await page.getByLabel('技能名称').fill(skillName)
  await page.getByLabel('简介说明（选填）').fill('Transit label for the P2 observatory inventory')
  await page.getByLabel('技能指令正文').fill('Use the verified asset label: silver transit.')
  const custom = await response('POST', '/ai/resources/skill', () => btn('保存技能').click(), 201)
  assert.equal(custom.mount_state, 'synced')
  await visible(card(skillName).getByText('已同步至工作区'))

  await page.getByRole('link', { name: 'Hub 市场', exact: true }).click()
  await visible(card(hubName))
  await page.getByLabel('搜索 Hub', { exact: true }).fill('observatory')
  await btn('搜索').click()
  await visible(btn('预览 ' + hubName))
  await btn('预览 ' + hubName).click()
  await visible(page.getByText(/Use the phrase polar ledger complete/))
  const installed = await response('POST', '/ai/hub/skill/install', () => btn('安装到当前工作区').click(), 201)
  assert.equal(installed.source, 'hub')
  assert.equal(installed.scope, 'workspace')
  assert.equal(installed.mount_state, 'synced')
  await visible(page.getByText('已安装到当前工作区。'))
  await page.getByRole('link', { name: '查看工作区列表' }).click()
  await visible(card(hubName).getByText('Hub 安装'))
  await visible(card(hubName).getByText('已同步至工作区'))
  console.log('PASS Hub browse/search/preview and signed native skill package installation')

  const mountName = 'synapse-' + mcp.id.replaceAll('-', '')
  const toolName = 'mcp__' + mountName + '__inventory'
  await json('/ai/tool-policies', { headers, method: 'PUT', body: JSON.stringify({ tool_name: toolName, action: 'allow' }) })
  assert((await fetch(upstream + '/fixture/turn', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ marker, mcp: toolName,
    custom: 'synapse-' + custom.id.replaceAll('-', '') + '-v' + custom.version,
    hub: 'synapse-' + installed.id.replaceAll('-', '') + '-v' + installed.version }) })).ok)
  await page.goto(base + '/chat?sessionId=' + session.id)
  await visible(page.getByRole('heading', { name: session.name }))
  await page.getByRole('textbox', { name: '发送对话消息' }).fill(marker + ' 读取天文台库存，使用两项技能并写入报告。')
  await btn('发送').click()
  await btn('允许一次').click({ timeout: 30000 })
  await visible(page.getByText('P2 complete: 17 amber lenses, silver transit, polar ledger complete.', { exact: true }), 55000)
  console.log('PASS real AgentScope chat invoked MCP inventory, two native Skill calls and Write')

  const filesPath = '/ai/sessions/' + session.id + '/files'
  const explorer = page.getByRole('dialog', { name: '工作区文件' })
  const editor = explorer.getByRole('textbox', { name: '文件内容' })
  async function openObservation() {
    await btn('工作区文件').click()
    await explorer.getByRole('button', { name: 'reports', exact: true }).click()
    await explorer.getByRole('button', { name: 'observation.txt', exact: true }).click()
    await visible(editor)
  }
  await openObservation()
  assert.match(await editor.inputValue(), /polar ledger complete/)
  await editor.fill(edited)
  page.once('dialog', async prompt => { assert.match(prompt.message(), /未保存/); await prompt.dismiss() })
  await explorer.getByRole('button', { name: '重新读取', exact: true }).click()
  assert.equal(await editor.inputValue(), edited)
  await response('PUT', '/files/text', () => explorer.getByRole('button', { name: '保存', exact: true }).click(), 204)
  await visible(explorer.getByText('文件已保存。'))
  await response('GET', '/files/text', () => explorer.getByRole('button', { name: '重新读取', exact: true }).click(), 200)
  assert.equal(await editor.inputValue(), edited)
  await page.reload()
  await visible(page.getByRole('heading', { name: session.name }))
  await openObservation()
  assert.equal(await editor.inputValue(), edited)
  const [download, grantResponse] = await Promise.all([
    page.waitForEvent('download'), page.waitForResponse(res => res.url().includes('/files/download-token')),
    explorer.getByRole('button', { name: '签名下载', exact: true }).click(),
  ])
  assert.equal(download.suggestedFilename(), 'observation.txt')
  assert.deepEqual(await readFile(await download.path()), Buffer.from(edited))
  const grant = await grantResponse.json()
  const valid = await fetch(web + grant.url)
  assert.equal(valid.status, 200)
  assert.deepEqual(Buffer.from(await valid.arrayBuffer()), Buffer.from(edited))
  const tampered = new URL(web + grant.url)
  const token = tampered.searchParams.get('token')
  const [header, payload, signature] = token.split('.')
  tampered.searchParams.set('token', [header, payload, (signature[0] === 'A' ? 'B' : 'A') + signature.slice(1)].join('.'))
  assert.equal((await fetch(tampered)).status, 401)
  tampered.searchParams.set('token', 'invalid')
  assert.equal((await fetch(tampered)).status, 401)
  await json(filesPath + '/text?path=' + encodeURIComponent('../observation.txt'), { headers }, 422)
  await json(filesPath, { headers: { ...auth, 'X-Workspace-ID': otherWorkspace.id } }, 404)
  const separated = await json('/ai/sessions/' + otherSession.id + '/files', { headers })
  assert(!separated.entries.some(item => item.name === 'reports'))
  await page.keyboard.press('Escape')
  assert.deepEqual(issues, [])
  const after = await fixtureEvidence()
  const observations = Object.fromEntries(Object.entries(after).map(([name, count]) => [name, count - before[name]]))
  assert(observations.hub_search > 0)
  for (const name of ['hub_download', 'mcp_calls', 'custom_skill', 'hub_skill', 'files_requested']) {
    assert.equal(observations[name], 1, name)
  }
  console.log('PASS scoped directory, dirty editor, save, editor and page reload, download 200 exact bytes, invalid/tampered grant 401, traversal 422, other workspace 404, separate session')
  console.log(JSON.stringify(observations))
  passed = true
} finally {
  if (!passed) await page.screenshot({ path: resolve(root, 'p2-failure.png'), fullPage: true }).catch(() => undefined)
  await context.close()
  const source = await video.path()
  if (passed) {
    const path = resolve(out, 'p2-agentscope-workspace-e2e.webm')
    await copyFile(source, path)
    console.log('VIDEO', path, (await stat(path)).size, createHash('sha256').update(await readFile(path)).digest('hex'))
    const playback = await browser.newPage()
    await playback.route('http://p2-video.local/recording.webm', route => route.fulfill({ path, contentType: 'video/webm' }))
    await playback.route('http://p2-video.local/', route => route.fulfill({ contentType: 'text/html', body: '<video src="/recording.webm" muted></video>' }))
    await playback.goto('http://p2-video.local/')
    const result = await playback.evaluate(async () => {
      const video = document.querySelector('video')
      const finished = new Promise((resolve, reject) => {
        video.addEventListener('ended', resolve, { once: true })
        video.addEventListener('error', () => reject(new Error(video.error?.message)), { once: true })
        setTimeout(() => reject(new Error('Playback timeout')), 120000)
      })
      await video.play()
      await finished
      const { totalVideoFrames, droppedVideoFrames } = video.getVideoPlaybackQuality()
      return { duration: video.duration, width: video.videoWidth, height: video.videoHeight, frames: totalVideoFrames, dropped: droppedVideoFrames }
    })
    assert.equal(result.width, 1360)
    assert.equal(result.height, 900)
    assert(result.duration > 1 && result.frames > 0)
    console.log('PLAYBACK', JSON.stringify(result))
  }
  await browser.close()
}
