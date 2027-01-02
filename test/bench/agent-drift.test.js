'use strict';

const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { pathToFileURL } = require('node:url');

const dir = path.join(__dirname, '..', '..', 'scripts', 'bench', 'agent-drift');
const load = (file) => import(pathToFileURL(path.join(dir, file)).href);

const system = new Map([
  ['--space-1', '5px'], ['--space-2', '10px'], ['--space-3', '15px'],
  ['--radius-1', '3px'], ['--radius-full', '999px'], ['--text-1', '11px'],
  ['--color-text', '#ffffff'], ['--shadow-1', '0 1px 2px rgb(0 0 0 / 8%)'],
]);

async function kinds(property, value, local) {
  const { classifyDeclaration } = await load('lib.mjs');
  return classifyDeclaration(property, value, system, local).map((r) => r.kind);
}

test('spacing values are tokens, right literals or off the system', async () => {
  assert.deepEqual(await kinds('padding', 'var(--space-1) 10px 0.75rem 0'), ['token', 'literal', 'off']);
  assert.deepEqual(await kinds('margin', '-1px auto'), []);
  assert.deepEqual(await kinds('margin-left', '-10px'), ['literal']);
  assert.deepEqual(await kinds('gap', '5%'), []);
  assert.deepEqual(await kinds('padding', '0.5em'), ['relative']);
  assert.deepEqual(await kinds('width', '13px'), []);
});

test('calc() is judged by its result, and by its literals when it has no px result', async () => {
  assert.deepEqual(await kinds('margin', 'calc(var(--space-2) * -1)'), ['token']);
  assert.deepEqual(await kinds('padding', 'calc(var(--space-1) + var(--space-2))'), ['token']);
  assert.deepEqual(await kinds('padding', 'calc(var(--space-1) / 2)'), ['off']);
  assert.deepEqual(await kinds('padding', 'calc(var(--space-2) + env(safe-area-inset-bottom))'), ['token']);
  assert.deepEqual(await kinds('padding', 'clamp(12px, 4vw, var(--space-3))'), ['off', 'token']);
});

test('custom properties are followed to what they hold', async () => {
  const local = new Map([['--row', '12px'], ['--pad', 'var(--space-2)'], ['--loop', 'var(--loop)']]);
  assert.deepEqual(await kinds('gap', 'var(--row) var(--pad)', local), ['off', 'token']);
  assert.deepEqual(await kinds('gap', 'var(--space-9)', local), ['off']);
  assert.deepEqual(await kinds('gap', 'var(--loop)', local), ['off']);
  assert.deepEqual(await kinds('gap', 'var(--space-9, 12px)', local), ['off']);
});

test('radius, font size and colour use their own tokens', async () => {
  assert.deepEqual(await kinds('border-radius', '50%'), []);
  assert.deepEqual(await kinds('border-top-left-radius', '999px'), ['literal']);
  assert.deepEqual(await kinds('border-radius', 'var(--space-1)'), ['off']);
  assert.deepEqual(await kinds('font', '600 12px/14px system-ui'), ['off']);
  assert.deepEqual(await kinds('border', '1px solid var(--color-text)'), ['token']);
  assert.deepEqual(await kinds('color', 'white'), ['literal']);
  assert.deepEqual(await kinds('background', 'rgb(0 0 0 / 40%)'), ['off']);
  assert.deepEqual(await kinds('background', 'color-mix(in srgb, var(--color-text) 10%, transparent)'), ['token']);
  assert.deepEqual(await kinds('box-shadow', 'var(--shadow-1)'), []);
});

test('no brief hands the agent a value', async () => {
  const { loadBriefs, promptFor } = await load('lib.mjs');
  const { briefs, guidance } = loadBriefs();
  for (const brief of Object.keys(briefs)) {
    for (const g of Object.keys(guidance)) {
      const prompt = promptFor({ brief, guidance: g });
      assert.doesNotMatch(prompt, /\d|\{guidance\}/);
      assert.equal(prompt.includes('DESIGN.md'), g === 'design-md');
    }
  }
});

