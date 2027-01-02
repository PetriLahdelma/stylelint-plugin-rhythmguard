'use strict';

const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');

const CLI = path.join(__dirname, '..', '..', 'src', 'cli', 'index.js');

function fixture(files) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rhythmguard-nextjs-'));
  for (const [file, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
    fs.writeFileSync(path.join(dir, file), text);
  }
  return dir;
}

function run(cwd, ...args) {
  const result = spawnSync(process.execPath, [CLI, ...args], { cwd, encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  return result.stdout;
}

const MONOREPO = {
  'apps/docs/next.config.mjs': 'export default {};\n',
  'apps/docs/package.json': '{}',
  'apps/web/app.css': '.card { margin: 13px; }\n',
  'apps/web/next.config.ts': 'export default {};\n',
  'apps/web/package.json': '{}',
  'package.json': JSON.stringify({ workspaces: ['apps/*', 'packages/*'] }),
  'packages/ui/package.json': JSON.stringify({ peerDependencies: { next: '>=15' } }),
};
const MONOREPO_IGNORES = ['apps/docs/.next/**', 'apps/docs/out/**', 'apps/web/.next/**', 'apps/web/out/**', 'node_modules/**'];

test('from a monorepo root, quickstart names the Next.js apps and ignores their build output', () => {
  const stdout = run(fixture(MONOREPO));
  assert.match(stdout, /Next\.js\s+yes, in apps\/docs, apps\/web\n/);
  for (const glob of MONOREPO_IGNORES) {
    assert.ok(stdout.includes(JSON.stringify(glob)), glob);
  }
  assert.ok(!stdout.includes('packages/ui/.next'), 'a library that names next is not an app');
});

test('from a monorepo root, init writes the same ignores', () => {
  const dir = fixture(MONOREPO);
  assert.match(run(dir, 'init', '--yes'), /Detected: Next\.js\n/);
  const config = JSON.parse(fs.readFileSync(path.join(dir, '.stylelintrc.json'), 'utf8'));
  assert.deepEqual(config.ignoreFiles, MONOREPO_IGNORES);
});

test('a Next.js app in the root, and a workspace without one, are reported as before', () => {
  const app = run(fixture({ 'app.css': '.card { margin: 13px; }\n', 'next.config.js': '', 'package.json': '{}' }));
  assert.match(app, /Next\.js\s+yes\n/);
  assert.match(app, /"ignoreFiles": \[\s+"\.next\/\*\*",\s+"out\/\*\*",\s+"node_modules\/\*\*"\s+\]/);

  const none = run(fixture({ 'package.json': JSON.stringify({ workspaces: ['apps/*'] }), 'apps/web/package.json': '{}', 'app.css': '.card { margin: 13px; }\n' }));
  assert.match(none, /Next\.js\s+no\n/);
  assert.doesNotMatch(none, /ignoreFiles/);
});
