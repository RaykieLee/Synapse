import { spawn, spawnSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const repo = fileURLToPath(new URL('../../../../', import.meta.url))
const root = process.env.BOT_FIXTURE_DIR || resolve(tmpdir(), 'synapse-bot-e2e')
mkdirSync(root, { recursive: true })
const fixtureSecret = (name) => {
  const path = resolve(root, name)
  if (!existsSync(path)) {
    writeFileSync(path, randomBytes(36).toString('base64url'), { flag: 'wx' })
  }
  return readFileSync(path, 'utf8').trim()
}
const api = resolve(repo, 'apps/api')
const agent = resolve(repo, 'apps/agent-service')
const web = resolve(repo, 'apps/web')
const python = (cwd) => resolve(cwd, '.venv/Scripts/python.exe')
const dbPassword = fixtureSecret('runtime-password')

export const ports = {
  postgres: '15470',
  redis: '16497',
  api: '19240',
  gateway: '19241',
  agent: '19242',
  upstream: '19243',
  web: '15296',
}

export const env = {
  ...process.env,
  ENVIRONMENT: 'local',
  APP_EDITION: 'items',
  POSTGRES_SERVER: '127.0.0.1',
  POSTGRES_PORT: ports.postgres,
  POSTGRES_DB: 'synapse_bot',
  POSTGRES_USER: 'app_runtime',
  POSTGRES_PASSWORD: dbPassword,
  APP_RUNTIME_DB_USER: 'app_runtime',
  APP_RUNTIME_DB_PASSWORD: dbPassword,
  SECRET_KEY: fixtureSecret('secret-key'),
  FIRST_SUPERUSER: 'bot@example.com',
  FIRST_SUPERUSER_PASSWORD: fixtureSecret('login-password'),
  GATEWAY_INTERNAL_SECRET: fixtureSecret('gateway-token'),
  GATEWAY_BASE_URL: `http://127.0.0.1:${ports.gateway}`,
  GATEWAY_SYNAPSE_INTERNAL_URL: `http://127.0.0.1:${ports.api}`,
  REDIS_URL: `redis://127.0.0.1:${ports.redis}/0`,
  LOGIN_SLIDER_CAPTCHA_ENABLED: 'false',
  AGENTSCOPE_DATABASE_URL: `postgresql+asyncpg://postgres@127.0.0.1:${ports.postgres}/agent_bot`,
  AGENTSCOPE_INTERNAL_TOKEN: fixtureSecret('agent-token'),
  AGENTSCOPE_SERVICE_URL: `http://127.0.0.1:${ports.agent}`,
  AGENTSCOPE_SYNAPSE_API_URL: `http://127.0.0.1:${ports.api}`,
  AGENTSCOPE_MODEL_BASE_URL: `http://127.0.0.1:${ports.gateway}/v1`,
  AGENTSCOPE_REDIS_HOST: '127.0.0.1',
  AGENTSCOPE_REDIS_PORT: ports.redis,
  AGENTSCOPE_REDIS_DB: '2',
  AGENTSCOPE_WORKSPACE_BACKEND: 'local',
  AGENTSCOPE_TRUSTED_LOCAL: 'true',
  AGENTSCOPE_ALLOWED_STDIO_COMMANDS: '',
  AGENTSCOPE_LOCAL_WORKSPACE_ROOT: resolve(root, 'workspaces'),
  AGENTSCOPE_ROLE: 'chat',
  AGENTSCOPE_ENABLE_CHANNELS: 'false',
  VITE_API_PROXY_TARGET: `http://127.0.0.1:${ports.api}`,
}

const programs = {
  api: [api, python(api), 'app.main:app', ports.api],
  gateway: [
    api,
    python(api),
    'app.modules.gateway.standalone_app:app',
    ports.gateway,
  ],
  agent: [agent, python(agent), 'main:create', ports.agent, '--factory'],
  upstream: [
    agent,
    python(agent),
    'bot_upstream:app',
    ports.upstream,
    '--app-dir',
    'tests/fixtures',
  ],
  web: [
    web,
    process.execPath,
    'node_modules/vite/bin/vite.js',
    ports.web,
    '--strictPort',
  ],
}

const runPython = (cwd, args, variables = env) => {
  console.log(cwd, '.venv/Scripts/python.exe', ...args)
  const result = spawnSync(python(cwd), args, {
    cwd,
    env: variables,
    stdio: 'inherit',
  })
  if (result.status !== 0) process.exit(result.status ?? 1)
}

const isEntry =
  process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)
const choice = process.argv[2]
if (!isEntry) {
  // Imported as a module (for example by bot-e2e-run.mjs): only export config.
} else if (choice === 'migrate') {
  const owner = { ...env, POSTGRES_USER: 'postgres', POSTGRES_PASSWORD: '' }
  runPython(agent, ['migrate.py'])
  runPython(api, ['-m', 'app.platform.provision_db_roles'], owner)
  runPython(api, ['-m', 'app.modules.migrate', '--edition', 'items'], owner)
  runPython(api, ['-m', 'app.platform.provision_db_roles'], owner)
  runPython(api, ['-m', 'app.initial_data'], owner)
} else if (choice === 'api-test') {
  const tests =
    process.argv.length > 3
      ? process.argv.slice(3)
      : ['tests/modules/test_agentscope_bot.py']
  runPython(api, ['-m', 'pytest', '-q', ...tests])
} else if (Object.hasOwn(programs, choice)) {
  const [cwd, executable, entry, port, ...args] = programs[choice]
  const prefix = choice === 'web' ? [] : ['-m', 'uvicorn']
  const child = spawn(
    executable,
    [...prefix, entry, '--host', '127.0.0.1', '--port', port, ...args],
    { cwd, env, stdio: 'inherit', windowsHide: true },
  )
  writeFileSync(resolve(root, `${choice}-pid`), String(child.pid))
  child.on('exit', (code) => {
    process.exitCode = code ?? 1
  })
} else {
  throw new Error(
    'Usage: node bot-local-service.mjs migrate|api-test|api|gateway|agent|upstream|web',
  )
}
