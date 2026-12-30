import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { copyFile, mkdir, readdir, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { chromium } from 'playwright'

async function checkSendTarget(locator) {
  const reachable = await locator.evaluate((el) => {
    const r = el.getBoundingClientRect()
    const target = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)
    return r.top >= 0 && r.bottom <= innerHeight && el.contains(target)
      ? true
      : { y: r.y, bottom: r.bottom, target: target?.tagName }
  })
  assert.equal(reachable, true, 'Send unreachable: ' + JSON.stringify(reachable))
}

const web = process.env.BOT_WEB_URL ?? 'http://127.0.0.1:15296'
const upstream = process.env.BOT_UPSTREAM_URL ?? 'http://127.0.0.1:19243'
const root =
  process.env.BOT_FIXTURE_DIR ?? resolve(tmpdir(), 'synapse-bot-e2e')
const dir = fileURLToPath(
  new URL('../../../../docs/verification/artifacts/bot/', import.meta.url),
)
const artifact = resolve(dir, 'bot-agentscope-workflow.webm')
const screenshotDir = resolve(root, 'screenshots')
const artifactScreenshotDir = resolve(dir, 'screenshots')
await mkdir(screenshotDir, { recursive: true })
await mkdir(artifactScreenshotDir, { recursive: true })
const pass = (await readFile(resolve(root, 'login-password'), 'utf8')).trim()
const authStore = await readFile(
  new URL('../../src/stores/auth-store.ts', import.meta.url),
  'utf8',
)
const tokenKey = authStore.match(/const ACCESS_TOKEN_KEY = '([^']+)'/)[1]
const stamp = Date.now().toString(36)

async function rawJson(response, expected) {
  const raw = await response.text()
  const status =
    typeof response.status === 'function' ? response.status() : response.status
  const url = typeof response.url === 'function' ? response.url() : response.url
  assert(
    expected ? status === expected : response.ok,
    `${url} ${status} ${raw.slice(0, 400)}`,
  )
  return raw ? JSON.parse(raw) : null
}

async function apiFetch(path, options = {}, expected) {
  const response = await fetch(web + '/api/v1' + path, options)
  return rawJson(response, expected)
}

const login = await apiFetch('/login/access-token', {
  method: 'POST',
  body: new URLSearchParams({
    username: 'bot@example.com',
    password: pass,
  }),
})
const authHeaders = (workspaceId) => ({
  Authorization: 'Bearer ' + login.access_token,
  'Content-Type': 'application/json',
  ...(workspaceId ? { 'X-Workspace-ID': workspaceId } : {}),
})
const api = (path, { method = 'GET', body, workspaceId, expected } = {}) =>
  apiFetch(
    path,
    {
      method,
      headers: authHeaders(workspaceId),
      body: body === undefined ? undefined : JSON.stringify(body),
    },
    expected,
  )

const workspace = await api('/workspaces', {
  method: 'POST',
  expected: 200,
  body: {
    name: '发布协作空间',
    slug: `bot-e2e-${stamp}`,
  },
})
const modelGroup = `bot-chat-${stamp}`
const provider = await api('/gateway/providers', {
  method: 'POST',
  workspaceId: workspace.id,
  expected: 201,
  body: {
    name: '本地模拟模型',
    slug: `bot-upstream-${stamp}`,
    protocol: 'openai_compatible',
    base_url: upstream + '/v1',
    api_key: 'bot-e2e-upstream-key',
    models: ['bot-chat'],
    timeout_seconds: 45,
  },
})
await api('/gateway/groups', {
  method: 'POST',
  workspaceId: workspace.id,
  expected: 201,
  body: {
    name: modelGroup,
    slug: modelGroup,
    members: [{ provider_id: provider.id, model_id: 'bot-chat' }],
  },
})
const gatewayKey = await api('/gateway/keys', {
  method: 'POST',
  workspaceId: workspace.id,
  expected: 201,
  body: {
    name: modelGroup,
    workspace_id: workspace.id,
    allowed_groups: [modelGroup],
  },
})
const credential = await api('/ai/credentials', {
  method: 'POST',
  workspaceId: workspace.id,
  expected: 201,
  body: {
    name: '发布环境凭据',
    api_key: gatewayKey.raw_key,
    scope: 'workspace',
  },
})
const agentName = '发布协调助手'
const agent = await api('/ai/agents', {
  method: 'POST',
  workspaceId: workspace.id,
  expected: 201,
  body: {
    name: agentName,
    scope: 'workspace',
    system_prompt: '你是发布协调助手，请根据用户消息完成任务。',
    default_credential_id: credential.id,
    default_model: modelGroup,
  },
})

