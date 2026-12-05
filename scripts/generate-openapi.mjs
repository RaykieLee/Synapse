import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const scriptDir = dirname(fileURLToPath(import.meta.url));
const rootDir = resolve(scriptDir, '..');
const apiDir = join(rootDir, 'apps', 'api');
const webDir = join(rootDir, 'apps', 'web');
const platformGeneratedDir = join(webDir, 'src', 'api', 'generated');
const generatedBuildManifestPath = join(webDir, 'src', 'modules', 'build-manifest.ts');
const generatedRegistryPath = join(webDir, 'src', 'modules', 'registry.ts');

const CODEGEN_FALLBACK_ENV = {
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
};

function run(command, args, options = {}) {
  const result = spawnSync(command, args, {
    cwd: rootDir,
    encoding: 'utf8',
    shell: options.shell ?? false,
    stdio: options.capture ? ['ignore', 'pipe', 'pipe'] : 'inherit',
    ...options,
  });

  if (result.status !== 0) {
    const detail = result.stderr || result.stdout || '';
    throw new Error(`${command} ${args.join(' ')} failed\n${detail}`);
  }

  return result.stdout;
}

function getEdition() {
  const editionFlag = process.argv.indexOf('--edition');
  const edition =
    editionFlag === -1
      ? (process.env.APP_EDITION ?? 'items')
      : process.argv[editionFlag + 1];
  if (!edition || edition.startsWith('-')) {
    throw new Error('--edition requires an edition name');
  }
  if (!/^[a-z][a-z0-9_-]*$/.test(edition)) {
    throw new Error(`Invalid edition name: ${edition}`);
  }
  return edition;
}

function getManifestPath(edition) {
  const manifestFlag = process.argv.indexOf('--manifest');
  if (manifestFlag !== -1) {
    const manifestPath = process.argv[manifestFlag + 1];
    if (!manifestPath || manifestPath.startsWith('-')) {
      throw new Error('--manifest requires a file path');
    }
    return resolve(rootDir, manifestPath);
  }
  return join(rootDir, 'artifacts', edition, 'build-manifest.json');
}

function sanitizeIdentifier(name) {
  const cleaned = name.replace(/[^a-zA-Z0-9_]/g, '_');
  return /^[0-9]/.test(cleaned) ? `_${cleaned}` : cleaned;
}

function refToTypeName(ref) {
  const prefix = '#/components/schemas/';
  if (typeof ref === 'string' && ref.startsWith(prefix)) {
    return sanitizeIdentifier(ref.slice(prefix.length));
  }
  return 'unknown';
}

function collectRefs(node, refs) {
  if (!node || typeof node !== 'object') return;
  if (Array.isArray(node)) {
    for (const item of node) collectRefs(item, refs);
    return;
  }
  if (typeof node.$ref === 'string') {
    const prefix = '#/components/schemas/';
    if (node.$ref.startsWith(prefix)) {
      refs.add(node.$ref.slice(prefix.length));
    }
  }
  for (const value of Object.values(node)) {
    collectRefs(value, refs);
  }
}

function extractScopedSpec(openapi, pathPredicate) {
  const paths = Object.fromEntries(
    Object.entries(openapi.paths ?? {}).filter(([path]) => pathPredicate(path)),
  );
  const allSchemas = openapi.components?.schemas ?? {};
  const needed = new Set();
  collectRefs(paths, needed);

  // Transitively collect referenced schemas
  let changed = true;
  while (changed) {
    changed = false;
    for (const name of [...needed]) {
      const schema = allSchemas[name];
      if (!schema) continue;
      const beforeSize = needed.size;
      collectRefs(schema, needed);
      if (needed.size > beforeSize) changed = true;
    }
  }

  const schemas = Object.fromEntries(
    [...needed]
      .sort()
      .filter((name) => Boolean(allSchemas[name]))
      .map((name) => [name, allSchemas[name]]),
  );

  return {
    openapi: openapi.openapi,
    info: openapi.info,
    paths,
    components: { schemas },
  };
}

