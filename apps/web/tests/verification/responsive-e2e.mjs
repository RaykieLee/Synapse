import assert from 'node:assert/strict'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { chromium } from 'playwright'
import { auditRoutes, viewports } from './responsive-routes.mjs'

const base = new URL(process.env.SYNAPSE_QA_WEB ?? 'http://127.0.0.1:15173')
assert(['127.0.0.1', 'localhost'].includes(base.hostname), 'Run write tests against an isolated local stack')
const output = resolve(process.env.SYNAPSE_QA_OUTPUT ?? '../../.artifacts/responsive-qa/evidence', 'e2e')
const fixtures = resolve(process.env.SYNAPSE_QA_DIR ?? '../../.artifacts/responsive-qa')
const { workspaceId, connectionId } = JSON.parse(await readFile(resolve(fixtures, 'targets.json'), 'utf8'))
const identityPath = `/system/social/clients/${connectionId}`
const directoryPath = `/social/clients/${connectionId}/sync-runs`
const realm = JSON.parse(await readFile(resolve(fixtures, 'realm.json'), 'utf8'))
const requested = process.argv.slice(2)
const suffix = Date.now().toString(36)
const run = resolve(output, suffix)
const summary = []
const email = process.env.SYNAPSE_QA_USER
const password = process.env.SYNAPSE_QA_PASSWORD
assert(email && password, 'Supply local QA credentials')

