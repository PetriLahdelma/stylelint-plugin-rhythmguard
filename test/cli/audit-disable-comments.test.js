'use strict';

/**
 * A stylelint-disable comment hid new drift from the audit, so the gate
 * passed with nothing in the output to show for it (ai-09). The hidden
 * findings are counted by default, and --ignore-disables gates them.
 */
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');

const cliPath = path.join(__dirname, '..', '..', 'src', 'cli', 'index.js');
const GATE = ['--since-baseline', '--fail-on-new-drift'];
const HIDDEN = '.b {\n  /* stylelint-disable-next-line rhythmguard/use-scale, rhythmguard/prefer-token */\n  padding: 5px;\n}\n';

function run(cwd, command, ...args) {
  return spawnSync(command, args, { cwd, encoding: 'utf8' });
}

function audit(cwd, ...args) {
  return run(cwd, process.execPath, cliPath, 'audit', '.', ...args);
}

function project(rc) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rhythmguard-disables-'));
  fs.writeFileSync(path.join(dir, 'a.css'), '.a {\n  margin: 13px;\n}\n');
  if (rc) {
    fs.writeFileSync(path.join(dir, '.rhythmguardrc.json'), JSON.stringify(rc));
  }
  assert.equal(audit(dir, '--write-baseline').status, 0);
  return dir;
}

