import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
if (!process.argv[2]) throw new Error('Usage: node scripts/prepare-agentscope-runtime.mjs <fork-checkout>');
const checkout = resolve(process.argv[2]);
const revision = readFileSync(join(root, 'apps/api/agentscope-revision.txt'), 'utf8').trim();
if (!/^[a-f0-9]{40}$/.test(revision)) throw new Error('Expected a full AgentScope commit SHA');

const stage = mkdtempSync(join(tmpdir(), 'synapse-agentscope-'));
const source = join(stage, 'source');
const archive = join(stage, 'source.tar');
const destination = join(root, 'artifacts', 'agent-runtime', revision);
mkdirSync(source);
mkdirSync(destination, { recursive: true });

execFileSync('git', ['-C', checkout, 'archive', '--format=tar', '-o', archive, revision], { stdio: 'inherit' });
execFileSync('tar', ['-xf', archive, '-C', source], { stdio: 'inherit' });
const timestamp = execFileSync('git', ['-C', checkout, 'show', '-s', '--format=%ct', revision], { encoding: 'utf8' }).trim();
execFileSync('uv', ['build', '--wheel', source, '--out-dir', destination], {
  env: { ...process.env, SOURCE_DATE_EPOCH: timestamp },
  stdio: ['ignore', 'pipe', 'pipe'],
});
process.stdout.write(`${destination}\n`);