function schemaToTs(schema, indent = 0) {
  if (!schema || typeof schema !== 'object') return 'unknown';
  if (schema.$ref) return refToTypeName(schema.$ref);

  if (Array.isArray(schema.anyOf) && schema.anyOf.length > 0) {
    return schema.anyOf.map((item) => schemaToTs(item, indent)).join(' | ');
  }
  if (Array.isArray(schema.oneOf) && schema.oneOf.length > 0) {
    return schema.oneOf.map((item) => schemaToTs(item, indent)).join(' | ');
  }
  if (Array.isArray(schema.allOf) && schema.allOf.length > 0) {
    return schema.allOf.map((item) => schemaToTs(item, indent)).join(' & ');
  }
  if (Array.isArray(schema.enum) && schema.enum.length > 0) {
    return schema.enum.map((val) => JSON.stringify(val)).join(' | ');
  }
  if (schema.const !== undefined) {
    return JSON.stringify(schema.const);
  }

  switch (schema.type) {
    case 'null':
      return 'null';
    case 'boolean':
      return 'boolean';
    case 'integer':
    case 'number':
      return 'number';
    case 'string':
      return 'string';
    case 'array': {
      const itemType = schemaToTs(schema.items, indent);
      return itemType.includes(' | ') || itemType.includes(' & ')
        ? `Array<${itemType}>`
        : `${itemType}[]`;
    }
    case 'object': {
      const properties = schema.properties ?? {};
      const required = new Set(schema.required ?? []);
      const keys = Object.keys(properties);
      if (keys.length === 0) {
        if (schema.additionalProperties && typeof schema.additionalProperties === 'object') {
          return `Record<string, ${schemaToTs(schema.additionalProperties, indent)}>`;
        }
        return 'Record<string, unknown>';
      }
      const pad = '  '.repeat(indent + 1);
      const closePad = '  '.repeat(indent);
      const lines = keys.map((key) => {
        const propName = /^[a-zA-Z_$][a-zA-Z0-9_$]*$/.test(key)
          ? key
          : JSON.stringify(key);
        const opt = required.has(key) ? '' : '?';
        return `${pad}${propName}${opt}: ${schemaToTs(properties[key], indent + 1)}`;
      });
      return `{\n${lines.join('\n')}\n${closePad}}`;
    }
    default:
      if (schema.properties) {
        return schemaToTs({ ...schema, type: 'object' }, indent);
      }
      return 'unknown';
  }
}

function resolveContentSchema(content) {
  if (!content || typeof content !== 'object') return 'void';
  const jsonContent =
    content['application/json'] ??
    content['application/x-www-form-urlencoded'] ??
    content['multipart/form-data'];
  if (!jsonContent?.schema) {
    if (content['text/csv'] || content['text/html'] || content['text/plain']) {
      return 'string';
    }
    return 'unknown';
  }
  return schemaToTs(jsonContent.schema, 4);
}

function renderOpenApiTs(spec, scopeName) {
  const lines = [
    '/* eslint-disable */',
    `// Auto-generated by scripts/generate-openapi.mjs for scope "${scopeName}". Do not edit manually.`,
    '',
  ];

  const schemas = spec.components?.schemas ?? {};
  for (const [name, schema] of Object.entries(schemas)) {
    const typeName = sanitizeIdentifier(name);
    lines.push(`export type ${typeName} = ${schemaToTs(schema, 0)}`);
    lines.push('');
  }

  lines.push('export interface ApiPaths {');
  const sortedPaths = Object.entries(spec.paths ?? {}).sort(([a], [b]) =>
    a.localeCompare(b),
  );
  for (const [pathKey, methods] of sortedPaths) {
    lines.push(`  ${JSON.stringify(pathKey)}: {`);
    for (const [method, operation] of Object.entries(methods ?? {})) {
      if (!['get', 'post', 'put', 'patch', 'delete'].includes(method)) continue;
      const reqType = operation.requestBody
        ? resolveContentSchema(operation.requestBody.content)
        : 'never';
      const successResp =
        operation.responses?.['200'] ??
        operation.responses?.['201'] ??
        operation.responses?.['204'];
      const resType = successResp?.content
        ? resolveContentSchema(successResp.content)
        : 'void';
      lines.push(`    ${method}: {`);
      lines.push(`      request: ${reqType}`);
      lines.push(`      response: ${resType}`);
      lines.push('    }');
    }
    lines.push('  }');
  }
  lines.push('}');
  lines.push('');

  return lines.join('\n');
}

function generateRegistryTs(edition, moduleCodes, prefixes) {
  const entries = moduleCodes.map((code) => ({
    code,
    apiPrefix: prefixes[code] ?? `/api/v1/${code}`,
    workspaceScoped: code !== 'platform',
  }));

  return [
    '/* eslint-disable */',
    '// Auto-generated by scripts/generate-openapi.mjs. Do not edit manually.',
    '',
    'export interface RegisteredFrontendModule {',
    '  readonly code: string',
    '  readonly apiPrefix: string',
    '  readonly workspaceScoped: boolean',
    '}',
    '',
    `export const activeEdition = ${JSON.stringify(edition)} as const`,
    '',
    `export const registeredModules: readonly RegisteredFrontendModule[] = ${JSON.stringify(entries, null, 2)} as const`,
    '',
    `export const enabledModuleCodes: readonly string[] = ${JSON.stringify(moduleCodes)} as const`,
    '',
    'export function isModuleEnabled(moduleCode: string): boolean {',
    '  return enabledModuleCodes.includes(moduleCode)',
    '}',
    '',
  ].join('\n');
}

