import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { copyFile, mkdir, readFile, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright'

const web = process.env.P1_WEB_URL ?? 'http://127.0.0.1:15183'
const upstream = process.env.P1_UPSTREAM_URL ?? 'http://127.0.0.1:18113'
const qdrant = process.env.P1_QDRANT_URL ?? 'http://127.0.0.1:16333'
const repo = fileURLToPath(new URL('../../../../', import.meta.url))
const root = process.env.P1_FIXTURE_DIR ?? resolve(tmpdir(), 'synapse-p1-e2e')
const output = resolve(repo, 'docs/verification/artifacts/p1')
const pass = (await readFile(resolve(root, 'login-password'), 'utf8')).trim()
const authStore = await readFile(new URL('../../src/stores/auth-store.ts', import.meta.url), 'utf8')
const tokenKey = authStore.match(/const ACCESS_TOKEN_KEY = '([^']+)'/)[1]
const run = 'p1-' + Date.now().toString(36)
const kbName = 'P1 Observatory ' + run
const agentName = 'P1 Knowledge Agent ' + run

async function json(path, options = {}, expected) {
  const response = await fetch(web + '/api/v1' + path, options)
  const raw = await response.text()
  assert(expected ? response.status === expected : response.ok, path + ' ' + response.status + ' ' + raw.slice(0, 1500))
  return raw ? JSON.parse(raw) : null
}

const login = await json('/login/access-token', { method: 'POST', body: new URLSearchParams({ username: 'p1@example.com', password: pass }) })
const admin = { Authorization: 'Bearer ' + login.access_token }
const workspace = (await json('/workspaces', { headers: admin })).items.find((item) => item.is_default)
assert(workspace)
const scoped = { ...admin, 'X-Workspace-ID': workspace.id }
const headers = { ...scoped, 'Content-Type': 'application/json' }
const post = (path, body) => json(path, { headers, method: 'POST', body: JSON.stringify(body) })
const gateway = await post('/gateway/providers', { name: 'P1 local fixture', slug: run, protocol: 'openai_compatible',
  base_url: upstream + '/v1', api_key: run + '-local-stub', models: ['p1-embedding', 'p1-chat'], timeout_seconds: 30 })
const embedRoute = run + '-embed'
const chatRoute = run + '-chat'
for (const [slug, model] of [[embedRoute, 'p1-embedding'], [chatRoute, 'p1-chat']]) {
  await post('/gateway/groups', { name: slug, slug, members: [{ provider_id: gateway.id, model_id: model }] })
}
const gatewayKey = await post('/gateway/keys', { name: run, workspace_id: workspace.id, allowed_groups: [embedRoute, chatRoute] })
const credential = await post('/ai/credentials', { name: run, api_key: gatewayKey.raw_key, scope: 'workspace' })
const agent = await post('/ai/agents', { name: agentName, default_credential_id: credential.id, default_model: chatRoute })

function pdf(text) {
  const content = 'BT /F1 14 Tf 55 750 Td (' + text + ') Tj ET\n'
  const objects = ['<< /Type /Catalog /Pages 2 0 R >>', '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>', '<< /Length ' + content.length + ' >>\nstream\n' + content + 'endstream']
  let data = '%PDF-1.4\n'
  const offsets = ['0000000000 65535 f \n']
  for (let i = 0; i < objects.length; i++) {
    offsets.push(String(data.length).padStart(10, '0') + ' 00000 n \n')
    data += (i + 1) + ' 0 obj\n' + objects[i] + '\nendobj\n'
  }
  return Buffer.from(data + 'xref\n0 ' + offsets.length + '\n' + offsets.join('') + 'trailer\n<< /Size ' + offsets.length + ' /Root 1 0 R >>\nstartxref\n' + data.length + '\n%%EOF\n')
}

const files = [
  { name: 'aurora.md', mimeType: 'text/markdown', buffer: Buffer.from('# Aurora observatory\nThe aurora inventory is 42 violet lanterns.\n') },
  { name: 'granite.pdf', mimeType: 'application/pdf', buffer: pdf('The granite observatory has seven copper gates.') },
  { name: 'retry.txt', mimeType: 'text/plain', buffer: Buffer.from('RETRY-ONCE-' + run + ' The retry archive has three silver seals.') },
]

