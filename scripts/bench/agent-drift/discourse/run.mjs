/**
 * Runner of the half-migrated codebase study. See benchmarks/agent-drift/HALF_MIGRATED.md.
 *
 *   node scripts/bench/agent-drift/discourse/run.mjs exec --edition <name> --model sonnet [--tasks api,search]
 *   node scripts/bench/agent-drift/discourse/run.mjs score --edition <name>
 */
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

import { here as driftDir, repoRoot } from '../lib.mjs';
import { applyPatch, changePatch, countAudits, gateFindings, indexBase, prepareArm, prepareBase, promptFor, readStream, scoreChange, scrub, study, tmpFilesNamed, writeBaseline } from './lib.mjs';

const cache = path.join(os.tmpdir(), `agent-drift-discourse-${study.commit.slice(0, 12)}`);
const ARMS = Object.keys(study.arms);

function exec(editionDir, { model, tasks, tool }) {
  const { command, env = {}, version } = JSON.parse(fs.readFileSync(path.join(driftDir, 'tools.json'), 'utf8'))[tool];
  const toolVersion = spawnSync(version[0], version.slice(1), { encoding: 'utf8' }).stdout.trim();
  const base = prepareBase(cache);
  for (const task of tasks) {
    for (const arm of ARMS) {
      const id = [tool, model, arm, task].join('__');
      const target = path.join(editionDir, 'runs', id);
      if (fs.existsSync(target)) continue;
      const parent = fs.mkdtempSync(path.join(os.tmpdir(), 'checkout-'));
      const project = path.join(parent, 'discourse');
      prepareArm(base, project, arm);
      const prompt = promptFor(task);
      const argv = command.map((part) => part.replace('{model}', () => model).replace('{prompt}', () => prompt));
      // Each run gets its own scratch folder, so it cannot see what an earlier run left behind.
      // The path must be short: Claude Code silently uses a shared folder when it is too long for a socket.
      const scratch = fs.mkdtempSync('/tmp/rgs-');
      const roots = [parent, scratch].flatMap((folder) => [fs.realpathSync(folder), folder]);
      const tmpBefore = new Set(fs.readdirSync('/tmp'));
      const startedAt = new Date().toISOString();
      const result = spawnSync(argv[0], argv.slice(1), { cwd: project, encoding: 'utf8', env: { ...process.env, ...env, CLAUDE_CODE_TMPDIR: scratch }, input: '', maxBuffer: 1 << 28, timeout: 30 * 60 * 1000 });
      const stream = result.error ? {} : readStream(result.stdout);
      fs.rmSync(scratch, { force: true, recursive: true });
      for (const name of tmpFilesNamed(stream.commands || [])) {
        if (!tmpBefore.has(name)) fs.rmSync(path.join('/tmp', name), { force: true, recursive: true });
      }
      if (result.status !== 0 || !stream.result || stream.result.is_error) {
        // Stop at the first failure: a missing sign-in or a spent quota would fail every run.
        console.error(`${id}: failed (${result.error ? result.error.message : result.status})\n${stream.result ? stream.result.result : result.stderr}`);
        fs.rmSync(parent, { force: true, recursive: true });
        process.exitCode = 1;
        return;
      }
      const clean = (text) => scrub(text, { home: os.homedir(), tmp: roots, user: os.userInfo().username });
      const outsideReads = [...new Set(stream.reads)].filter((p) => path.isAbsolute(p) && !roots.some((root) => p.startsWith(root))).map(clean);
      const usage = stream.result.modelUsage;
      const record = {
        arm, commands: stream.commands.map((c) => ({ ...c, command: clean(c.command) })), id, minutes: Number((stream.result.duration_ms / 60000).toFixed(1)), model, modelId: Object.keys(usage).sort().join(', '), outsideReads,
        prompt, reply: clean(stream.result.result), startedAt, task, tokens: usage, tool, toolVersion, turns: stream.result.num_turns,
      };
      fs.mkdirSync(target, { recursive: true });
      fs.writeFileSync(path.join(target, 'change.patch'), changePatch(base, project));
      fs.writeFileSync(path.join(target, 'run.json'), `${JSON.stringify(record, null, 2)}\n`);
      fs.rmSync(parent, { force: true, recursive: true });
      console.log(`${id}: done in ${record.minutes} min, $${stream.result.total_cost_usd.toFixed(2)} at list price`);
    }
  }
}

export function scoreEdition(editionDir) {
  const base = prepareBase(cache);
  const index = indexBase(base);
  const baseline = path.join(cache, 'baseline.json');
  writeBaseline(base, baseline);
  return fs.readdirSync(path.join(editionDir, 'runs')).sort().map((name) => {
    const dir = path.join(editionDir, 'runs', name);
    const record = JSON.parse(fs.readFileSync(path.join(dir, 'run.json'), 'utf8'));
    const patch = fs.readFileSync(path.join(dir, 'change.patch'), 'utf8');
    const parent = fs.mkdtempSync(path.join(os.tmpdir(), 'score-'));
    const project = path.join(parent, 'discourse');
    applyPatch(base, project, patch);
    const values = scoreChange(base, project, patch, index);
    const gate = gateFindings(project, baseline);
    fs.rmSync(parent, { force: true, recursive: true });
    return {
      arm: record.arm,
      audits: countAudits(record.commands),
      cost: Object.values(record.tokens).reduce((n, u) => n + u.costUSD, 0),
      gate,
      id: record.id,
      literals: values.filter((v) => v.kind === 'off' || v.kind === 'step'),
      minutes: record.minutes,
      model: record.model,
      modelId: record.modelId,
      off: values.filter((v) => v.kind === 'off').length,
      step: values.filter((v) => v.kind === 'step').length,
      task: record.task,
      token: values.filter((v) => v.kind === 'token').length,
      unjudged: values.filter((v) => v.kind === 'unjudged').length,
    };
  });
}

