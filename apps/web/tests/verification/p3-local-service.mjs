import { spawn, spawnSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const repo = fileURLToPath(new URL('../../../../', import.meta.url))
const root = process.env.P3_FIXTURE_DIR || resolve(tmpdir(), 'synapse-p3-e2e')
mkdirSync(root, { recursive: true })
export const fixtureRoot = root
const readOrGenerate = (file) => {
  const path = resolve(root, file)
  if (!existsSync(path)) writeFileSync(path, randomBytes(36).toString('base64url'), { flag: 'wx' })
  return readFileSync(path, 'utf8').trim()
}
const api = resolve(repo, 'apps/api')
const agent = resolve(repo, 'apps/agent-service')
const web = resolve(repo, 'apps/web')
const python = (dir) => resolve(dir, '.venv/Scripts/python.exe')
const dbPassword = readOrGenerate('runtime-password')
const env = { ...process.env, ENVIRONMENT: 'local', POSTGRES_SERVER: '127.0.0.1', POSTGRES_PORT: '15461', POSTGRES_DB: 'synapse_p3',
  POSTGRES_USER: 'app_runtime', POSTGRES_PASSWORD: dbPassword, SECRET_KEY: readOrGenerate('secret-key'),
  APP_RUNTIME_DB_USER: 'app_runtime', APP_RUNTIME_DB_PASSWORD: dbPassword,
  FIRST_SUPERUSER: 'p3@example.com', FIRST_SUPERUSER_PASSWORD: readOrGenerate('login-password'),
  GATEWAY_INTERNAL_SECRET: readOrGenerate('gateway-token'), GATEWAY_BASE_URL: 'http://127.0.0.1:18221',
  GATEWAY_SYNAPSE_INTERNAL_URL: 'http://127.0.0.1:18220', REDIS_URL: 'redis://127.0.0.1:16491/0',
  LOGIN_SLIDER_CAPTCHA_ENABLED: 'false', AGENTSCOPE_DATABASE_URL: 'postgresql+asyncpg://postgres@127.0.0.1:15461/agent_p3',
  AGENTSCOPE_INTERNAL_TOKEN: readOrGenerate('agent-token'), AGENTSCOPE_SERVICE_URL: 'http://127.0.0.1:18222',
  AGENTSCOPE_SYNAPSE_API_URL: 'http://127.0.0.1:18220', AGENTSCOPE_MODEL_BASE_URL: 'http://127.0.0.1:18221/v1',
  AGENTSCOPE_REDIS_HOST: '127.0.0.1', AGENTSCOPE_REDIS_PORT: '16491', AGENTSCOPE_REDIS_DB: '2',
  AGENTSCOPE_WORKSPACE_BACKEND: 'local', AGENTSCOPE_TRUSTED_LOCAL: 'true', AGENTSCOPE_ALLOWED_STDIO_COMMANDS: '',
  AGENTSCOPE_LOCAL_WORKSPACE_ROOT: resolve(root, 'workspaces'),
  AGENTSCOPE_REME_ROOT: process.env.P3_REME_ROOT || resolve(root, 'reme'), AGENTSCOPE_ENABLE_TEAMS: 'true',
  AGENTSCOPE_ENABLE_TRACING: 'true', AGENTSCOPE_ENABLE_REPLY_BUDGET: 'true',
  VITE_API_PROXY_TARGET: 'http://127.0.0.1:18220',
}
const definitions = {
  api: [api, python(api), 'app.main:app', '18220'],
  gateway: [api, python(api), 'app.modules.gateway.standalone_app:app', '18221'],
  agent: [agent, python(agent), 'main:create', '18222', '--factory'],
  upstream: [agent, python(agent), 'p3_upstream:app', '18223', '--app-dir', 'tests/fixtures'],
  web: [web, process.execPath, 'node_modules/vite/bin/vite.js', '15284', '--strictPort'],
}
const choice = process.argv[2]
if (choice === 'migrate' || choice === 'api-test') {
  const owner = { ...env, POSTGRES_USER: 'postgres', POSTGRES_PASSWORD: '' }
  function run(cwd, args, variables = env) {
    console.log(cwd, '.venv/Scripts/python.exe', ...args)
    const result = spawnSync(python(cwd), args, { cwd, env: variables, stdio: 'inherit' })
    if (result.status !== 0) process.exit(result.status ?? 1)
  }
  if (choice === 'migrate') {
    run(agent, ['migrate.py'])
    run(api, ['-m', 'app.platform.provision_db_roles'], owner)
    run(api, ['-m', 'app.modules.migrate', '--edition', 'items'], owner)
    run(api, ['-m', 'app.platform.provision_db_roles'], owner)
    run(api, ['-m', 'app.initial_data'])
  } else {
    const { readdirSync } = await import('node:fs')
    const tests = readdirSync(resolve(api, 'tests/modules')).filter(name => /^test_agentscope_.*\.py$/.test(name))
    run(api, ['-m', 'pytest', '-q', ...tests.map(name => 'tests/modules/' + name)])
  }
} else if (choice in definitions) {
  const [cwd, executable, entry, port, ...args] = definitions[choice]
  const prefix = choice === 'web' ? [] : ['-m', 'uvicorn']
  const child = spawn(executable, [...prefix, entry, '--host', '127.0.0.1', '--port', port, ...args], { cwd, env, stdio: 'inherit' })
  child.on('exit', (code) => { process.exitCode = code ?? 1 })
} else {
  throw new Error('Usage: node p3-local-service.mjs migrate|api-test|api|gateway|agent|upstream|web')
}
