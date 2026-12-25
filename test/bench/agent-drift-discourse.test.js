'use strict';

const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { pathToFileURL } = require('node:url');

const dir = path.join(__dirname, '..', '..', 'scripts', 'bench', 'agent-drift', 'discourse');
const load = (file) => import(pathToFileURL(path.join(dir, file)).href);

const BASE_SCSS = `:root {
  --space: 0.25rem; // 4px
  --space-half: calc(var(--space) / 2);
  --space-1: var(--space);
  --space-2: calc(var(--space) * 2);
  --gutter: 9px;
}
.old { margin: 5px; padding: 1em; }
`;

/** A base repository with one stylesheet, and a changed copy of it. */
async function fixture(change, check) {
  const lib = await load('lib.mjs');
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'drift-discourse-test-')));
  try {
    const [base, project, again] = ['base', 'project', 'again'].map((n) => path.join(root, n));
    const file = path.join(base, lib.study.tokenFile);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, BASE_SCSS);
    const git = (...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@localhost', '-c', 'commit.gpgsign=false', ...args], { cwd: base });
    git('init', '-q');
    git('add', '-A');
    git('commit', '-qm', 'base');
    fs.cpSync(base, project, { filter: (from) => path.basename(from) !== '.git', recursive: true });
    fs.writeFileSync(path.join(project, lib.study.tokenFile), change(BASE_SCSS));
    const patch = lib.changePatch(base, project);
    lib.applyPatch(base, again, patch);
    assert.equal(fs.readFileSync(path.join(again, lib.study.tokenFile), 'utf8'), change(BASE_SCSS), 'the patch rebuilds the file');
    check(lib.scoreChange(base, again, patch, lib.indexBase(base)), lib);
  } finally {
    fs.rmSync(root, { force: true, recursive: true });
  }
}

test('steps come from the token chain', async () => {
  await fixture((s) => s, (values) => assert.deepEqual(values, []));
  const { stepsOf } = await load('lib.mjs');
  assert.deepEqual(stepsOf(new Map([['--space', '0.25rem'], ['--space-half', 'calc(var(--space) / 2)'], ['--space-3', 'calc(var(--space) * 3)']])), [4, 2, 12]);
});

test('new values are tokens, steps or off-scale, and off-scale ones are traced', async () => {
  const added = '.new { padding: var(--space-2) 0.5em 5px 7px; margin: 1px auto; gap: calc(var(--space-2) * 2) calc(var(--space-2) + 1px); margin-left: var(--gutter); margin-right: -$x; row-gap: var(--space-9); }\n';
  await fixture((s) => s + added, (values) => {
    assert.deepEqual(values.map((v) => [v.kind, v.value, v.origin]), [
      ['token', '--space-2', undefined], ['step', '0.5em', undefined], ['off', '5px', 'same-file'], ['off', '7px', 'nowhere'],
      ['token', '--space-2', undefined], ['off', 'calc(var(--space-2) + 1px)', 'nowhere'],
      ['unjudged', '--gutter', undefined], ['unjudged', '-$x', undefined], ['off', '--space-9 (not defined)', 'nowhere'],
    ]);
  });
});

test('moving a rule is not a change, and a new variable is followed to its value', async () => {
  await fixture((s) => `${s.replace('.old { margin: 5px; padding: 1em; }\n', '')}.wrap { .old { margin: 5px; padding: 1em; } --pad: 6px; padding: var(--pad); }\n`, (values) => {
    assert.deepEqual(values.map((v) => [v.kind, v.value]), [['off', '6px']]);
  });
});

test('the stream gives the result and the shell commands, and only audits that ran are counted', async () => {
  const { countAudits, readStream } = await load('lib.mjs');
  const call = (id, command) => ({ id, input: { command }, name: 'Bash', type: 'tool_use' });
  const lines = [
    { message: { content: [call('1', 'npx rhythmguard audit . | head'), call('2', 'npx --no-install rhythmguard audit .'), call('3', 'cat .rhythmguardrc.json')] }, type: 'assistant' },
    { is_error: false, permission_denials: [{ tool_use_id: '2' }], result: 'Done', type: 'result' },
  ].map((e) => JSON.stringify(e)).join('\n');
  const { commands, result } = readStream(lines);
  assert.deepEqual(commands.map((c) => c.refused), [false, true, false]);
  assert.equal(countAudits(commands), 1);
  assert.equal(result.result, 'Done');
});

test('only files a run names directly under /tmp are cleaned up', async () => {
  const { tmpFilesNamed } = await load('lib.mjs');
  const command = (text) => ({ command: text, refused: false });
  assert.deepEqual(tmpFilesNamed([command('x > /tmp/a.json; cat /tmp/a.json /var/tmp/b'), command('ls /tmp /tmp/.. "/tmp/c/d"'), command('ls /private/tmp/e/f')]), ['a.json', 'c', 'e']);
});

test('published text holds no home folder or account name', async () => {
  const { scrub } = await load('lib.mjs');
  assert.equal(scrub('/tmp/x/a /home/jo/b jo', { home: '/home/jo', tmp: ['/tmp/x'], user: 'jo' }), '<tmp>/a <home>/b <user>');
});

test('no task names a value, a token or the linter, and the prompt is the same in every arm', async () => {
  const { promptFor, study } = await load('lib.mjs');
  for (const task of Object.keys(study.tasks)) assert.doesNotMatch(promptFor(task), /\d|token|scale|lint|rhythm|spacing|--/i);
});