const tests = {
  'auth-oidc-directory': ['mobile', async ({ page, context }) => {
    const jit = realm.users.find((user) => user.username === 'qi.lin')
    const synced = realm.users.find((user) => user.username === 'ning.zhou')
    const missing = realm.users.find((user) => user.username === 'qa-user-missing-email')
    const before = await adminJson(`/users?keyword=${encodeURIComponent(jit.email)}`)
    const alreadyProvisioned = before.items.some((user) => user.email === jit.email)

    await go(page, '/auth/login')
    await page.getByRole('button', { name: /验收企业统一身份/ }).click()
    await page.waitForURL('http://keycloak.test:18080/realms/synapse-qa/**')
    const redirect = new URL(page.url())
    assert.equal(redirect.searchParams.get('code_challenge_method'), 'S256')
    for (const parameter of ['state', 'nonce', 'code_challenge']) assert(redirect.searchParams.get(parameter))
    await page.locator('#username').fill(jit.username)
    await page.locator('#password').fill(jit.credentials[0].value)
    await Promise.all([page.waitForURL('**/dashboard'), page.locator('#kc-login').click()])
    const actor = await sessionJson(page, '/users/me')
    assert.equal(actor.email, jit.email)
    assert.equal(actor.is_superuser, false)
    const memberships = await sessionJson(page, '/tenants/me')
    assert.equal(memberships.length, 1)
    const userWorkspaceList = await sessionJson(page, '/workspaces')
    assert.equal(userWorkspaceList.total, 0)
    await context.clearCookies()
    await page.evaluate(() => localStorage.clear())
    await signIn(page)
    const scope = (await sessionJson(page, '/tenants/me')).find((item) => item.is_current).tenant.id
    assert.equal(memberships[0].tenant.id, scope)

    await go(page, `${identityPath}?tab=sync`)
    const preview = await apiAction(page, directoryPath, () =>
      page.getByRole('button', { name: '生成全量预览' }).click())
    const previewRun = await waitForRun(page, preview.id, 'preview_ready')
    const previewItems = (await sessionJson(page, `${directoryPath}/${preview.id}/items`)).items
    assert(previewItems.some((item) => item.object_type === 'user' && item.after?.email === synced.email)
      || previewItems.some((item) => item.display_name?.includes(synced.firstName)))
    assert(previewItems.some((item) => item.reason_code === 'EMAIL_REQUIRED'))
    assert.equal(previewRun.stats_json.conflicts, 0)
    await page.getByRole('button', { name: '执行此预览', exact: true }).click()
    const applying = await apiAction(page, directoryPath, () =>
      page.getByRole('alertdialog').getByRole('button', { name: '执行此预览' }).click())
    const applied = await waitForRun(page, applying.id, 'succeeded')
    assert.equal(applied.stats_json.failed, 0)
    assert(applied.stats_json.applied >= 6)
    assert.equal(applied.stats_json.skipped, 1)

    await page.getByRole('tab', { name: '执行记录' }).click()
    await page.getByRole('button', { name: new RegExp(applying.id) }).click()
    await page.getByRole('heading', { name: new RegExp(applying.id) }).waitFor()
    await go(page, '/system/users')
    await page.getByRole('textbox', { name: /搜索姓名、邮箱/ }).fill(synced.email)
    const userRow = page.getByRole('row').filter({ hasText: synced.email })
    await userRow.getByRole('button', { name: '部门与来源岗位' }).click()
    const directory = page.getByRole('dialog')
    await directory.getByText('产品研发部', { exact: true }).waitFor()
    await directory.getByText('研发工程师', { exact: true }).waitFor()
    await closeDialog(page)
    await go(page, '/system/departments')
    await page.getByText('客户交付部', { exact: true }).first().waitFor()
    await page.getByText('产品研发部', { exact: true }).first().waitFor()
    await go(page, '/system/posts')
    await page.getByText('研发工程师', { exact: true }).first().waitFor()
    await page.getByText('交付经理', { exact: true }).first().waitFor()
    await go(page, '/system/social/users')
    const externalAccount = page.locator('article').filter({ hasText: synced.email })
    await externalAccount.scrollIntoViewIfNeeded()
    await assertHitTarget(externalAccount.getByRole('button', { name: '解除绑定' }))
    const people = await sessionJson(page, '/users?page_size=100')
    assert(!people.items.some((person) => person.full_name === `${missing.firstName} ${missing.lastName}`))
    return { jit: alreadyProvisioned ? 'existing binding' : 'created by first sign-in', preview: preview.id, apply: applying.id, stats: applied.stats_json }
  }, false],

  'authentication': ['tablet', async ({ page }) => {
    await go(page, '/auth/register')
    await page.getByRole('heading', { name: '自助注册已关闭' }).waitFor()
    await go(page, '/auth/login')
    await page.locator('#login-email').fill('qa-person-2@example.com')
    await page.locator('#login-password').fill(`Incorrect-${suffix}!`)
    await apiAction(page, '/login/access-token', () => page.locator('form button[type=submit]').click(), 'POST', [400, 401])
    await page.getByRole('alert').first().waitFor()
    await go(page, '/auth/forgot-password')
    const recipient = 'qa-person-2@example.com'
    const previousMessages = new Set((await mailMessages(recipient)).map((message) => message.ID))
    await page.locator('#forgot-email').fill(recipient)
    await apiAction(page, /\/password-recovery\//, () => page.locator('form button[type=submit]').click())
    const messages = await poll(async () => {
      const result = await mailMessages(recipient)
      return result.find((message) => !previousMessages.has(message.ID)) || null
    })
    const mail = await (await fetch(`${mailpit()}/api/v1/message/${messages.ID}`)).json()
    const resetLink = [...`${mail.HTML}\n${mail.Text}`.matchAll(/https?:\/\/[^"'\s<>]+/g)]
      .map(([url]) => url.replaceAll('&amp;', '&'))
      .find((url) => /\/(?:auth\/)?reset-password\?/.test(url))
    assert(resetLink && new URL(resetLink).origin === base.origin)
    const oldLink = new URL(resetLink)
    oldLink.pathname = '/reset-password'
    await page.goto(oldLink.href)
    await page.waitForURL('**/auth/reset-password?*')
    await page.goto(resetLink)
    const next = `Responsive-Reset-${suffix}!`
    await page.locator('#new-password').fill(next)
    await page.locator('#confirm-password').fill(next)
    await apiAction(page, '/reset-password/', () => page.locator('form button[type=submit]').click())
    await signIn(page, recipient, next)
    assert.equal((await sessionJson(page, '/users/me')).email, recipient)
  }, false],

  'workspace-items': ['tablet', async ({ page }) => {
    await go(page, '/dashboard')
    await switchWorkspace(page)
    await page.getByRole('link', { name: /进入 Items/ }).click()
    await page.waitForURL(`**/w/${workspaceId}/items`)
    const title = `端到端工作项 ${suffix}`
    await page.getByRole('button', { name: '新建条目' }).click()
    const form = page.getByRole('dialog')
    await form.locator('#item-title').fill(title)
    await form.locator('#item-description').fill('验证创建、编辑、导出与删除')
    await apiAction(page, '/items/', () => submit(form))
    const row = page.getByRole('row').filter({ hasText: title })
    await row.getByRole('button', { name: '编辑' }).click()
    await form.locator('#item-title').fill(`${title} 已更新`)
    await apiAction(page, /\/items\/[0-9a-f-]+$/, () => submit(form), 'PATCH')
    await row.getByText(`${title} 已更新`, { exact: true }).waitFor()
    const download = page.waitForEvent('download')
    await page.getByRole('button', { name: '导出 CSV' }).click()
    assert.match((await download).suggestedFilename(), /\.csv$/i)
    await row.getByRole('button', { name: '删除' }).click()
    await apiAction(page, /\/items\/[0-9a-f-]+$/, () => confirmDialog(page), 'DELETE')
    await row.waitFor({ state: 'hidden' })
    await go(page, `/workspaces/${workspaceId}/members`)
    await page.getByRole('button', { name: '添加成员' }).click()
    await page.getByRole('dialog').waitFor()
    await closeDialog(page)
    await go(page, '/workspaces')
    await page.getByRole('button', { name: '新建协作空间' }).click()
    const workspace = page.getByRole('dialog')
    await workspace.getByRole('textbox').first().fill(`验收空间 ${suffix}`)
    await workspace.getByRole('textbox').nth(1).fill(`qa-e2e-${suffix}`)
    await apiAction(page, '/workspaces', () => submit(workspace))
    await page.getByText(`验收空间 ${suffix}`, { exact: true }).first().waitFor()
  }],

  'admin-directory': ['desktop', async ({ page }) => {
    for (const [route, action, fields, endpoint] of [
      ['departments', '新建部门', { 'dept-name': `验收部门 ${suffix}`, 'dept-code': `qa-dept-${suffix}` }, '/departments'],
      ['posts', '新建岗位', { 'post-name': `验收岗位 ${suffix}`, 'post-code': `qa-post-${suffix}` }, '/posts'],
      ['roles', '新建角色', { 'rbac-role-name': `验收角色 ${suffix}`, 'rbac-role-code': `qa-role-${suffix}` }, '/roles'],
      ['users', '新建用户', { 'rbac-user-email': `ui-${suffix}@example.com`, 'rbac-user-name': `端到端用户 ${suffix}`, 'rbac-user-pwd': `Responsive-User-${suffix}!` }, '/users'],
    ]) {
      await go(page, `/system/${route}`)
      await page.getByRole('button', { name: action, exact: true }).click()
      const form = page.getByRole('dialog')
      for (const [field, value] of Object.entries(fields)) await form.locator(`#${field}`).fill(value)
      await apiAction(page, endpoint, () => submit(form))
      const record = Object.values(fields)[0]
      const search = page.locator('main').getByRole('textbox', { name: /^搜索/ }).first()
      await search.fill(record)
      await page.getByText(record, { exact: true }).first().waitFor()
    }
    await go(page, '/system/menus')
    await page.getByText('折叠全部', { exact: true }).click()
    await page.getByText('展开全部', { exact: true }).click()
    await openAndClose(page, '新增顶级菜单')
    await go(page, '/system/dictionaries')
    await page.getByRole('button', { name: /交付优先级/ }).click()
    await page.getByText('常规', { exact: true }).first().waitFor()
    await openAndClose(page, '新增字典项')
    await go(page, '/infra/settings')
    await page.getByRole('textbox', { name: /搜索参数/ }).fill('system.name')
    const systemRow = page.getByRole('row').filter({ hasText: 'system.name' })
    await systemRow.getByRole('button', { name: '编辑' }).click()
    await closeDialog(page)
  }],

  'files-and-logs': ['mobile', async ({ page }) => {
    await go(page, '/infra/files/channels')
    await openAndClose(page, '新增渠道')
    await go(page, '/infra/files/config')
    await page.locator('#upload-max-size').waitFor()
    await go(page, '/infra/files/list')
    await page.getByRole('button', { name: '上传文件' }).click()
    const form = page.getByRole('dialog')
    const name = `responsive-${suffix}.txt`
    await form.locator('#file-input').setInputFiles({
      name, mimeType: 'text/plain', buffer: Buffer.from('Synapse responsive test\n'),
    })
    await apiAction(page, '/files/upload', () => submit(form))
    const row = page.getByRole('row').filter({ hasText: name })
    await row.getByText(name, { exact: true }).waitFor()
    await row.getByRole('button', { name: '删除' }).click()
    await apiAction(page, /\/files\/[0-9a-f-]+$/, () => confirmDialog(page), 'DELETE')
    await row.waitFor({ state: 'hidden' })
    for (const log of ['login', 'operation']) {
      await go(page, `/logs/${log}`)
      await page.getByRole('textbox', { name: /搜索邮箱、IP 或路径/ }).fill(email)
      await page.getByRole('button', { name: '应用', exact: true }).click()
      const detail = page.getByRole('button', { name: '查看详情', exact: true }).first()
      await detail.waitFor()
      await assertHitTarget(detail)
      await detail.click()
      await page.getByRole('dialog').getByText(email, { exact: true }).first().waitFor()
      await closeDialog(page)
    }
  }],

  'messages-and-channels': ['tablet', async ({ page }) => {
    await go(page, '/system/message-center/notices')
    await page.getByRole('button', { name: '新增公告' }).click()
    const notice = page.getByRole('dialog')
    const title = `验收公告 ${suffix}`
    await notice.getByLabel('标题', { exact: false }).fill(title)
    await notice.getByLabel('内容', { exact: false }).fill('走查发布和我的消息')
    await apiAction(page, '/notices', () => submit(notice))
    const row = page.getByRole('row').filter({ hasText: title })
    await apiAction(page, /\/notices\/[0-9a-f-]+\/publish$/, () =>
      row.getByRole('button', { name: '发布', exact: true }).click())
    await row.getByText('已发布', { exact: true }).waitFor()
    await go(page, '/system/message-center/messages')
    const message = page.getByRole('row').filter({ hasText: title })
    await message.getByRole('button', { name: '查看详情' }).click()
    await page.getByRole('dialog').getByText(title).waitFor()
    await closeDialog(page)
    await go(page, '/system/message-center/site-messages/templates')
    await openAndClose(page, '发送测试')
    await go(page, '/system/message-center/site-messages/list')
    await page.getByRole('textbox', { name: /搜索标题/ }).waitFor()
    await go(page, '/system/message-center/mail/accounts')
    await openAndClose(page, '新增账户')
    await go(page, '/system/message-center/mail/templates')
    await page.getByRole('row').filter({ hasText: 'qa-mail-template' })
      .getByRole('button', { name: '发送测试' }).click()
    const mail = page.getByRole('dialog')
    const recipient = `qa-mail-${suffix}@example.com`
    await mail.locator('#mail-test-to').fill(recipient)
    await mail.locator('#mail-test-param-name').fill('端到端测试收件人')
    await apiAction(page, /\/mail\/templates\/[0-9a-f-]+\/send-test$/, () => submit(mail))
    await poll(async () => (await mailMessages(recipient))[0] || null)
    await go(page, '/system/message-center/mail/logs')
    await page.getByRole('row').filter({ hasText: recipient })
      .getByRole('button', { name: '查看详情' }).click()
    await page.getByRole('dialog').getByText(recipient, { exact: true }).first().waitFor()
    await closeDialog(page)
    await go(page, '/system/message-center/sms/channels')
    await openAndClose(page, '新增渠道')
    await go(page, '/system/message-center/sms/templates')
    await page.getByRole('row').filter({ hasText: 'qa-sms-template' })
      .getByRole('button', { name: '发送测试' }).click()
    const sms = page.getByRole('dialog')
    await sms.locator('#sms-test-mobile').fill('13800000042')
    await sms.locator('#sms-test-param-name').fill('端到端测试收件人')
    const sent = await apiAction(page, /\/sms\/templates\/[0-9a-f-]+\/send-test$/, () => submit(sms))
    assert.equal(sent.send_status, 'success')
    await go(page, '/system/message-center/sms/logs')
    await page.getByRole('row').filter({ hasText: '13800000042' })
      .getByRole('button', { name: '查看详情' }).first().click()
    await page.getByRole('dialog').getByText(sent.template_content, { exact: true }).waitFor()
    await closeDialog(page)
  }],

  'gateway-data-plane': ['mobile', async ({ page, context }) => {
    await go(page, '/gateway/providers')
    const provider = page.locator('[data-slot="card"]').filter({ hasText: 'Mock OpenAI (Primary)' })
    await assertHitTarget(provider.getByRole('switch', { name: '启用密钥 Primary Key' }))
    await apiAction(page, /\/gateway\/providers\/[0-9a-f-]+\/test$/, () =>
      provider.getByRole('button', { name: '测试连通' }).click())
    await provider.getByText(/连通成功/).waitFor()
    await openAndClose(page, /编辑 Mock OpenAI/)
    await go(page, '/gateway/groups')
    await page.getByRole('button', { name: /编辑路由组.*Failover Demo/ }).click()
    const editor = page.getByRole('dialog')
    const first = editor.getByRole('textbox', { name: '候选 1 模型' })
    const second = editor.getByRole('textbox', { name: '候选 2 模型' })
    const initial = await first.inputValue()
    const alternate = await second.inputValue()
    assert.notEqual(initial, alternate)
    await editor.getByRole('button', { name: '下移候选 1' }).click()
    assert.equal(await first.inputValue(), alternate)
    await editor.getByRole('button', { name: '上移候选 2' }).click()
    assert.equal(await first.inputValue(), initial)
    await closeDialog(page)
    await go(page, '/gateway/keys')
    await page.getByRole('button', { name: /一键填入/ }).click()
    await page.locator('#gateway-playground-session').fill(`qa-playground-${suffix}`)
    const result = await apiAction(page, '/gateway/playground/chat', () =>
      page.getByRole('button', { name: '发送请求' }).click())
    assert(result.attempts.some((attempt) => attempt.status === 'succeeded'))
    assert(result.attempts.length > 1)
    await page.getByText('客户端返回（已还原）', { exact: true }).waitFor()
    await page.getByRole('button', { name: '新建 API Key' }).click()
    const keyForm = page.getByRole('dialog')
    const keyName = `本地端到端密钥 ${suffix}`
    await keyForm.getByPlaceholder('Claude Code / Laptop').fill(keyName)
    const key = await apiAction(page, '/gateway/keys', () =>
      keyForm.getByRole('button', { name: '创建密钥' }).click())
    const gateway = process.env.SYNAPSE_QA_GATEWAY ?? 'http://127.0.0.1:18011'
    const headers = { Authorization: `Bearer ${key.raw_key}` }
    const models = await fetch(`${gateway}/v1/models`, { headers })
    assert.equal(models.status, 200)
    const modelIds = (await models.json()).data.map((model) => model.id)
    assert(modelIds.includes('failover-demo'))
    const inference = await fetch(`${gateway}/v1/chat/completions`, {
      method: 'POST', headers: { ...headers, 'Content-Type': 'application/json' },
      body: JSON.stringify({ model: 'failover-demo', messages: [{ role: 'user', content: 'QA synthetic gateway check' }] }),
    })
    assert.equal(inference.status, 200)
    assert((await inference.json()).choices.length)
    await keyForm.getByRole('button', { name: '完成' }).click()
    await page.getByRole('tab', { name: /^API 密钥/ }).click()
    const revoke = page.getByRole('button', { name: `吊销密钥 ${keyName}` })
    await assertHitTarget(revoke)
    page.once('dialog', (dialog) => dialog.accept())
    await apiAction(page, `/gateway/keys/${key.id}`, () => revoke.click(), 'DELETE')
    assert.equal((await fetch(`${gateway}/v1/models`, { headers })).status, 401)
    await context.grantPermissions(['clipboard-read', 'clipboard-write'])
    await page.getByRole('tab', { name: '接入指南' }).click()
    await page.getByRole('button', { name: '复制地址' }).click()
    assert.equal(await page.evaluate(() => navigator.clipboard.readText()), `${gateway}/v1`)
  }],

  'gateway-observability': ['tablet', async ({ page }) => {
    await go(page, '/gateway/usage')
    await page.getByRole('button', { name: '24 小时' }).click()
    const download = page.waitForEvent('download')
    await page.getByRole('button', { name: '导出 CSV' }).click()
    assert.match((await download).suggestedFilename(), /\.csv$/i)
    await page.getByRole('button', { name: /^上下文/ }).click()
    await page.getByRole('button', { name: '400 格', exact: true }).click()
    await go(page, '/gateway/masking')
    await openAndClose(page, '新增规则')
    const sample = '验收邮件地址 masking-check@example.com'
    await page.locator('main textarea').fill(sample)
    const masked = await apiAction(page, '/gateway/masking/test', () =>
      page.getByRole('button', { name: '测试脱敏' }).click())
    assert(masked.redaction_count > 0)
    assert(!masked.redacted.includes('masking-check@example.com'))
    assert.equal(masked.restored, sample)
    await page.getByText(masked.redacted, { exact: true }).waitFor()
    await page.getByText(masked.restored, { exact: true }).and(page.locator('div')).waitFor()
    await go(page, '/gateway/alerts')
    const recipient = `qa-alert-${suffix}@example.com`
    await page.getByPlaceholder('ops@company.com, oncall@company.com').fill(recipient)
    const config = await apiAction(page, '/gateway/alerts/config', () =>
      page.getByRole('button', { name: '保存告警策略' }).click(), 'PUT')
    assert.deepEqual(config.to_emails, [recipient])
    await page.getByText('告警策略已保存', { exact: true }).waitFor()
    const delivery = await apiAction(page, '/gateway/alerts/test', () =>
      page.getByRole('button', { name: '发送测试邮件' }).click())
    assert(delivery.ok, delivery.error)
    await poll(async () => (await mailMessages(recipient))[0] || null)
  }],

  'profile-and-governance': ['desktop', async ({ page, context }) => {
    await go(page, '/profile')
    const fullName = page.locator('#profile-full-name')
    const previous = await fullName.inputValue()
    await fullName.fill(`验收管理员 ${suffix}`)
    await apiAction(page, '/users/me', () => submit(page.locator('main')), 'PATCH')
    await page.reload()
    assert.equal(await fullName.inputValue(), `验收管理员 ${suffix}`)
    await fullName.fill(previous)
    await apiAction(page, '/users/me', () => submit(page.locator('main')), 'PATCH')
    await page.getByRole('tab', { name: '修改密码' }).click()
    await page.locator('#current-password').fill(password)
    await page.locator('#new-password').fill(`Mismatch-${suffix}!`)
    await page.locator('#confirm-new-password').fill(`Different-${suffix}!`)
    await page.getByRole('button', { name: '更新密码' }).click()
    assert.equal(await page.locator('#confirm-new-password').getAttribute('aria-invalid'), 'true')
    await page.getByRole('tab', { name: /双重验证/ }).click()
    await openAndClose(page, /启用双重验证|继续完成设置/)
    await page.getByRole('tab', { name: '外观与显示' }).click()
    await page.getByRole('button', { name: '应用到此浏览器' }).waitFor()
    await go(page, '/tenants/list')
    await page.getByRole('button', { name: '列显示' }).click()
    await page.getByRole('menu').waitFor()
    await page.keyboard.press('Escape')
    await openAndClose(page, '创建租户')
    await go(page, '/tenants/plans')
    await openAndClose(page, '查看菜单')
    await openAndClose(page, '模块权益')
    await go(page, '/tenants/templates')
    await openAndClose(page, '新建模板')
    await go(page, '/tenants/modules')
    await page.getByRole('button', { name: /4 层决策/ }).click()
    await context.grantPermissions(['clipboard-read', 'clipboard-write'])
    await page.getByRole('button', { name: '复制清单摘要' }).first().click()
    assert.match(await page.evaluate(() => navigator.clipboard.readText()), /^(sha256:)?[a-f0-9]{64}$/)
    await page.getByRole('tab', { name: '租户授权与覆盖' }).click()
    await page.getByRole('tabpanel').waitFor()
  }],

  'oauth-and-connections': ['desktop', async ({ page, context }) => {
    await go(page, '/system/oauth2/clients')
    await openAndClose(page, '新增客户端')
    await go(page, '/system/oauth2/tokens')
    const tokens = await sessionJson(page, '/oauth2/tokens?client_id=qa-oauth')
    for (const active of tokens.items.filter((item) => !item.revoked_at)) {
      await page.reload()
      const tokenRow = page.locator('tr').filter({ has: page.getByText('qa-oauth', { exact: true }) })
        .filter({ has: page.getByText(active.user_email, { exact: true }) })
        .filter({ has: page.getByRole('button', { name: '吊销', exact: true }) })
      await tokenRow.scrollIntoViewIfNeeded()
      await tokenRow.getByRole('button', { name: '吊销', exact: true }).click()
      await apiAction(page, `/oauth2/tokens/${active.id}`, () => confirmDialog(page), 'DELETE')
      assert((await sessionJson(page, `/oauth2/tokens?client_id=qa-oauth`)).items
        .find((item) => item.id === active.id)?.revoked_at)
    }
    await go(page, '/system/social/clients')
    await openAndClose(page, '新增连接')
    await go(page, identityPath)
    await apiAction(page, /\/social\/clients\/[0-9a-f-]+\/test/, () =>
      page.getByRole('button', { name: '测试登录' }).click())
    await apiAction(page, /\/social\/clients\/[0-9a-f-]+\/test/, () =>
      page.getByRole('button', { name: '测试同步' }).click())
    await page.getByRole('tab', { name: '登录配置' }).click()
    await context.grantPermissions(['clipboard-read', 'clipboard-write'])
    await page.getByRole('button', { name: '复制回调地址' }).click()
    assert.equal(await page.evaluate(() => navigator.clipboard.readText()),
      `${base.origin}/api/v1/login/oidc/qa-oa/callback`)
  }],
}

for (const [device, viewport] of Object.entries(viewports)) {
  tests[`navigation-${device}`] = [device, async ({ page }) => {
    await go(page, '/dashboard')
    const active = page.locator('nav [aria-current=page]')
    await active.filter({ hasText: '仪表盘' }).waitFor()
    const inline = page.locator('[data-slot=sidebar-container]')
    if (viewport.width < 1024) {
      assert.equal(await inline.count(), 0)
      await page.getByRole('button', { name: 'Toggle Sidebar' }).click()
      await page.getByRole('dialog', { name: 'Sidebar' }).getByText('系统管理').waitFor()
      await page.keyboard.press('Escape')
    } else {
      assert(await inline.isVisible())
    }
    await page.getByRole('button', { name: '快速导航' }).click()
    const quickNavigation = page.locator('[data-quick-navigation=true]')
    await quickNavigation.waitFor()
    assert.equal(await quickNavigation.count(), 1)
    const quickSearch = quickNavigation.getByRole('combobox')
    await quickSearch.fill('个人账号与安全')
    await quickNavigation.getByRole('option', { name: /^个人账号与安全/ }).click()
    await page.waitForURL('**/profile')
    await quickNavigation.waitFor({ state: 'hidden' })
    for (const category of auditRoutes({ workspaceId, connectionId }).filter(({ name }) => name.endsWith('-category'))) {
      await go(page, category.path)
      const first = page.locator('main ul').getByRole('link').first()
      const href = await first.getAttribute('href')
      assert(href.startsWith(category.path))
      await first.click()
      await page.waitForURL((url) => url.pathname === href)
    }
    for (const path of ['/integrations/', '/tenants/unavailable']) {
      await go(page, path)
      await page.getByRole('link', { name: '前往仪表盘' }).click()
      await page.waitForURL('**/dashboard')
    }
  }]
}

assert(requested.every((name) => name in tests), 'Unknown test case')
await mkdir(run, { recursive: true })
const browser = await chromium.launch({
  headless: process.env.SYNAPSE_QA_HEADLESS === '1',
  args: ['--proxy-server=direct://', '--proxy-bypass-list=*', '--host-resolver-rules=MAP keycloak.test 127.0.0.1, EXCLUDE localhost'],
})
try {
  for (const [name, [device, exercise, authenticated = true]] of Object.entries(tests)) {
    if (requested.length && !requested.includes(name)) continue
    const viewport = viewports[device]
    const context = await browser.newContext({ locale: 'zh-CN', viewport, recordVideo: { dir: run, size: viewport } })
    const page = await context.newPage()
    const result = { name, device }
    try {
      if (authenticated) await signIn(page)
      result.details = await exercise({ page, context })
      result.status = 'passed'
    } catch (error) {
      result.status = 'failed'
      result.error = error.message.split('\n').slice(0, 5).join('\n')
      await page.screenshot({ path: resolve(run, `${name}-failure.png`) }).catch(() => {})
    } finally {
      await context.close()
      result.video = `${name}.webm`
      await page.video().saveAs(resolve(run, result.video))
      await page.video().delete()
      summary.push(result)
      await writeFile(resolve(run, 'results.json'), JSON.stringify(summary, null, 2))
      console.log(`${name} ${result.status}${result.error ? `: ${result.error}` : ''}`)
    }
  }
} finally {
  await browser.close()
}
console.log(`E2E evidence: ${run}`)
assert(!summary.some((test) => test.status === 'failed'), 'See flow results and recordings')

async function go(page, path) {
  await page.goto(new URL(path, base).href)
  await page.waitForLoadState('networkidle')
}

async function switchWorkspace(page) {
  const trigger = page.getByRole('button', { name: '切换协作空间' })
  if (!(await trigger.isVisible())) {
    await page.getByRole('button', { name: 'Toggle Sidebar' }).click()
  }
  await trigger.click()
  await page.getByRole('button', { name: /产品交付空间/ }).click()
  await page.getByRole('button', { name: '切换协作空间' }).filter({ hasText: '产品交付空间' }).waitFor()
}

async function signIn(page, user = email, secret = password) {
  await page.goto(new URL('/auth/login', base).href)
  await page.locator('#login-email').fill(user)
  await page.locator('#login-password').fill(secret)
  await Promise.all([page.waitForURL('**/dashboard'), page.locator('form button[type=submit]').click()])
}

async function apiAction(page, path, trigger, method = 'POST', statuses = [200, 201, 202, 204]) {
  const responseTask = page.waitForResponse((response) => {
    const url = new URL(response.url())
      const endpoint = url.pathname.replace(/^\/api\/v1/, '').replace(/\/$/, '')
    return url.origin === base.origin && method === response.request().method()
      && (path instanceof RegExp ? path.test(endpoint) : endpoint === path.replace(/\/$/, ''))
  }, { timeout: 12_000 })
  const [response] = await Promise.all([responseTask, trigger()])
  assert(statuses.includes(response.status()), `${method} ${new URL(response.url()).pathname}: ${response.status()}`)
  return response.status() === 204 ? undefined : response.json()
}

async function authenticatedJson(path, token) {
  const response = await fetch(new URL(`/api/v1${path}`, base), {
    headers: { Authorization: `Bearer ${token}` },
  })
  assert(response.ok, `${path} returned ${response.status}`)
  return response.json()
}

async function sessionJson(page, path) {
  const token = await page.evaluate(() => localStorage.getItem('synapse:access-token'))
  assert(token, 'Browser session was not established')
  return authenticatedJson(path, token)
}

async function adminJson(path) {
  const response = await fetch(new URL('/api/v1/login/access-token', base), {
    method: 'POST',
    body: new URLSearchParams({ username: email, password }),
  })
  assert(response.ok, 'Local QA admin login failed')
  return authenticatedJson(path, (await response.json()).access_token)
}

async function poll(action) {
  for (let attempt = 0; attempt < 35; attempt++) {
    const result = await action()
    if (result) return result
    await new Promise((done) => setTimeout(done, 600))
  }
  throw new Error('Timed out waiting for the asynchronous result')
}

async function waitForRun(page, id, status) {
  return poll(async () => {
    const record = await sessionJson(page, `${directoryPath}/${id}`)
    assert(!['failed', 'partial', 'cancelled'].includes(record.status),
      `Sync ${id} ${record.status}: ${record.error_code ?? 'no error code'}`)
    return record.status === status ? record : null
  })
}

function mailpit() {
  return process.env.SYNAPSE_QA_MAILPIT ?? 'http://127.0.0.1:18025'
}

async function mailMessages(recipient) {
  const response = await fetch(`${mailpit()}/api/v1/search?query=${encodeURIComponent(`to:${recipient}`)}`)
  assert(response.ok)
  return (await response.json()).messages ?? []
}

function submit(form) {
  return form.locator('button[type=submit]').click()
}

function confirmDialog(page) {
  return page.getByRole('alertdialog').getByRole('button', { name: /确认|确定|删除|吊销|发布/ }).last().click()
}

async function closeDialog(page) {
  const dialog = page.getByRole('dialog')
  await dialog.waitFor()
  await page.keyboard.press('Escape')
  await dialog.waitFor({ state: 'hidden' })
}

async function openAndClose(page, name) {
  await page.getByRole('button', { name }).first().click()
  await closeDialog(page)
}

async function assertHitTarget(locator) {
  await locator.waitFor()
  await locator.evaluate((element) => element.scrollIntoView({ block: 'nearest', inline: 'nearest' }))
  const clickable = await locator.evaluate((element) => {
    const bounds = element.getBoundingClientRect()
    const target = document.elementFromPoint(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2)
    return element.contains(target)
  })
  assert(clickable, 'Control is clipped or covered')
}
