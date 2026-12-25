import { spawn } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const repo = fileURLToPath(new URL('../../../../', import.meta.url))
const root = process.env.P1_FIXTURE_DIR || resolve(tmpdir(), 'synapse-p1-e2e')
const read = (file) => readFileSync(resolve(root, file), 'utf8').trim()
const api = resolve(repo, 'apps/api')
const agent = resolve(repo, 'apps/agent-service')
const web = resolve(repo, 'apps/web')
const python = (dir) => resolve(dir, '.venv/Scripts/python.exe')
const env = { ...process.env, POSTGRES_SERVER: '127.0.0.1', POSTGRES_PORT: '15459', POSTGRES_DB: 'synapse_p1',
  POSTGRES_USER: 'app_runtime', POSTGRES_PASSWORD: read('runtime-password'), SECRET_KEY: read('secret-key'),
  FIRST_SUPERUSER: 'p1@example.com', FIRST_SUPERUSER_PASSWORD: read('login-password'),
  GATEWAY_INTERNAL_SECRET: read('gateway-token'), GATEWAY_BASE_URL: 'http://127.0.0.1:18111',
  GATEWAY_SYNAPSE_INTERNAL_URL: 'http://127.0.0.1:18110', REDIS_URL: 'redis://127.0.0.1:16489/0',
  LOGIN_SLIDER_CAPTCHA_ENABLED: 'false', AGENTSCOPE_DATABASE_URL: 'postgresql+asyncpg://postgres@127.0.0.1:15459/agent_p1',
  AGENTSCOPE_INTERNAL_TOKEN: read('agent-token'), AGENTSCOPE_SERVICE_URL: 'http://127.0.0.1:18112',
  AGENTSCOPE_SYNAPSE_API_URL: 'http://127.0.0.1:18110', AGENTSCOPE_MODEL_BASE_URL: 'http://127.0.0.1:18111/v1',
  AGENTSCOPE_REDIS_HOST: '127.0.0.1', AGENTSCOPE_REDIS_PORT: '16489', AGENTSCOPE_REDIS_DB: '2',
  AGENTSCOPE_WORKSPACE_BACKEND: 'local', AGENTSCOPE_TRUSTED_LOCAL: 'true',
  AGENTSCOPE_LOCAL_WORKSPACE_ROOT: resolve(root, 'workspaces'), AGENTSCOPE_BLOB_ROOT: resolve(root, 'blobs'),
  QDRANT_URL: 'http://127.0.0.1:16333', VITE_API_PROXY_TARGET: 'http://127.0.0.1:18110',
}
const definitions = {
  api: [api, python(api), 'app.main:app', '18110'],
  gateway: [api, python(api), 'app.modules.gateway.standalone_app:app', '18111'],
  agent: [agent, python(agent), 'main:create', '18112', '--factory'],
  upstream: [agent, python(agent), 'p1_rag_upstream:app', '18113', '--app-dir', 'tests/fixtures'],
  web: [web, process.execPath, 'node_modules/vite/bin/vite.js', '15183', '--strictPort'],
}
const choice = process.argv[2]
if (!(choice in definitions)) throw new Error('Usage: node p1-local-service.mjs api|gateway|agent|upstream|web')
const [cwd, executable, app, port, ...args] = definitions[choice]
const prefix = choice === 'web' ? [] : ['-m', 'uvicorn']
const child = spawn(executable, [...prefix, app, '--host', '127.0.0.1', '--port', port, ...args], { cwd, env, stdio: 'inherit' })
child.on('exit', (code) => { process.exitCode = code ?? 1 })