if (process.env.P1_API_SMOKE) {
  const kb = await post('/ai/knowledge-bases', { name: kbName, scope: 'workspace', embedding_model: embedRoute, embedding_credential_id: credential.id })
  const form = new FormData()
  form.set('file', new Blob([files[0].buffer], { type: files[0].mimeType }), files[0].name)
  const path = '/ai/knowledge-bases/' + kb.id
  await json(path + '/documents', { headers: scoped, method: 'POST', body: form })
  for (let attempt = 0; attempt < 20; attempt++) {
    const doc = (await json(path + '/documents', { headers })).items[0]
    if (doc.status === 'failed') throw new Error(doc.error)
    if (doc.status === 'ready') {
      console.log(JSON.stringify(await post(path + '/search', { query: 'aurora inventory' })))
      await json(path, { headers, method: 'DELETE' }, 204)
      process.exit(0)
    }
    await new Promise((done) => setTimeout(done, 500))
  }
  throw new Error('Index smoke timed out')
}

await mkdir(output, { recursive: true })
const browser = await chromium.launch({ headless: false, slowMo: 90, channel: process.env.P1_BROWSER_CHANNEL || 'msedge' })
const context = await browser.newContext({ viewport: { width: 1360, height: 900 }, recordVideo: { dir: root, size: { width: 1360, height: 900 } } })
await context.addInitScript(({ token, key, tenant }) => {
  localStorage.setItem(key, token)
  localStorage.setItem('synapse:tenant-id', tenant)
}, { token: login.access_token, key: tokenKey, tenant: workspace.tenant_id })
const page = await context.newPage()
const issues = []
page.on('pageerror', (reason) => { issues.push(reason.message); console.error(reason.message) })
page.on('response', async (res) => {
  if (res.status() >= 400 && res.url().includes('/api/v1/ai/')) console.error(res.status(), res.url(), (await res.text().catch(() => '')).slice(0, 750))
})
const video = page.video()
const wait = (locator, timeout = 25000) => locator.waitFor({ state: 'visible', timeout })
const btn = (name) => page.getByRole('button', { name, exact: true })
const baseUrl = web + '/w/' + workspace.id

async function response(method, path, action, status) {
  const [result] = await Promise.all([page.waitForResponse((res) => res.url().includes(path) && res.request().method() === method), action()])
  assert.equal(result.status(), status, await result.text())
  return status === 204 ? null : result.json()
}

async function inventory() {
  return (await (await fetch(qdrant + '/collections')).json()).result.collections.map((entry) => entry.name)
}