test('the two systems share token names and no spacing step', async () => {
  const { readTokens } = await load('lib.mjs');
  const [a, b] = ['conventional', 'unusual'].map((s) => readTokens(fs.readFileSync(path.join(dir, 'systems', s, 'tokens.css'), 'utf8')));
  assert.deepEqual([...a.keys()], [...b.keys()]);
  const steps = (tokens) => [...tokens].filter(([n]) => n.startsWith('--space-')).map(([, v]) => v);
  assert.deepEqual(steps(a).filter((v) => steps(b).includes(v)), []);
});

test('a finished project is scored on what was added to it', async () => {
  const { prepareProject, rhythmguardFindings, scoreProject, totals } = await load('lib.mjs');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'agent-drift-test-'));
  try {
    const [original, done] = ['original', 'done'].map((n) => path.join(root, n));
    for (const p of [original, done]) prepareProject(p, { guidance: 'files-only', system: 'unusual' });
    assert.equal(scoreProject(done, original).declarations, 0);
    fs.writeFileSync(path.join(done, 'src', 'new.css'), '.a { padding: 12px var(--space-2); color: #123456; }\n');
    fs.writeFileSync(path.join(done, 'src', 'new.html'), '<p style="margin-top: 8px">x</p>\n');
    const { counts } = scoreProject(done, original);
    assert.deepEqual(counts.spacing, { literal: 0, off: 2, relative: 0, token: 1 });
    assert.equal(totals(counts).off, 3);
    assert.equal(rhythmguardFindings(done).filter((f) => f.file.endsWith('new.css')).length, 1);
  } finally {
    fs.rmSync(root, { force: true, recursive: true });
  }
});

test('a reply keeps the exact model id and drops the temporary path', async () => {
  const { readReply } = await load('run.mjs');
  const project = os.tmpdir();
  const json = JSON.stringify({ is_error: false, modelUsage: { 'model-x': { inputTokens: 1 } }, result: `Wrote ${project}/a.css` });
  assert.deepEqual(readReply(json, project), { failed: false, modelId: 'model-x', text: 'Wrote <project>/a.css', tokens: { 'model-x': { inputTokens: 1 } } });
  assert.equal(readReply(JSON.stringify({ is_error: true, modelUsage: {}, result: 'Not signed in' }), project).failed, true);
  assert.equal(readReply('plain text', project).text, 'plain text');
});

test('exec runs a tool once per cell, keeps its files and resumes', async () => {
  const { cells } = await load('run.mjs');
  assert.equal(cells({ model: 'm', repeats: 1, tool: 't' }).length, 8);
  const edition = `test-${process.pid}`;
  const editionDir = path.join(__dirname, '..', '..', 'benchmarks', 'agent-drift', edition);
  const toolsFile = path.join(os.tmpdir(), `agent-drift-tools-${process.pid}.json`);
  const script = 'require("fs").writeFileSync("src/x.css", `.x { gap: ${process.env.DRIFT_TEST_GAP}; }`); console.log(process.argv[1])';
  fs.writeFileSync(toolsFile, JSON.stringify({ fake: { command: [process.execPath, '-e', script, '{model}'], env: { DRIFT_TEST_GAP: '13px' } } }));
  const run = (...args) => spawnSync(process.execPath, [path.join(dir, 'run.mjs'), ...args, '--edition', edition], { encoding: 'utf8' });
  try {
    const first = run('exec', '--tool', 'fake', '--model', 'm', '--tools-file', toolsFile);
    assert.equal(first.status, 0, first.stderr);
    assert.equal(first.stdout.match(/: done/g).length, 8);
    assert.equal(run('exec', '--tool', 'fake', '--model', 'm', '--tools-file', toolsFile).stdout, '');
    assert.equal(run('score').status, 0);
    const results = JSON.parse(fs.readFileSync(path.join(editionDir, 'results.json'), 'utf8'));
    assert.deepEqual(results.map((r) => r.total.off), Array(8).fill(1));
  } finally {
    fs.rmSync(editionDir, { force: true, recursive: true });
    fs.rmSync(toolsFile, { force: true });
  }
});