const viewport = { width: 1360, height: 900 }
const browser = await chromium.launch({
  headless: false,
  channel: 'msedge',
  slowMo: 80,
})
const context = await browser.newContext({
  viewport,
  recordVideo: { dir: root, size: viewport },
})
await context.addInitScript(
  ({ auth, key, tenant }) => {
    localStorage.setItem(key, auth)
    localStorage.setItem('synapse:tenant-id', tenant)
  },
  {
    auth: login.access_token,
    key: tokenKey,
    tenant: workspace.tenant_id,
  },
)
const page = await context.newPage()
page.setDefaultTimeout(20_000)
const video = page.video()
const errors = []
page.on('pageerror', (error) => errors.push(error.message))

const delay = (ms) => new Promise((done) => setTimeout(done, ms))
const button = (name, source = page) =>
  source.getByRole('button', { name, exact: true })
const tab = (name) => page.getByRole('tab', { name, exact: true })
const waitText = (text, source = page, timeout = 30_000) =>
  source.getByText(text, { exact: false }).first().waitFor({
    state: 'visible',
    timeout,
  })
async function capture(name) {
  const path = resolve(screenshotDir, name)
  await page.screenshot({ path })
  await copyFile(path, resolve(artifactScreenshotDir, name))
}

function assertInViewport(box, label) {
  assert(box, `${label} must have a layout box`)
  assert(box.y >= 0, `${label} must start within the viewport`)
  assert(
    box.y + box.height <= viewport.height,
    `${label} must fit in the ${viewport.width}x${viewport.height} first screen`,
  )
}

async function until(fn, limit = 45_000, label = 'condition') {
  const end = Date.now() + limit
  let last
  while (Date.now() < end) {
    last = await fn()
    if (last) return last
    await delay(400)
  }
  assert.fail(`Timed out waiting for ${label}: ${JSON.stringify(last)}`)
}

async function action(suffix, method, run, expected) {
  const [response] = await Promise.all([
    page.waitForResponse(
      (res) =>
        new URL(res.url()).pathname.endsWith(suffix) &&
        res.request().method() === method,
    ),
    run(),
  ])
  const body = await rawJson(response, expected)
  return body
}

const botName = '发布协调员'
const identity =
  '你是团队发布协调员。遇到部署环境等不确定决策时必须先向用户提问，得到答复后再继续。'
const taskTitle = '确认 staging 部署环境'
const doneMeans = '负责人确认部署环境为 staging 并记录在任务时间线中'
const scheduleName = '今日进度汇总'
const askMessage = '请帮我确认一下这次使用哪个部署环境，确认后我再整理结论'
const schedulePrompt = '汇总一下今天的进度'
const chatTaskTitle = '整理发布结论'
const chatTaskDoneMeans = '结论已整理并写入任务时间线'
const chatTaskMessage = '请整理一下这次发布的结论，方便我直接查看'