const percent = (n) => `${(n * 100).toFixed(1)}%`;

export function summarize(runs) {
  const sum = (key) => runs.reduce((n, r) => n + r[key], 0);
  const judged = sum('off') + sum('step') + sum('token');
  const origin = (name) => runs.flatMap((r) => r.literals).filter((v) => v.origin === name).length;
  return {
    clean: runs.filter((r) => r.off === 0).length, cost: sum('cost'), drift: judged ? sum('off') / judged : 0, elsewhere: origin('elsewhere'), gate: sum('gate'), judged,
    literalShare: judged ? (sum('off') + sum('step')) / judged : 0, nowhere: origin('nowhere'), off: sum('off'), runs: runs.length, sameFile: origin('same-file'), step: sum('step'), token: sum('token'),
  };
}

export function renderResults(edition, runs) {
  const rows = (groups) => groups.map(([name, list]) => {
    const s = summarize(list);
    return `| ${name} | ${s.runs} | ${s.judged} | ${s.token} | ${s.step} | ${s.off} | **${percent(s.drift)}** | ${percent(s.literalShare)} | ${s.clean} | ${s.sameFile} / ${s.elsewhere} / ${s.nowhere} | ${s.gate} | $${s.cost.toFixed(2)} |`;
  });
  const head = ['Runs', 'Values judged', 'Token', 'Literal on a step', 'Off-scale', 'Drift', 'Literal share', 'Runs with no off-scale value', 'Off-scale: same file / elsewhere / nowhere', 'New drift the gate reports', 'List price'];
  const table = (first, groups) => [`| ${first} | ${head.join(' | ')} |`, `| --- |${' ---: |'.repeat(head.length)}`, ...rows(groups), ''];
  const by = (keys) => [...Map.groupBy(runs, (r) => keys.map((k) => r[k]).join(', '))];
  return [
    `# Half-migrated codebase, ${edition}: numbers`, '', 'Generated by `run.mjs score`. Do not edit; the method and the reading are in [`HALF_MIGRATED.md`](../HALF_MIGRATED.md).', '',
    '## By arm', '', ...table('Arm', ARMS.map((arm) => [arm, runs.filter((r) => r.arm === arm)]).filter(([, l]) => l.length)),
    '## By model and arm', '', ...table('Model, arm', by(['model', 'arm'])),
    '## By task and arm', '', ...table('Task, arm', by(['task', 'arm'])),
    '## Every run', '', '| Run | Model id | Token | On a step | Off-scale | Unjudged | Gate | Audits run | Minutes |', '| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |',
    ...runs.map((r) => `| [${r.id}](./runs/${r.id}/) | ${r.modelId} | ${r.token} | ${r.step} | ${r.off} | ${r.unjudged} | ${r.gate} | ${r.audits} | ${r.minutes} |`), '',
    '## Every off-scale value', '', '| Run | Line | Property | Value | Already in |', '| --- | ---: | --- | --- | --- |',
    ...runs.flatMap((r) => r.literals.filter((v) => v.kind === 'off').map((v) => `| ${r.id} | ${v.line} | \`${v.property}\` | \`${v.value}\` | ${v.origin} |`)), '',
  ].join('\n');
}

function main() {
  const { positionals: [command], values } = parseArgs({
    allowPositionals: true,
    options: { edition: { type: 'string' }, model: { type: 'string' }, tasks: { default: Object.keys(study.tasks).join(','), type: 'string' }, tool: { default: 'claude-code-bash', type: 'string' } },
  });
  const tasks = values.tasks.split(',');
  if (!values.edition || !['exec', 'score'].includes(command) || (command === 'exec' && !values.model) || tasks.some((t) => !study.tasks[t])) {
    console.error('Usage: run.mjs exec --edition <name> --model <model> [--tasks <a,b>]\n       run.mjs score --edition <name>');
    process.exitCode = 2;
    return;
  }
  const editionDir = path.join(repoRoot, 'benchmarks', 'agent-drift', values.edition);
  if (command === 'exec') exec(editionDir, { model: values.model, tasks, tool: values.tool });
  else {
    const runs = scoreEdition(editionDir);
    fs.writeFileSync(path.join(editionDir, 'results.json'), `${JSON.stringify(runs, null, 2)}\n`);
    fs.writeFileSync(path.join(editionDir, 'RESULTS.md'), renderResults(values.edition, runs));
    console.log(`${runs.length} runs scored`);
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
