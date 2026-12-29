import { spawn, spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { createConnection } from 'node:net'
import { tmpdir } from 'node:os'
import { resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'

import { env, ports } from './bot-local-service.mjs'

const repo = fileURLToPath(new URL('../../../../', import.meta.url))
const root = process.env.BOT_FIXTURE_DIR || resolve(tmpdir(), 'synapse-bot-e2e')
const api = resolve(repo, 'apps/api')
const pgBin =
  process.env.BOT_PG_BIN ||
  resolve(tmpdir(), 'turban712', 'bin')
const redisBin =
  process.env.BOT_REDIS_BIN ||
  resolve(
    tmpdir(),
    'synapse-p0-e2e',
    'redis',
    'Redis-8.0.2-Windows-x64-msys2',
    'redis-server.exe',
  )
const pgData = resolve(root, 'pg-data')
const serviceScript = resolve(repo, 'apps/web/tests/verification/bot-local-service.mjs')
const e2eScript = resolve(repo, 'apps/web/tests/verification/bot-agentscope-e2e.mjs')
mkdirSync(root, { recursive: true })

function portOpen(port) {
  return new Promise((resolvePort) => {
    const socket = createConnection({ host: '127.0.0.1', port: Number(port) })
    const finish = (open) => {
      socket.removeAllListeners()
      socket.destroy()
      resolvePort(open)
    }
    socket.setTimeout(600)
    socket.once('connect', () => finish(true))
    socket.once('timeout', () => finish(false))
    socket.once('error', () => finish(false))
  })
}

async function waitFor(label, check, timeoutMs = 120_000) {
  const deadline = Date.now() + timeoutMs
  let lastError
  while (Date.now() < deadline) {
    try {
      const result = await check()
      if (result) return result
    } catch (error) {
      lastError = error
    }
    await delay(500)
  }
  throw new Error(
    `${label} did not become ready: ${lastError?.message ?? 'timeout'}`,
  )
}

async function httpOk(url) {
  const response = await fetch(url)
  if (!response.ok) throw new Error(`${url} returned ${response.status}`)
  await response.arrayBuffer()
  return true
}

function run(command, args, options = {}) {
  const result = spawnSync(command, args, {
    env,
    stdio: 'inherit',
    windowsHide: true,
    ...options,
  })
  if (result.status !== 0) {
    throw new Error(
      `${command} ${args.join(' ')} exited with ${result.status ?? result.signal}`,
    )
  }
}

function taskkill(pid) {
  if (!pid) return
  spawnSync('taskkill', ['/pid', String(pid), '/t', '/f'], {
    stdio: 'ignore',
    windowsHide: true,
  })
}

function redactLog(text) {
  let output = text
  const secrets = [
    env.POSTGRES_PASSWORD,
    env.APP_RUNTIME_DB_PASSWORD,
    env.SECRET_KEY,
    env.FIRST_SUPERUSER_PASSWORD,
    env.GATEWAY_INTERNAL_SECRET,
    env.AGENTSCOPE_INTERNAL_TOKEN,
  ].filter((value) => typeof value === 'string' && value.length > 0)
  for (const secret of secrets) {
    output = output.split(secret).join('[REDACTED]')
  }
  output = output.replace(
    /(Authorization:\s*Bearer\s+|Bearer\s+)[A-Za-z0-9._~+/=-]+/gi,
    '$1[REDACTED]',
  )
  output = output.replace(
    /("?(?:access_token|refresh_token|api_key|raw_key|password|secret)"?\s*[:=]\s*"?)[^"\s,&}]+/gi,
    '$1[REDACTED]',
  )
  return output
}

function runE2E() {
  return new Promise((resolveDone) => {
    const child = spawn(process.execPath, [e2eScript], {
      env: {
        ...env,
        BOT_FIXTURE_DIR: root,
        BOT_WEB_URL: `http://127.0.0.1:${ports.web}`,
        BOT_UPSTREAM_URL: `http://127.0.0.1:${ports.upstream}`,
      },
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    })
    let output = ''
    const collect = (chunk) => {
      output += chunk.toString('utf8')
    }
    child.stdout.on('data', collect)
    child.stderr.on('data', collect)
    child.on('error', (error) => {
      output += `\n[e2e spawn error] ${error.message}\n`
      resolveDone(1)
    })
    child.on('close', (code) => {
      const redacted = redactLog(output)
      const logPath = resolve(root, 'e2e-test-log.txt')
      writeFileSync(logPath, redacted, 'utf8')
      process.stdout.write(redacted)
      console.log(`E2E log saved to ${logPath}`)
      resolveDone(code ?? 1)
    })
  })
}

function createDatabases() {
  const script = [
    'import psycopg',
    `conn = psycopg.connect('postgresql://postgres@127.0.0.1:${ports.postgres}/postgres', autocommit=True)`,
    'with conn:',
    '    for name in ("agent_bot", "synapse_bot"):',
    '        exists = conn.execute("SELECT 1 FROM pg_database WHERE datname = %s", (name,)).fetchone()',
    '        if not exists:',
    '            conn.execute(f\'CREATE DATABASE "{name}"\')',
  ].join('\n')
  run(resolve(api, '.venv/Scripts/python.exe'), ['-c', script])
}

const children = []
let startedPostgres = false
let startedRedis = false
let exitCode = 1

try {
  if (!(await portOpen(ports.postgres))) {
    if (!existsSync(resolve(pgBin, 'initdb.exe'))) {
      throw new Error(`PostgreSQL binaries not found at ${pgBin}`)
    }
    if (!existsSync(resolve(pgData, 'PG_VERSION'))) {
      run(resolve(pgBin, 'initdb.exe'), [
        '-D',
        pgData,
        '-U',
        'postgres',
        '-A',
        'trust',
        '--locale=C',
        '-E',
        'UTF8',
      ])
    }
    run(resolve(pgBin, 'pg_ctl.exe'), [
      '-D',
      pgData,
      '-o',
      `-h 127.0.0.1 -p ${ports.postgres}`,
      '-l',
      resolve(root, 'postgres.log'),
      '-w',
      'start',
    ])
    startedPostgres = true
  }

  if (!(await portOpen(ports.redis))) {
    if (!existsSync(redisBin)) {
      throw new Error(`Redis binary not found at ${redisBin}`)
    }
    const redis = spawn(
      redisBin,
      [
        '--bind',
        '127.0.0.1',
        '--port',
        ports.redis,
        '--save',
        '',
        '--appendonly',
        'no',
      ],
      { env, stdio: 'inherit', windowsHide: true },
    )
    children.push(redis)
    startedRedis = true
    await waitFor('redis', () => portOpen(ports.redis), 20_000)
  }

  createDatabases()
  run(process.execPath, [serviceScript, 'migrate'])

  for (const name of ['upstream', 'gateway', 'agent', 'api', 'web']) {
    const child = spawn(process.execPath, [serviceScript, name], {
      env,
      stdio: 'inherit',
      windowsHide: true,
    })
    children.push(child)
  }

  await waitFor('upstream', () =>
    httpOk(`http://127.0.0.1:${ports.upstream}/v1/models`),
  )
  await waitFor('gateway', () =>
    httpOk(`http://127.0.0.1:${ports.gateway}/health`),
  )
  await waitFor('agent', () => portOpen(ports.agent))
  await waitFor('api', () =>
    httpOk(`http://127.0.0.1:${ports.api}/api/v1/utils/health-check`),
  )
  await waitFor('web', () => httpOk(`http://127.0.0.1:${ports.web}/`))

  exitCode = await runE2E()
} finally {
  for (const child of children.reverse()) {
    if (child.pid) taskkill(child.pid)
  }
  if (startedRedis) {
    // Redis is a child process; taskkill above already terminates it.
  }
  if (startedPostgres) {
    spawnSync(
      resolve(pgBin, 'pg_ctl.exe'),
      ['-D', pgData, '-m', 'fast', '-w', 'stop'],
      { env, stdio: 'inherit', windowsHide: true },
    )
  }
}

process.exit(exitCode)