let verified = false
try {
  await page.goto(web + '/w/' + workspace.id + '/bot')
  await page.getByRole('heading', { name: 'Bot', exact: true }).first().waitFor()
  console.log('PASS opened isolated Bot Home route')

  await page
    .getByRole('button', { name: /新建 Bot|创建第一个 Bot/ })
    .first()
    .click()
  const createDialog = page.getByRole('dialog', { name: '新建 Bot' })
  await createDialog.waitFor()
  await createDialog.getByLabel('Bot 名称', { exact: true }).fill(botName)
  await createDialog
    .getByLabel('简介', { exact: true })
    .fill('负责确认部署环境并推进发布任务')
  await createDialog.getByLabel('身份设定', { exact: true }).fill(identity)
  await createDialog.getByRole('combobox', { name: '绑定智能体' }).click()
  await page
    .getByRole('option', { name: new RegExp(agentName) })
    .click()
  const homeResponse = page.waitForResponse(
    (res) =>
      /\/ai\/bots\/[0-9a-f-]+\/home$/.test(new URL(res.url()).pathname) &&
      res.request().method() === 'POST',
  )
  const createdBot = await action(
    '/ai/bots',
    'POST',
    () => button('创建 Bot', createDialog).click(),
    201,
  )
  assert.equal(createdBot.name, botName)
  assert.equal(createdBot.agent_id, agent.id)
  assert.equal(createdBot.credential_id, credential.id)
  assert.equal(createdBot.model, modelGroup)
  await createDialog.waitFor({ state: 'hidden' })
  const home = await rawJson(await homeResponse, 200)
  assert.equal(home.kind, 'home')
  assert.equal(home.bot_id, createdBot.id)
  const selectedBotLabel = page.locator('#bot-page-selector')
  await selectedBotLabel.waitFor()
  await until(
    async () => (await selectedBotLabel.innerText()).includes(botName),
    20_000,
    'selected bot selector to show the created bot',
  )
  const conversations = await api(
    `/ai/bots/${createdBot.id}/conversations`,
    { workspaceId: workspace.id },
  )
  assert.equal(
    conversations.items.filter((item) => item.kind === 'home').length,
    1,
    'creating a bot must expose exactly one Home conversation',
  )

  const composer = page.getByLabel('发送消息', { exact: true })
  await composer.waitFor()
  await until(() => composer.isEnabled(), 25_000, 'Home composer to enable')
  await page.evaluate(() => window.scrollTo(0, 0))
  const sendButton = button('发送')
  await sendButton.waitFor()
  const taskPanelEntry = button('任务面板')
  await taskPanelEntry.waitFor()
  assertInViewport(await composer.boundingBox(), 'Home message composer')
  assertInViewport(await sendButton.boundingBox(), 'Home send button')
  assertInViewport(await taskPanelEntry.boundingBox(), 'Home task panel entry')
  await waitText('待我处理')
  await page.locator('[aria-label="待我处理 0 项"]').waitFor()
  const homeText = await page.locator('main').innerText()
  assert.match(homeText, /待我处理/)
  assert(!homeText.includes('真实 AgentScope'))
  assert(!homeText.includes('六态任务'))
  await capture('01-home-first-screen.png')
  await composer.fill('确认发送入口')
  await checkSendTarget(sendButton)
  await composer.clear()
  console.log(
    'PASS first screen keeps composer, send, needs-you count and task entry visible without engineering copy',
  )

  await tab('任务').click()
  await button('新建任务').first().click()
  const taskDialog = page.getByRole('dialog', { name: '新建 Bot 任务' })
  await taskDialog.waitFor()
  await taskDialog.getByLabel('任务标题', { exact: true }).fill(taskTitle)
  await taskDialog
    .getByLabel('任务描述', { exact: true })
    .fill('确认部署环境并记录到任务时间线')
  await taskDialog
    .getByLabel('完成标准', { exact: true })
    .fill(doneMeans)
  const item = await action(
    `/ai/bots/${createdBot.id}/items`,
    'POST',
    () => button('创建任务', taskDialog).click(),
    201,
  )
  assert.equal(item.title, taskTitle)
  assert.equal(item.done_means, doneMeans)
  const itemSheet = page
    .getByRole('dialog')
    .filter({ hasText: `#${item.number} ${taskTitle}` })
  await itemSheet.waitFor()
  await waitText(doneMeans, itemSheet)
  await waitText('待业务验收', itemSheet)
  await waitText('执行时间线', itemSheet)
  await capture('02-task-created.png')
  await page.keyboard.press('Escape')
  await itemSheet.waitFor({ state: 'hidden' })
  console.log('PASS created six-state item with done_means and timeline sheet')

  await tab('Home').click()
  await composer.waitFor()
  await until(() => composer.isEnabled(), 25_000, 'Home composer after task tab')
  await page.getByRole('checkbox', { name: '交办为任务' }).click()
  await page.getByLabel('任务标题', { exact: true }).fill(chatTaskTitle)
  await page
    .getByLabel('完成标准（可选）', { exact: true })
    .fill(chatTaskDoneMeans)
  await composer.fill(chatTaskMessage)
  const createdCompanionItem = page.waitForResponse(
    (res) =>
      new URL(res.url()).pathname.endsWith(`/ai/bots/${createdBot.id}/items`) &&
      res.request().method() === 'POST',
  )
  const assignedMessageResponse = page.waitForResponse(
    (res) =>
      new URL(res.url()).pathname.endsWith(
        `/ai/bots/${createdBot.id}/conversations/${home.id}/messages`,
      ) && res.request().method() === 'POST',
  )
  await sendButton.click()
  const assignedItem = await rawJson(await createdCompanionItem, 201)
  const assignedRun = await rawJson(await assignedMessageResponse, 202)
  assert.equal(assignedItem.title, chatTaskTitle)
  assert.equal(assignedItem.done_means, chatTaskDoneMeans)
  assert.equal(assignedItem.conversation_id, home.id)
  assert.equal(assignedRun.item_id, assignedItem.id)
  assert.equal(assignedRun.source_kind, 'home')
  assert.equal(assignedRun.source_id, home.id)
  await waitText(`Bot completed: ${chatTaskMessage}`, page, 45_000)
  await until(
    async () => {
      const current = await api(
        `/ai/bots/${createdBot.id}/runs/${assignedRun.id}`,
        { workspaceId: workspace.id },
      )
      return current.status === 'completed' ? current : null
    },
    45_000,
    'chat-assigned task run to complete',
  )
  await tab('任务').click()
  const assignedCard = page
    .locator('[data-slot="card"]')
    .filter({ hasText: chatTaskTitle })
    .first()
  await assignedCard.waitFor()
  await waitText(chatTaskDoneMeans, assignedCard)
  await capture('03-chat-assigned-task.png')
  await tab('Home').click()
  await composer.waitFor()
  await until(
    () => composer.isEnabled(),
    25_000,
    'Home composer before asking for a decision',
  )
  console.log('PASS assigned a task directly from Home chat')

  await composer.fill(askMessage)
  await page
    .getByRole('combobox', { name: '关联任务（可选）' })
    .click()
  await page
    .getByRole('option', {
      name: new RegExp(`#${item.number} ${taskTitle}`),
    })
    .click()
  const askRun = await action(
    `/ai/bots/${createdBot.id}/conversations/${home.id}/messages`,
    'POST',
    () => button('发送').click(),
    202,
  )
  assert.equal(askRun.item_id, item.id)
  const needsYou = page.locator('section[aria-label="等待你处理的 Bot 提问"]')
  await needsYou.waitFor({ timeout: 45_000 })
  const questionCard = needsYou.locator('[aria-label="Bot 人工提问"]').first()
  await questionCard.waitFor()
  await waitText('Which environment?', questionCard)
  await waitText('需要你', needsYou)
  await page.locator('[aria-label="待我处理 1 项"]').waitFor()
  const waitingRun = await until(
    async () => {
      const current = await api(
        `/ai/bots/${createdBot.id}/runs/${askRun.id}`,
        { workspaceId: workspace.id },
      )
      return current.status === 'waiting' ? current : null
    },
    45_000,
    'AskUser run to park in waiting',
  )
  assert.equal(waitingRun.status, 'waiting')
  assert.equal(waitingRun.item_id, item.id)
  await capture('04-waiting-decision.png')
  console.log('PASS real AgentScope AskUser parked run and surfaced question')

  const questions = await api(
    `/ai/bots/${createdBot.id}/items/${item.id}/questions`,
    { workspaceId: workspace.id },
  )
  const openQuestion = questions.items.find(
    (entry) => entry.status === 'open',
  )
  assert(openQuestion, 'an open question must be recorded for the item')
  await questionCard.getByRole('radio', { name: 'staging' }).click()
  const answered = await action(
    `/ai/bots/${createdBot.id}/items/${item.id}/questions/${openQuestion.id}/answer`,
    'POST',
    async () => {
      await button('提交答复并继续', questionCard).click()
    },
    202,
  )
  assert.equal(answered.status, 'answered')
  assert.equal(answered.answer_text, 'Which environment? -> staging')
  assert(answered.resume_run_id)
  await needsYou.waitFor({ state: 'hidden', timeout: 30_000 })
  await page.locator('[aria-label="待我处理 0 项"]').waitFor()
  await waitText('Bot resumed after answer: staging', page, 45_000)
  const resumed = await until(
    async () => {
      const current = await api(
        `/ai/bots/${createdBot.id}/runs/${answered.resume_run_id}`,
        { workspaceId: workspace.id },
      )
      return current.status === 'completed' ? current : null
    },
    45_000,
    'resume run to complete',
  )
  assert.equal(resumed.trigger_kind, 'answer')
  assert.equal(resumed.parent_run_id, askRun.id)
  assert.match(resumed.report, /Bot resumed after answer: staging/)
  await capture('05-resumed-home.png')
  console.log('PASS answered question and resumed real AgentScope run')

  await page.reload()
  await page.getByRole('heading', { name: 'Bot', exact: true }).first().waitFor()
  await page.locator('#bot-page-selector').waitFor()
  await until(
    async () =>
      (await page.locator('#bot-page-selector').innerText()).includes(botName),
    20_000,
    'selected bot to restore after reload',
  )
  await waitText('Bot resumed after answer: staging', page, 45_000)
  await waitText(askMessage)
  await page.locator('[aria-label="待我处理 0 项"]').waitFor()
  const conversationsAfterReload = await api(
    `/ai/bots/${createdBot.id}/conversations`,
    { workspaceId: workspace.id },
  )
  assert.equal(
    conversationsAfterReload.items.filter((entry) => entry.kind === 'home')
      .length,
    1,
  )
  const duplicate = await api(
    `/ai/bots/${createdBot.id}/items/${item.id}/questions/${answered.id}/answer`,
    {
      method: 'POST',
      workspaceId: workspace.id,
      expected: 202,
      body: {
        answers: [
          { question: 'Which environment?', selected: ['staging'], other: null },
        ],
      },
    },
  )
  assert.equal(duplicate.resume_run_id, answered.resume_run_id)
  await delay(800)
  const runsAfterDuplicate = await api(`/ai/bots/${createdBot.id}/runs`, {
    workspaceId: workspace.id,
  })
  assert.equal(
    runsAfterDuplicate.items.filter((run) => run.trigger_kind === 'answer')
      .length,
    1,
    'duplicate answer after refresh must not dispatch a second resume run',
  )
  await capture('06-reload-home.png')
  console.log('PASS reload restored state and duplicate answer resumed only once')

  await tab('任务').click()
  const taskCard = page
    .locator('[data-slot="card"]')
    .filter({ hasText: taskTitle })
    .first()
  await taskCard.waitFor()
  await waitText('执行中', taskCard)
  await button('查看时间线', taskCard).click()
  const detailSheet = page
    .getByRole('dialog')
    .filter({ hasText: `#${item.number} ${taskTitle}` })
  await detailSheet.waitFor()
  await waitText('完成标准', detailSheet)
  await waitText(doneMeans, detailSheet)
  await detailSheet.getByLabel('结束说明（可选）').fill('Bot 已完成部署环境确认')
  const closed = await action(
    `/ai/bots/${createdBot.id}/items/${item.id}/close`,
    'POST',
    () => button('标记完成', detailSheet).click(),
    200,
  )
  assert.equal(closed.status, 'done')
  assert.equal(closed.acceptance_status, 'pending')
  await waitText('待业务验收', detailSheet)
  await waitText('请根据完成标准确认业务结果。', detailSheet)
  await detailSheet
    .getByLabel('验收说明（可选）')
    .fill('已核对 staging 环境结果')
  await capture('07-business-acceptance.png')
  const accepted = await action(
    `/ai/bots/${createdBot.id}/items/${item.id}/acceptance`,
    'POST',
    () => button('验收通过', detailSheet).click(),
    200,
  )
  assert.equal(accepted.status, 'done')
  assert.equal(accepted.acceptance_status, 'passed')
  await waitText('业务验收通过', detailSheet)
  await waitText('已核对 staging 环境结果', detailSheet)
  assert(accepted.events.some((event) => event.kind === 'acceptance_recorded'))
  await page.keyboard.press('Escape')
  await detailSheet.waitFor({ state: 'hidden' })
  console.log('PASS kept execution completion separate from business acceptance')

  await tab('执行记录').click()
  await waitText('答复续跑')
  await waitText('来源 · 主会话')
  await waitText('Home 对话')
  await waitText('Bot resumed after answer: staging')
  await capture('08-runs-source.png')
  console.log('PASS runs timeline exposes trigger, source and report')

  await tab('配置').click()
  const pauseSwitch = page.getByRole('switch', { name: '暂停 Bot' })
  await pauseSwitch.waitFor()
  await pauseSwitch.click()
  const paused = await action(
    `/ai/bots/${createdBot.id}`,
    'PATCH',
    () => button('保存配置').click(),
    200,
  )
  assert.equal(paused.paused, true)
  await waitText('Bot 已暂停')
  await tab('Home').click()
  const pausedComposer = page.getByLabel('发送消息', { exact: true })
  await pausedComposer.waitFor()
  await until(
    () => pausedComposer.isEnabled(),
    25_000,
    'paused Home composer to stay usable for rejection feedback',
  )
  await pausedComposer.fill('暂停期间不应执行')
  const pausedResponse = await action(
    `/ai/bots/${createdBot.id}/conversations/${home.id}/messages`,
    'POST',
    () => button('发送').click(),
    409,
  )
  assert.match(JSON.stringify(pausedResponse), /Bot 已暂停/)
  await waitText('消息发送失败')
  await waitText('Bot 已暂停', page)
  await capture('09-paused-error.png')
  console.log('PASS paused bot rejects Home message with visible error')

  await tab('配置').click()
  const resumeSwitch = page.getByRole('switch', { name: '暂停 Bot' })
  await resumeSwitch.waitFor()
  await resumeSwitch.click()
  const resumedBot = await action(
    `/ai/bots/${createdBot.id}`,
    'PATCH',
    () => button('保存配置').click(),
    200,
  )
  assert.equal(resumedBot.paused, false)
  await tab('Home').click()
  await waitText('运行中')
  const activeComposer = page.getByLabel('发送消息', { exact: true })
  await activeComposer.waitFor()
  await until(
    () => activeComposer.isEnabled(),
    25_000,
    'resumed Home composer to enable',
  )
  await activeComposer.fill('恢复后继续工作')
  const resumedMessage = await action(
    `/ai/bots/${createdBot.id}/conversations/${home.id}/messages`,
    'POST',
    () => button('发送').click(),
    202,
  )
  await waitText('Bot completed: 恢复后继续工作', page, 45_000)
  await until(
    async () => {
      const current = await api(
        `/ai/bots/${createdBot.id}/runs/${resumedMessage.id}`,
        { workspaceId: workspace.id },
      )
      return current.status === 'completed' ? current : null
    },
    45_000,
    'post-resume home message run',
  )
  console.log('PASS resumed bot executes new Home message again')

  await tab('定时唤醒').click()
  await button('新建定时唤醒').first().click()
  const scheduleDialog = page.getByRole('dialog', {
    name: '新建定时唤醒',
  })
  await scheduleDialog.waitFor()
  await scheduleDialog.getByRole('combobox', { name: '触发方式' }).click()
  await page.getByRole('option', { name: '收到事件时触发' }).click()
  await scheduleDialog.getByLabel('事件来源', { exact: true }).waitFor()
  await scheduleDialog.getByLabel('事件类型', { exact: true }).waitFor()
  await scheduleDialog.getByRole('combobox', { name: '触发方式' }).click()
  await page
    .getByRole('option', { name: '等一次事件，超时后也触发' })
    .click()
  await scheduleDialog.getByLabel('超时时间', { exact: true }).waitFor()
  await scheduleDialog.getByRole('combobox', { name: '触发方式' }).click()
  await page.getByRole('option', { name: '按周期定时执行' }).click()
  await scheduleDialog.getByLabel('名称', { exact: true }).fill(scheduleName)
  await scheduleDialog
    .getByLabel('唤醒提示', { exact: true })
    .fill(schedulePrompt)
  const schedule = await action(
    `/ai/bots/${createdBot.id}/schedules`,
    'POST',
    () => button('创建定时唤醒', scheduleDialog).click(),
    201,
  )
  assert.equal(schedule.name, scheduleName)
  await scheduleDialog.waitFor({ state: 'hidden' })
  const scheduleCard = page
    .locator('[data-slot="card"]')
    .filter({ hasText: scheduleName })
    .first()
  await scheduleCard.waitFor()
  await waitText('已启用', scheduleCard)
  const scheduleRun = await action(
    `/ai/bots/${createdBot.id}/schedules/${schedule.id}/run`,
    'POST',
    () => button('立即运行', scheduleCard).click(),
    202,
  )
  assert.equal(scheduleRun.trigger_kind, 'schedule')
  assert.equal(scheduleRun.source_kind, 'schedule')
  assert.equal(scheduleRun.source_id, schedule.id)
  const finishedSchedule = await until(
    async () => {
      const current = await api(
        `/ai/bots/${createdBot.id}/runs/${scheduleRun.id}`,
        { workspaceId: workspace.id },
      )
      return current.status === 'completed' ? current : null
    },
    45_000,
    'schedule run to complete',
  )
  assert.equal(finishedSchedule.source_label, scheduleName)
  await waitText('执行完成', scheduleCard)
  await button('该定时任务执行记录', scheduleCard).click()
  const historyDialog = page.getByRole('dialog', {
    name: `${scheduleName} · 执行记录`,
  })
  await historyDialog.waitFor()
  await waitText('执行完成', historyDialog)
  await waitText(schedulePrompt, historyDialog)
  await page.keyboard.press('Escape')
  await historyDialog.waitFor({ state: 'hidden' })
  await tab('执行记录').click()
  await waitText('定时触发')
  await waitText('来源 · 定时任务')
  await waitText(scheduleName)
  await capture('10-schedule-source.png')
  console.log('PASS scheduled wake-up returned source association')

  const storageState = await context.storageState()
  const narrowContext = await browser.newContext({
    viewport: { width: 390, height: 844 },
    storageState,
  })
  const narrowPage = await narrowContext.newPage()
  narrowPage.setDefaultTimeout(20_000)
  const narrowErrors = []
  narrowPage.on('pageerror', (error) => narrowErrors.push(error.message))
  try {
    await narrowPage.goto(web + '/w/' + workspace.id + '/bot')
    await narrowPage
      .getByRole('heading', { name: 'Bot', exact: true })
      .first()
      .waitFor()
    const narrowComposer = narrowPage.getByLabel('发送消息', {
      exact: true,
    })
    await narrowComposer.waitFor()
    await until(
      () => narrowComposer.isEnabled(),
      25_000,
      'narrow Home composer to enable',
    )
    const overflow = await narrowPage.evaluate(() => ({
      scrollWidth: document.documentElement.scrollWidth,
      clientWidth: document.documentElement.clientWidth,
    }))
    assert(
      overflow.scrollWidth <= overflow.clientWidth + 1,
      `narrow layout overflows horizontally: ${JSON.stringify(overflow)}`,
    )
    await narrowComposer.fill('窄屏下继续工作')
    await checkSendTarget(narrowPage.getByRole('button', { name: '发送', exact: true }))
    const narrowViewport = await narrowPage.evaluate(() => ({
      innerWidth: window.innerWidth,
      innerHeight: window.innerHeight,
      scrollX: window.scrollX,
      scrollY: window.scrollY,
    }))
    const narrowComposerBox = await narrowComposer.boundingBox()
    const narrowShot = resolve(screenshotDir, '11-narrow-home.png')
    await narrowPage.screenshot({ path: narrowShot })
    await copyFile(
      narrowShot,
      resolve(artifactScreenshotDir, '11-narrow-home.png'),
    )
    assert(
      narrowComposerBox &&
        narrowComposerBox.x >= 0 &&
        narrowComposerBox.x + narrowComposerBox.width <=
          narrowViewport.innerWidth + 1 &&
        narrowComposerBox.y >= 0 &&
        narrowComposerBox.y + narrowComposerBox.height <=
          narrowViewport.innerHeight + 2,
      `narrow composer must fit and be reachable: box=${JSON.stringify(narrowComposerBox)} viewport=${JSON.stringify(narrowViewport)}`,
    )
    const narrowSend = narrowPage.getByRole('button', {
      name: '发送',
      exact: true,
    })
    await narrowSend.scrollIntoViewIfNeeded()
    const narrowSendBox = await narrowSend.boundingBox()
    assert(
      narrowSendBox &&
        narrowSendBox.x >= 0 &&
        narrowSendBox.x + narrowSendBox.width <= 391,
      'narrow send button must fit horizontally',
    )
    const narrowTaskEntry = narrowPage.getByRole('button', {
      name: '任务面板',
      exact: true,
    })
    await narrowTaskEntry.scrollIntoViewIfNeeded()
    assert(
      await narrowTaskEntry.isVisible(),
      'narrow task panel entry must be visible',
    )
    await narrowComposer.fill('窄屏下继续工作')
    const narrowMessageResponse = narrowPage.waitForResponse(
      (res) =>
        new URL(res.url()).pathname.endsWith(
          `/ai/bots/${createdBot.id}/conversations/${home.id}/messages`,
        ) && res.request().method() === 'POST',
    )
    await narrowSend.click()
    await rawJson(await narrowMessageResponse, 202)
    await narrowPage
      .getByText('Bot completed: 窄屏下继续工作', { exact: false })
      .first()
      .waitFor({ state: 'visible', timeout: 45_000 })
    assert.deepEqual(narrowErrors, [])
  } finally {
    await narrowContext.close()
  }
  console.log('PASS narrow viewport keeps composer, send and task entry operable')

  const evidence = await rawJson(await fetch(upstream + '/evidence'), 200)
  assert(evidence.some((event) => event.kind === 'ask'))
  assert(evidence.some((event) => event.kind === 'resume'))
  assert.deepEqual(errors, [])
  await delay(1000)
  verified = true
  console.log('PASS no browser page errors')
} finally {
  if (!verified) {
    await page
      .screenshot({ path: resolve(root, 'bot-e2e-failure.png') })
      .catch(() => undefined)
    console.error(
      'Bot E2E failed; main content snapshot:',
      (await page.locator('main').innerText().catch(() => '')).slice(-4000),
    )
  }
  await context.close()
  await browser.close()
}

