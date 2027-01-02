'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');

const { detectTailwind } = require('../../src/core/tailwind-project');
const { workspaceDirs } = require('../../src/core/workspaces');

/** Writes `files` (objects as JSON) under a new temporary directory. */
function project(files) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'rhythmguard-workspaces-'));
  for (const [file, content] of Object.entries(files)) {
    const target = path.join(root, file);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, typeof content === 'string' ? content : JSON.stringify(content));
  }
  return root;
}

const pkg = (tailwindcss) => ({ devDependencies: tailwindcss ? { tailwindcss } : {} });

test('workspaceDirs reads npm and yarn workspaces, as a list or under packages', () => {
  const files = { 'apps/web/package.json': {}, 'apps/empty/readme.md': '', 'packages/ui/package.json': {}, 'tools/x/package.json': {} };
  assert.deepEqual(workspaceDirs(project({ ...files, 'package.json': { workspaces: ['apps/*', './packages/ui/'] } })), ['apps/web', 'packages/ui']);
  assert.deepEqual(workspaceDirs(project({ ...files, 'package.json': { workspaces: { packages: ['{apps,tools}/*'] } } })), ['apps/web', 'tools/x']);
});

test('workspaceDirs reads pnpm-workspace.yaml: quotes, comments, ** and exclusions', () => {
  const files = {
    'package.json': {},
    'one/package.json': {},
    'packages/a/package.json': {},
    'packages/a/node_modules/dep/package.json': {},
    'packages/group/b/package.json': {},
    'packages/_template/package.json': {},
  };
  const yaml = "# workspaces\npackages:\n  - 'packages/**' # all\n  - \"one\"\n\n  - '!packages/_template'\ncatalog:\n  - nope\n";
  const expected = ['one', 'packages/a', 'packages/group/b'];
  assert.deepEqual(workspaceDirs(project({ ...files, 'pnpm-workspace.yaml': yaml })), expected);
  assert.deepEqual(workspaceDirs(project({ ...files, 'pnpm-workspace.yaml': yaml.replace(/\n/g, '\r\n') })), expected, 'CRLF');
  assert.deepEqual(workspaceDirs(project({ ...files, 'pnpm-workspace.yaml': 'packages: ["one", packages/a]\n' })), ['one', 'packages/a']);
  assert.deepEqual(workspaceDirs(project({ ...files, 'pnpm-workspace.yaml': 'packages: ["{packages,x}/a"]\n' })), ['packages/a'], 'a comma inside quotes');
  for (const list of ['[ "{packages,x}/a", "one" ]', "['one', '{packages,x}/a']", '[ {packages,x}/a, one ]', '[one,{packages,x}/a]']) {
    assert.deepEqual(workspaceDirs(project({ ...files, 'pnpm-workspace.yaml': `packages: ${list}\n` })), ['one', 'packages/a'], list);
  }
});

test('workspaceDirs never leaves the root and survives patterns that name nothing', () => {
  const root = project({ 'package.json': { workspaces: ['../*', '/etc/*', '', 7, 'missing/*', 'a+(b/*'] } });
  assert.deepEqual(workspaceDirs(root), []);
  assert.deepEqual(workspaceDirs(project({ 'package.json': '{ broken' })), []);
});

test('detectTailwind finds Tailwind in the workspace packages when the root does not name it', () => {
  const root = project({
    'package.json': { workspaces: ['apps/*', 'packages/*'] },
    'apps/web/package.json': pkg('^3.4.0'),
    'apps/web/tailwind.config.ts': '',
    'apps/api/package.json': pkg(),
  });
  assert.deepEqual(detectTailwind(root), {
    config: 'apps/web/tailwind.config.ts',
    configs: ['apps/web/tailwind.config.ts'],
    major: 3,
    majors: [3],
    packages: ['apps/web'],
    tailwind: true,
  });
});

test('detectTailwind chooses no config when several could apply, and no major when packages disagree', () => {
  const two = detectTailwind(project({
    'package.json': { workspaces: ['apps/*'] },
    'apps/a/package.json': pkg('3.4.1'),
    'apps/a/tailwind.config.js': '',
    'apps/b/package.json': pkg('3.4.1'),
    'apps/b/tailwind.config.js': '',
  }));
  assert.equal(two.config, null);
  assert.equal(two.configs.length, 2);

  const mixed = detectTailwind(project({
    'package.json': {},
    'pnpm-workspace.yaml': "packages:\n  - 'apps/*'\ncatalog:\n  react: 19.0.0\n  tailwindcss: 4.3.5\ncatalogs:\n  tailwind3:\n    tailwindcss: 3.4.19\n",
    'apps/a/package.json': pkg('catalog:'),
    'apps/b/package.json': pkg('catalog:tailwind3'),
    'apps/b/tailwind.config.js': '',
  }));
  assert.deepEqual(mixed.majors, [3, 4]);
  assert.equal(mixed.major, null);
  assert.equal(mixed.config, null);

  const unknown = detectTailwind(project({
    'package.json': { workspaces: ['apps/*'] },
    'apps/a/package.json': pkg('^3.4.0'),
    'apps/b/package.json': pkg('latest'),
    'apps/b/tailwind.config.js': '',
  }));
  assert.equal(unknown.major, null);
  assert.equal(unknown.config, null, 'the config may belong to v4');
});

test('detectTailwind stops at the root when the root uses Tailwind, and ignores directories outside the workspaces', () => {
  const own = detectTailwind(project({ 'package.json': { ...pkg('^4.1.0'), workspaces: ['apps/*'] }, 'apps/a/package.json': pkg('^3.0.0') }));
  assert.equal(own.major, 4);
  assert.deepEqual(own.packages, []);
  assert.equal(detectTailwind(project({ 'package.json': {}, 'examples/a/package.json': pkg('^4.0.0') })).tailwind, false);
});
