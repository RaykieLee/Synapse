import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const scriptDir = dirname(fileURLToPath(import.meta.url));
const rootDir = resolve(scriptDir, '..');
const apiDir = join(rootDir, 'apps', 'api');

function readOption(name) {
  const index = process.argv.indexOf(name);
  return index === -1 ? undefined : process.argv[index + 1];
}

const edition = readOption('--edition') ?? process.env.APP_EDITION ?? 'items';
if (!/^[a-z][a-z0-9_-]*$/.test(edition)) {
  throw new Error(`Invalid edition: ${edition}`);
}
const buildImages = process.argv.includes('--images');
const skipFrontend = process.argv.includes('--skip-frontend');
const releaseBuild = process.argv.includes('--release');
const artifactDir = join(rootDir, 'artifacts', edition);
const manifestPath = join(artifactDir, 'build-manifest.json');

function run(command, args, options = {}) {
  if (process.platform === 'win32' && command === 'pnpm') {
    const commandLine = ['call', command, ...args]
      .map((part) => (/[\s"]/u.test(part) ? `"${part.replaceAll('"', '\\"')}"` : part))
      .join(' ');
    execFileSync(process.env.ComSpec ?? 'cmd.exe', ['/d', '/s', '/c', commandLine], {
      cwd: rootDir,
      stdio: 'inherit',
      ...options,
    });
    return;
  }
  execFileSync(command, args, {
    cwd: rootDir,
    stdio: 'inherit',
    ...options,
  });
}

if (releaseBuild) {
  const status = execFileSync('git', ['status', '--porcelain'], {
    cwd: rootDir,
    encoding: 'utf8',
  }).trim();
  if (status) {
    throw new Error('--release requires a clean Git worktree');
  }
}

const manifestEnv = {
  UV_PYTHON: process.env.UV_PYTHON || '3.14',
  ENVIRONMENT: process.env.ENVIRONMENT || 'local',
  PROJECT_NAME: process.env.PROJECT_NAME || 'Synapse',
  POSTGRES_SERVER: process.env.POSTGRES_SERVER || 'localhost',
  POSTGRES_USER: process.env.POSTGRES_USER || 'postgres',
  POSTGRES_PASSWORD: process.env.POSTGRES_PASSWORD || 'postgres',
  POSTGRES_DB: process.env.POSTGRES_DB || 'app',
  SECRET_KEY:
    process.env.SECRET_KEY || 'openapi-codegen-secret-key-0123456789abcdef',
  FIRST_SUPERUSER: process.env.FIRST_SUPERUSER || 'admin@example.com',
  FIRST_SUPERUSER_PASSWORD:
    process.env.FIRST_SUPERUSER_PASSWORD || 'changethis',
  ...process.env,
  APP_EDITION: edition,
};

mkdirSync(artifactDir, { recursive: true });
run('uv', [
  'run',
  'python',
  '-W',
  'ignore',
  '-m',
  'app.modules.generate_manifest',
  '--edition',
  edition,
  '--output',
  manifestPath,
], { cwd: apiDir, env: manifestEnv });

if (!skipFrontend) {
  const openApiScript = join(rootDir, 'scripts', 'generate-openapi.mjs');
  if (existsSync(openApiScript)) {
    run('node', ['scripts/generate-openapi.mjs', '--edition', edition, '--manifest', manifestPath]);
  }
  run('pnpm', ['--dir', 'apps/web', 'run', 'build']);
}

const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
writeFileSync(
  join(artifactDir, 'artifact-metadata.json'),
  `${JSON.stringify({
    edition,
    source_revision: manifest.source_revision,
    manifest_digest: manifest.manifest_digest,
    schema_version: manifest.schema_version,
  }, null, 2)}\n`,
  'utf8',
);

if (buildImages) {
  const manifestArgument = `artifacts/${edition}/build-manifest.json`;
  run('docker', [
    'build',
    '--file',
    'apps/api/Dockerfile',
    '--build-arg',
    `BUILD_MANIFEST=${manifestArgument}`,
    '--build-arg',
    `AGENTSCOPE_RUNTIME=${process.env.AGENTSCOPE_RUNTIME ?? '0'}`,
    '--label',
    `org.opencontainers.image.revision=${manifest.source_revision}`,
    '--label',
    `io.synapse.edition=${edition}`,
    '--label',
    `io.synapse.manifest-digest=${manifest.manifest_digest}`,
    '--tag',
    `synapse/api:${edition}`,
    '.',
  ]);
  run('docker', [
    'build',
    '--file',
    'apps/web/Dockerfile',
    '--label',
    `org.opencontainers.image.revision=${manifest.source_revision}`,
    '--label',
    `io.synapse.edition=${edition}`,
    '--label',
    `io.synapse.manifest-digest=${manifest.manifest_digest}`,
    '--tag',
    `synapse/web:${edition}`,
    '.',
  ]);
}

process.stdout.write(`${manifestPath}\n`);