await mkdir(dir, { recursive: true })
await copyFile(await video.path(), artifact)
const bytes = await readFile(artifact)
const verifier = await chromium.launch({
  headless: true,
  channel: 'msedge',
  args: ['--autoplay-policy=no-user-gesture-required'],
})
try {
  const playback = await verifier.newPage()
  await playback.goto(pathToFileURL(artifact).href)
  const metrics = await playback.evaluate(async () => {
    const video = document.querySelector('video')
    if (!video) throw new Error('Browser did not load the recording')
    video.muted = true
    video.playbackRate = 4
    await new Promise((resolvePlayback, rejectPlayback) => {
      const timeout = setTimeout(
        () => rejectPlayback(new Error('Recording did not play to ended')),
        60_000,
      )
      video.addEventListener(
        'ended',
        () => {
          clearTimeout(timeout)
          resolvePlayback()
        },
        { once: true },
      )
      video.addEventListener(
        'error',
        () => {
          clearTimeout(timeout)
          rejectPlayback(new Error('Playback failed'))
        },
        { once: true },
      )
      if (video.ended) {
        clearTimeout(timeout)
        resolvePlayback()
      } else {
        video.play().catch(rejectPlayback)
      }
    })
    const quality = video.getVideoPlaybackQuality()
    return {
      ended: video.ended,
      duration: Number.isFinite(video.duration)
        ? video.duration
        : video.currentTime,
      width: video.videoWidth,
      height: video.videoHeight,
      frames: quality.totalVideoFrames,
      droppedFrames: quality.droppedVideoFrames,
    }
  })
  assert(metrics.ended && metrics.frames > 0 && metrics.duration > 0)
  assert.equal(metrics.width, viewport.width)
  assert.equal(metrics.height, viewport.height)
  const screenshots = (await readdir(screenshotDir)).sort()
  console.log(
    JSON.stringify({
      artifact,
      bytes: bytes.length,
      sha256: createHash('sha256').update(bytes).digest('hex'),
      ...metrics,
      screenshotDir,
      artifactScreenshotDir,
      screenshots,
    }),
  )
} finally {
  await verifier.close()
}
