import { spawn, spawnSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const repo = fileURLToPath(new URL('../../../../', import.meta.url))
const root = process.env.P5_FIXTURE_DIR || resolve(tmpdir(), 'synapse-p5-e2e')
mkdirSync(root, { recursive: true })
const fixtureSecret = (name) => {
  const path = resolve(root, name)
  if (!existsSync(path)) writeFileSync(path, randomBytes(36).toString('base64url'), { flag: 'wx' })
  return readFileSync(path, 'utf8').trim()
}
const api = resolve(repo, 'apps/api')
const agent = resolve(repo, 'apps/agent-service')
const web = resolve(repo, 'apps/web')
const python = (cwd) => resolve(cwd, '.venv/Scripts/python.exe')
const dbPassword = fixtureSecret('runtime-password')
const env = {
  ...process.env, ENVIRONMENT: 'local', APP_EDITION: 'items', POSTGRES_SERVER: '127.0.0.1', POSTGRES_PORT: '15463',
  POSTGRES_DB: 'synapse_p5', POSTGRES_USER: 'app_runtime', POSTGRES_PASSWORD: dbPassword,
  APP_RUNTIME_DB_USER: 'app_runtime', APP_RUNTIME_DB_PASSWORD: dbPassword, SECRET_KEY: fixtureSecret('secret-key'),
  FIRST_SUPERUSER: 'p5@example.com', FIRST_SUPERUSER_PASSWORD: fixtureSecret('login-password'),
  GATEWAY_INTERNAL_SECRET: fixtureSecret('gateway-token'), GATEWAY_BASE_URL: 'http://127.0.0.1:18241',
  GATEWAY_SYNAPSE_INTERNAL_URL: 'http://127.0.0.1:18240', REDIS_URL: 'redis://127.0.0.1:16493/0',
  LOGIN_SLIDER_CAPTCHA_ENABLED: 'false', AGENTSCOPE_DATABASE_URL: 'postgresql+asyncpg://postgres@127.0.0.1:15463/agent_p5',
  AGENTSCOPE_INTERNAL_TOKEN: fixtureSecret('agent-token'), AGENTSCOPE_SERVICE_URL: 'http://127.0.0.1:18242',
  AGENTSCOPE_SYNAPSE_API_URL: 'http://127.0.0.1:18240', AGENTSCOPE_MODEL_BASE_URL: 'http://127.0.0.1:18241/v1',
  AGENTSCOPE_REDIS_HOST: '127.0.0.1', AGENTSCOPE_REDIS_PORT: '16493', AGENTSCOPE_REDIS_DB: '2',
  AGENTSCOPE_WORKSPACE_BACKEND: 'local', AGENTSCOPE_TRUSTED_LOCAL: 'true', AGENTSCOPE_ALLOWED_STDIO_COMMANDS: '',
  AGENTSCOPE_LOCAL_WORKSPACE_ROOT: resolve(root, 'workspaces'), AGENTSCOPE_ROLE: 'chat', AGENTSCOPE_ENABLE_CHANNELS: 'false',
  AGENTSCOPE_CHANNEL_WORKER_URL: 'http://127.0.0.1:18244', AGENTSCOPE_CHANNEL_INTERNAL_TOKEN: fixtureSecret('channel-token'),
  VITE_API_PROXY_TARGET: 'http://127.0.0.1:18240',
}
const programs = {
  api: [api, python(api), 'app.main:app', '18240'],
  gateway: [api, python(api), 'app.modules.gateway.standalone_app:app', '18241'],
  agent: [agent, python(agent), 'main:create', '18242', '--factory'],
  upstream: [agent, python(agent), 'p5_upstream:app', '18243', '--app-dir', 'tests/fixtures'],
  worker: [agent, python(agent), 'channel_worker:create', '18244', '--factory'],
  platforms: [agent, python(agent), 'p5_platforms:app', '18245', '--app-dir', 'tests/fixtures'],
  web: [web, process.execPath, 'node_modules/vite/bin/vite.js', '15286', '--strictPort'],
}
const choice = process.argv[2]
const runPython = (cwd, args, variables = env) => {
  console.log(cwd, '.venv/Scripts/python.exe', ...args)
  const result = spawnSync(python(cwd), args, { cwd, env: variables, stdio: 'inherit' })
  if (result.status !== 0) process.exit(result.status ?? 1)
}
if (choice === 'migrate') {
  const owner = { ...env, POSTGRES_USER: 'postgres', POSTGRES_PASSWORD: '' }
  runPython(agent, ['migrate.py'])
  runPython(api, ['-m', 'app.platform.provision_db_roles'], owner)
  runPython(api, ['-m', 'app.modules.migrate', '--edition', 'items'], owner)
  runPython(api, ['-m', 'app.platform.provision_db_roles'], owner)
  runPython(api, ['-m', 'app.initial_data'])
} else if (choice === 'api-test') {
  const paths = readdirSync(resolve(api, 'tests/modules')).filter((file) => file.startsWith('test_agentscope_') && file.endsWith('.py'))
  runPython(api, ['-m', 'pytest', '-q', ...paths.map((file) => 'tests/modules/' + file)])
} else if (Object.hasOwn(programs, choice)) {
  const [cwd, executable, entry, port, ...args] = programs[choice]
  const processEnv = choice === 'worker' ? { ...env, AGENTSCOPE_ROLE: 'channel-worker', AGENTSCOPE_ENABLE_CHANNELS: 'true',
    AGENTSCOPE_CHANNEL_ALLOW_LOCAL_TEST_ORIGIN: 'true', AGENTSCOPE_CHANNEL_TEST_ORIGIN: 'http://127.0.0.1:18245' } : env
  const prefix = choice === 'web' ? [] : ['-m', 'uvicorn']
  const child = spawn(executable, [...prefix, entry, '--host', '127.0.0.1', '--port', port, ...args], { cwd, env: processEnv, stdio: 'inherit', windowsHide: true })
  writeFileSync(resolve(root, choice + '-pid'), String(child.pid))
  child.on('exit', (code) => { process.exitCode = code ?? 1 })
} else {
  throw new Error('Usage: node p5-local-service.mjs migrate|api-test|api|gateway|agent|upstream|worker|platforms|web')
}