let passed = false
try {
  const collectionsBefore = await inventory()
  await page.goto(baseUrl + '/knowledge')
  await btn('新建知识库').click()
  await page.getByLabel('知识库名称').fill(kbName)
  await page.getByLabel('说明', { exact: true }).fill('P1 multi-format observatory fixture')
  await page.getByRole('checkbox', { name: /工作区共享/ }).check()
  await page.getByRole('combobox', { name: '网关凭据' }).selectOption(credential.id)
  await page.getByRole('combobox', { name: 'Embedding 模型' }).selectOption(embedRoute)
  const kb = await response('POST', '/ai/knowledge-bases', () => btn('保存知识库').click(), 201)
  const path = '/ai/knowledge-bases/' + kb.id
  assert.equal(kb.scope, 'workspace')
  assert.equal(kb.resource_type, 'KNOWLEDGE_BASE')
  assert.equal(kb.embedding_dimensions, 4)
  await wait(page.getByRole('heading', { name: kbName }))
  const collection = (await inventory()).find((name) => !collectionsBefore.includes(name))
  assert(collection?.startsWith('kb_'))
  const other = await post('/workspaces', { name: 'P1 isolation ' + run, slug: run })
  await json(path, { headers: { ...admin, 'X-Workspace-ID': other.id } }, 404)
  await json(path, { headers: scoped }).then((body) => assert.equal(body.scope, 'workspace'))
  console.log('PASS sharing persisted, unauthorized workspace 404, Qdrant collection', collection)

  await page.getByLabel('上传文档').setInputFiles(files)
  const md = page.getByRole('article', { name: 'aurora.md' })
  const pdfDoc = page.getByRole('article', { name: 'granite.pdf' })
  const retry = page.getByRole('article', { name: 'retry.txt' })
  await wait(md.getByText('就绪', { exact: true }))
  await wait(pdfDoc.getByText('就绪', { exact: true }))
  await wait(retry.getByText('失败', { exact: true }))
  await pdfDoc.getByRole('button', { name: '查看切片' }).click()
  await wait(page.getByRole('dialog', { name: '切片预览' }).getByText('The granite observatory has seven copper gates.', { exact: false }))
  await page.keyboard.press('Escape')
  await response('POST', '/retry', () => retry.getByRole('button', { name: '重试索引' }).click(), 202)
  await wait(retry.getByText('就绪', { exact: true }))
  const collectionInfo = async () => (await (await fetch(qdrant + '/collections/' + collection)).json()).result
  const pointCount = await collectionInfo()
  assert.equal(pointCount.points_count, 3)
  assert.equal(pointCount.config.params.vectors.size, 4)
  console.log('PASS Markdown + PDF parsed, failed→retry→ready, Qdrant points=3 dimensions=4')

  await page.getByRole('tab', { name: '检索测试' }).click()
  await page.getByLabel('查询内容').fill('aurora inventory')
  const hits = await response('POST', '/search', () => btn('运行检索').click(), 200)
  assert.equal(hits.items[0].source, 'aurora.md')
  assert(hits.items[0].score > 0.95)
  await wait(page.getByText(/aurora.md · 切片 1 · 相似度/))
  console.log('PASS retrieval test top match', hits.items[0].source, hits.items[0].score)

  await page.goto(baseUrl + '/agent-library')
  const card = page.locator('div[data-slot="card"]').filter({ hasText: agentName }).last()
  await card.getByRole('button', { name: '编辑', exact: true }).click()
  await page.getByRole('checkbox', { name: new RegExp(kbName) }).check()
  const equipped = await response('PATCH', '/ai/agents/' + agent.id, () => btn('保存智能体').click(), 200)
  assert.deepEqual(equipped.rag_binding.knowledge_base_ids, [kb.id])
  assert(equipped.rag_binding.automatic && equipped.rag_binding.active)
  console.log('PASS agent editor enabled both native RAG modes')

  for (const mode of ['automatic', 'active']) {
    const session = await post('/ai/sessions', { name: 'P1 ' + mode + ' chat', agent_id: agent.id, credential_id: credential.id, model: chatRoute })
    await page.goto(baseUrl + '/chat?sessionId=' + session.id)
    await wait(page.getByRole('heading', { name: session.name }))
    if (mode === 'active') {
      await page.getByRole('button', { name: /会话知识库 · 1/ }).click()
      await page.getByRole('checkbox', { name: '自动检索', exact: true }).uncheck()
      const override = await response('PUT', '/knowledge', () => btn('保存会话设置').click(), 200)
      assert.deepEqual(override, { knowledge_base_ids: [kb.id], automatic: false, active: true })
    }
    await page.getByRole('textbox', { name: '发送对话消息' }).fill(mode === 'automatic' ? 'p1-automatic aurora inventory' : 'p1-active granite gates')
    await btn('发送').click()
    const answer = mode === 'automatic' ? 'Automatic retrieval answer: 42 violet lanterns' : 'Active retrieval answer: seven copper gates'
    await wait(page.getByText(answer, { exact: true }), 60000)
    if (mode === 'automatic') {
      await page.getByText(/^参考来源（\d+）$/).click()
      await wait(page.getByText(/aurora.md · P1 Observatory .*score/))
    } else {
      await page.getByRole('button', { name: /search_knowledge/ }).click()
      await wait(page.getByText(/granite.pdf · P1 Observatory .*score/).first())
      await wait(page.getByText('检索命中', { exact: true }))
    }
    console.log('PASS', mode, 'RAG answer and expanded browser sources')
  }

  const observed = await (await fetch(upstream + '/evidence')).json()
  assert(observed.embeddings >= 6 && observed.injected > 0 && observed.tool_result > 0 && observed.intentional_failures > 0)
  assert.deepEqual(issues, [])
  await page.goto(baseUrl + '/knowledge')
  await btn(kbName).click()
  await page.getByRole('article', { name: 'retry.txt' }).getByRole('button', { name: '删除文档' }).click()
  await response('DELETE', '/documents/', () => btn('确认删除文档').click(), 204)
  assert.equal((await collectionInfo()).points_count, 2)
  await page.getByRole('tab', { name: '设置与共享' }).click()
  await btn('删除知识库').click()
  await response('DELETE', path, () => btn('确认删除知识库').click(), 204)
  assert(!(await inventory()).includes(collection))
  console.log('PASS Qdrant vector removal (3→2), collection deleted; upstream observations', JSON.stringify(observed))
  passed = true
} finally {
  if (!passed) console.error((await page.locator('main').innerText().catch(() => '')).slice(-4500))
  try {
    await context.close()
    const recorded = await video.path()
    if (passed) {
      const file = resolve(output, 'p1-agentscope-qdrant-rag.webm')
      await copyFile(recorded, file)
      console.log('VIDEO', file, (await stat(file)).size, createHash('sha256').update(await readFile(file)).digest('hex'))
    } else {
      console.error('Failed attempt recording:', recorded)
    }
  } finally {
    await browser.close()
  }
}