test('by default a hidden finding changes no count and no gate, and every output reports it', () => {
  const dir = project();
  const before = JSON.parse(audit(dir, '--format', 'json').stdout).summary;
  assert.equal(before.disabledFindings, 0);
  assert.doesNotMatch(audit(dir).stdout, /Hidden by disables/);

  fs.writeFileSync(path.join(dir, 'b.css'), HIDDEN);
  const gated = audit(dir, ...GATE, '--format', 'json');
  assert.equal(gated.status, 0, gated.stderr);
  const { summary } = JSON.parse(gated.stdout);
  assert.equal(summary.totalFindings, before.totalFindings);
  assert.equal(summary.disabledFindings, 2, 'use-scale and prefer-token');

  assert.match(audit(dir).stdout, /Hidden by disables +2 {2}\(stylelint-disable comments; --ignore-disables/);
  assert.match(audit(dir, '--format', 'markdown').stdout, /hidden by stylelint-disable comments \(not counted; [^|]*\| 2 \|/);
  assert.match(audit(dir, '--format', 'html').stdout, /Hidden by stylelint-disable \(not counted\)<\/span><strong>2</);
  assert.match(audit(dir, '--format', 'github').stdout, /\(2 more hidden by stylelint-disable comments/);
});

test('--ignore-disables fails the gate on new drift under each kind of comment', () => {
  for (const css of [
    HIDDEN,
    '/* stylelint-disable */\n.b {\n  padding: 5px;\n}\n',
    '.b {\n  padding: 5px; /* stylelint-disable-line */\n}\n',
  ]) {
    const dir = project();
    fs.writeFileSync(path.join(dir, 'b.css'), css);
    const gated = audit(dir, '--ignore-disables', ...GATE, '--format', 'json');
    assert.equal(gated.status, 1, css);
    const report = JSON.parse(gated.stdout);
    assert.equal(report.baseline.newDriftCount, 1);
    assert.equal(report.summary.disabledFindings, 0);
  }
});

test('audit.ignoreDisables covers the baseline and the gate, and a decision still allows a value', () => {
  const dir = project({ audit: { ignoreDisables: true } });
  fs.writeFileSync(path.join(dir, 'b.css'), HIDDEN);
  assert.equal(audit(dir, ...GATE).status, 1);

  assert.equal(audit(dir, '--write-baseline').status, 0);
  assert.equal(audit(dir, ...GATE).status, 0, 'a rewritten baseline accepts what is already there');

  const decided = project({
    audit: { ignoreDisables: true },
    decisions: [{ value: '5px', decision: 'allow', reason: 'optical fix' }],
  });
  fs.writeFileSync(path.join(decided, 'b.css'), HIDDEN);
  const result = audit(decided, ...GATE);
  assert.equal(result.status, 0, result.stdout + result.stderr);
});

test('--staged honours --ignore-disables', () => {
  const dir = project();
  run(dir, 'git', 'init', '-q');
  fs.writeFileSync(path.join(dir, 'b.css'), HIDDEN);
  run(dir, 'git', 'add', 'b.css');
  const summary = (...args) => JSON.parse(audit(dir, '--staged', '--format', 'json', ...args).stdout).summary;
  assert.equal(summary().disabledFindings, 2);
  assert.equal(summary('--ignore-disables').cssWarnings, 2);
});

test('the commands a report suggests keep --ignore-disables when the run was given it', () => {
  const dir = project();
  assert.match(audit(dir, '--ignore-disables').stdout, /npx rhythmguard audit \. --ignore-disables --plan/);
  assert.match(audit(dir, '--ignore-disables', '--format', 'markdown').stdout, /npx rhythmguard audit \. --ignore-disables --plan/);
  assert.doesNotMatch(audit(dir).stdout, /--ignore-disables/);
});

const BASELINE = '.rhythmguard-baseline.json';
const HIDDEN_13 = '.a {\n  /* stylelint-disable-next-line */\n  margin: 13px;\n}\n';

function hiddenProject(...writeArgs) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rhythmguard-disables-'));
  fs.writeFileSync(path.join(dir, 'a.css'), HIDDEN_13);
  assert.equal(audit(dir, '--write-baseline', ...writeArgs).status, 0);
  return dir;
}

function readBaseline(dir) {
  return JSON.parse(fs.readFileSync(path.join(dir, BASELINE), 'utf8'));
}

function editBaseline(dir, edit) {
  const baseline = readBaseline(dir);
  edit(baseline);
  fs.writeFileSync(path.join(dir, BASELINE), JSON.stringify(baseline));
}

test('a gate without the setting fails on a baseline written with it, where a hidden entry masks a new value', () => {
  const dir = hiddenProject('--ignore-disables');
  assert.equal(readBaseline(dir).ignoreDisables, true);
  fs.appendFileSync(path.join(dir, 'a.css'), '.new {\n  margin: 13px;\n}\n');

  for (const gate of ['--fail-on-new-drift', '--fail-on-new-token-debt']) {
    const result = audit(dir, '--since-baseline', gate, '--format', 'json');
    assert.equal(result.status, 1, gate);
    assert.match(result.stderr, /written with ignoreDisables on and this run has it off/);
    assert.equal(JSON.parse(result.stdout).baseline.ignoreDisables, true);
  }
  assert.equal(audit(dir, '--since-baseline').status, 0, 'no gate, no failure');

  const same = audit(dir, ...GATE, '--ignore-disables');
  assert.equal(same.status, 1);
  assert.match(same.stderr, /new drift found: 1 /);
  assert.doesNotMatch(same.stderr, /written with/);
});

test('a gate with the setting says why a baseline written without it fails, only when something is new', () => {
  const dir = hiddenProject();
  assert.equal(readBaseline(dir).ignoreDisables, false);
  const result = audit(dir, ...GATE, '--ignore-disables');
  assert.equal(result.status, 1);
  assert.match(result.stderr, /new drift found: 1 .*written with ignoreDisables off.*--write-baseline/);

  assert.equal(audit(project(), ...GATE, '--ignore-disables').status, 0);
});

test('a baseline that does not record the setting compares as before', () => {
  const dir = hiddenProject('--ignore-disables');
  editBaseline(dir, (baseline) => { delete baseline.ignoreDisables; });
  const result = audit(dir, ...GATE, '--format', 'json');
  assert.equal(result.status, 0, result.stderr);
  assert.equal(JSON.parse(result.stdout).baseline.ignoreDisables, null);
});

test('a scoped --write-baseline refuses to mix settings and never claims one it does not know', () => {
  const dir = hiddenProject('--ignore-disables');
  run(dir, 'git', 'init', '-q');
  run(dir, 'git', 'add', 'a.css');
  const before = fs.readFileSync(path.join(dir, BASELINE), 'utf8');
  const refused = audit(dir, '--staged', '--write-baseline');
  assert.equal(refused.status, 1);
  assert.match(refused.stderr, /Cannot update .*ignoreDisables on and this run has it off/);
  assert.equal(fs.readFileSync(path.join(dir, BASELINE), 'utf8'), before);

  assert.equal(audit(dir, '--staged', '--write-baseline', '--ignore-disables').status, 0);
  assert.equal(readBaseline(dir).ignoreDisables, true);

  editBaseline(dir, (baseline) => { delete baseline.ignoreDisables; });
  assert.equal(audit(dir, '--staged', '--write-baseline').status, 0);
  assert.equal('ignoreDisables' in readBaseline(dir), false);
});
