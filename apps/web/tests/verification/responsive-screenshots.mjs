import assert from 'node:assert/strict'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { chromium } from 'playwright'
import { auditRoutes, viewports } from './responsive-routes.mjs'

const base = new URL(process.env.SYNAPSE_QA_WEB ?? 'http://127.0.0.1:15173')
const state = process.argv[2]
assert(['before', 'after'].includes(state), 'Pass before or after as the first argument')
const root = resolve(process.env.SYNAPSE_QA_DIR ?? '../../.artifacts/responsive-qa')
const targets = JSON.parse(await readFile(resolve(root, 'targets.json'), 'utf8'))
const output = resolve(process.env.SYNAPSE_QA_OUTPUT ?? resolve(root, 'evidence'), state)
const requestedRoutes = process.argv.slice(3)
const routes = auditRoutes(targets).filter(({ name }) =>
  requestedRoutes.length === 0 || requestedRoutes.includes(name),
)
assert(routes.length, 'No matching audit routes')
const browser = await chromium.launch({ headless: process.env.SYNAPSE_QA_HEADLESS === '1' })

const results = []
try {
  const credentials = {
    email: process.env.SYNAPSE_QA_USER,
    password: process.env.SYNAPSE_QA_PASSWORD,
  }
  assert(credentials.email && credentials.password, 'Supply local QA credentials')
  const loginContext = await browser.newContext({ locale: 'zh-CN' })
  const loginPage = await loginContext.newPage()
  await loginPage.goto(new URL('/auth/login', base).href)
  await loginPage.locator('#login-email').fill(credentials.email)
  await loginPage.locator('#login-password').fill(credentials.password)
  await Promise.all([
    loginPage.waitForURL('**/dashboard'),
    loginPage.locator('form button[type=submit]').click(),
  ])
  const browserState = await loginContext.storageState()
  await loginContext.close()

  for (const [device, viewport] of Object.entries(viewports)) {
    const directory = resolve(output, device)
    await mkdir(directory, { recursive: true })
    const options = { viewport, locale: 'zh-CN', colorScheme: 'light', reducedMotion: 'reduce' }
    const publicContext = await browser.newContext(options)
    const privateContext = await browser.newContext({ ...options, storageState: browserState })
    const publicPage = await publicContext.newPage()
    const privatePage = await privateContext.newPage()

    for (const entry of routes) {
      const page = entry.authenticated ? privatePage : publicPage
      const errors = []
      const readResponse = (response) => {
        const url = new URL(response.url())
        if (url.origin === base.origin && url.pathname.startsWith('/api/') && response.status() >= 400) {
          errors.push(`${response.status()} ${url.pathname}`)
        }
      }
      const readPageError = (error) => errors.push(error.message.split('\n')[0])
      page.on('response', readResponse)
      page.on('pageerror', readPageError)
      const result = { name: entry.name, path: entry.path, device, errors }
      try {
        await page.goto(new URL(entry.path, base).href, { waitUntil: 'domcontentloaded', timeout: 15_000 })
        if (entry.tab) {
          await page.getByRole('tab', { name: entry.tab }).or(
            page.getByRole('button', { name: entry.tab }),
          ).first().click({ timeout: 6_000 })
        }
        await page.waitForLoadState('networkidle', { timeout: 12_000 })
        await page.evaluate(() => document.fonts.ready.then(() => undefined))
        result.actualPath = new URL(page.url()).pathname
        result.metrics = await page.evaluate(measureLayout)
        assert.equal(result.actualPath.replace(/\/$/, ''), new URL(entry.path, base).pathname.replace(/\/$/, ''))
        assert(result.metrics.title, 'No visible page heading')
      } catch (error) {
        errors.push(error.message.split('\n')[0])
      } finally {
        page.off('response', readResponse)
        page.off('pageerror', readPageError)
      }
      await page.screenshot({
        path: resolve(directory, `${entry.name}.png`),
        fullPage: true,
        animations: 'disabled',
        timeout: 15_000,
      })
      results.push(result)
      console.log(`${device} ${entry.name}: ${errors.length ? errors.join(' | ') : 'captured'}`)
    }
    await privateContext.close()
    await publicContext.close()
    await writeFile(resolve(output, 'results.json'), JSON.stringify(results, null, 2))
  }
  assert(!results.some(({ errors }) => errors.length), 'See results.json for failed routes')
} finally {
  await browser.close()
}

function measureLayout() {
  const main = document.querySelector('main') ?? document.getElementById('root')
  const shellNavigation = document.querySelector('nav[aria-label]')
  const visible = (element) => element.getBoundingClientRect().width > 0 &&
    element.getBoundingClientRect().height > 0 && getComputedStyle(element).visibility === 'visible'
  const title = Array.from(main.querySelectorAll('h1, h2, [data-slot="card-title"]'))
    .filter(visible).slice(0, 3).map((element) => element.textContent.trim()).join(' / ')
  const offenders = []
  for (const element of main.querySelectorAll('div, header, section, button, input, a, pre, h1, h2, p')) {
    if (!visible(element) || element.closest('table')) continue
    const { left, right } = element.getBoundingClientRect()
    if (right <= window.innerWidth + 2 && left >= -2) continue
    const clipped = element.parentElement?.closest('[class*="overflow-x-auto"], [class*="overflow-auto"], [role="dialog"]')
    if (clipped) continue
    offenders.push({
      element: element.tagName.toLowerCase(),
      text: (element.getAttribute('aria-label') ?? element.textContent).trim().slice(0, 64),
      left: Math.round(left),
      right: Math.round(right),
    })
  }
  return {
    title,
    width: document.documentElement.clientWidth,
    pageScrollWidth: document.documentElement.scrollWidth,
    mainWidth: main.clientWidth,
    mainScrollWidth: main.scrollWidth,
    breadcrumbClipped: Boolean(shellNavigation && shellNavigation.scrollWidth > shellNavigation.clientWidth + 2),
    controls: Array.from(main.querySelectorAll('button, a[href], input, select, textarea, [role="switch"]')).filter(visible).length,
    scrollingTables: Array.from(main.querySelectorAll('[data-slot="table-container"], table'))
      .filter((element) => visible(element) && element.parentElement.clientWidth + 2 < element.clientWidth)
      .length,
    overflow: offenders.slice(0, 10),
  }
}