function generateBuildManifestTs(manifest) {
  return [
    '/* eslint-disable */',
    '// Auto-generated by scripts/generate-openapi.mjs. Do not edit manually.',
    '',
    'export interface ManifestModule {',
    '  readonly code: string',
    '  readonly version: string',
    '  readonly migration_namespace: string',
    '  readonly migration_heads: readonly string[]',
    '  readonly openapi_sha256: string',
    '}',
    '',
    'export interface BuildManifest {',
    '  readonly schema_version: number',
    '  readonly edition: string',
    '  readonly source_revision: string',
    '  readonly platform_contract_version: number',
    '  readonly platform_version: string',
    '  readonly modules: readonly ManifestModule[]',
    '  readonly manifest_digest: string',
    '}',
    '',
    `export const buildManifest: BuildManifest = ${JSON.stringify(manifest, null, 2)} as const`,
    '',
  ].join('\n');
}

function main() {
  const edition = getEdition();
  const hasExplicitManifest = process.argv.includes('--manifest');
  const manifestPath = getManifestPath(edition);
  const env = {
    ...process.env,
    ...CODEGEN_FALLBACK_ENV,
    APP_EDITION: edition,
  };

  if (!(hasExplicitManifest && existsSync(manifestPath))) {
    mkdirSync(dirname(manifestPath), { recursive: true });
    run(
      'uv',
      [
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
      ],
      { cwd: apiDir, env, capture: true },
    );
  }

  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
  if (manifest.edition !== edition) {
    throw new Error(
      `Manifest edition ${manifest.edition} does not match requested edition ${edition}`,
    );
  }

  const prefixesJson = run(
    'uv',
    [
      'run',
      'python',
      '-W',
      'ignore',
      '-c',
      'import json; from app.modules.registry import get_module_definitions; print(json.dumps({code: definition.api_prefix for code, definition in get_module_definitions().items()}))',
    ],
    { cwd: apiDir, env, capture: true },
  );
  const prefixes = JSON.parse(prefixesJson.trim());

  const openapiJson = run(
    'uv',
    [
      'run',
      'python',
      '-W',
      'ignore',
      '-c',
      'import json; from app.main import app; print(json.dumps(app.openapi(), ensure_ascii=False))',
    ],
    { cwd: apiDir, env, capture: true },
  );
  const openapi = JSON.parse(openapiJson.trim());

  const allModuleCodes = manifest.modules.map((module) => module.code);
  const businessModuleCodes = allModuleCodes.filter((code) => code !== 'platform');
  const businessPrefixes = businessModuleCodes
    .map((code) => prefixes[code])
    .filter(Boolean);

  // 1. Platform OpenAPI types
  rmSync(platformGeneratedDir, { force: true, recursive: true });
  mkdirSync(platformGeneratedDir, { recursive: true });
  const platformSpec = extractScopedSpec(
    openapi,
    (path) => !businessPrefixes.some((prefix) => path.startsWith(prefix)),
  );
  writeFileSync(
    join(platformGeneratedDir, 'openapi.ts'),
    renderOpenApiTs(platformSpec, 'platform'),
    'utf8',
  );
  writeFileSync(
    join(platformGeneratedDir, 'index.ts'),
    "/* eslint-disable */\nexport * from './openapi'\n",
    'utf8',
  );

  // 2. Business module OpenAPI types
  for (const moduleCode of businessModuleCodes) {
    const prefix = prefixes[moduleCode];
    if (!prefix) {
      throw new Error(`Module ${moduleCode} has no api_prefix registered`);
    }
    const moduleGeneratedDir = join(
      webDir,
      'src',
      'modules',
      moduleCode,
      'api',
      'generated',
    );
    rmSync(moduleGeneratedDir, { force: true, recursive: true });
    mkdirSync(moduleGeneratedDir, { recursive: true });
    const moduleSpec = extractScopedSpec(openapi, (path) =>
      path.startsWith(prefix),
    );
    writeFileSync(
      join(moduleGeneratedDir, 'openapi.ts'),
      renderOpenApiTs(moduleSpec, moduleCode),
      'utf8',
    );
    writeFileSync(
      join(moduleGeneratedDir, 'index.ts'),
      "/* eslint-disable */\nexport * from './openapi'\n",
      'utf8',
    );
  }

  // 3. Build manifest & module registry
  mkdirSync(dirname(generatedBuildManifestPath), { recursive: true });
  writeFileSync(
    generatedBuildManifestPath,
    generateBuildManifestTs(manifest),
    'utf8',
  );
  writeFileSync(
    generatedRegistryPath,
    generateRegistryTs(edition, allModuleCodes, prefixes),
    'utf8',
  );

  process.stdout.write(
    `Generated OpenAPI types and manifest for edition "${edition}" (modules: ${allModuleCodes.join(', ')})\n`,
  );
}

main();
