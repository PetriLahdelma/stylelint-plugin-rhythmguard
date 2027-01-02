/**
 * Agent drift study runner. See benchmarks/agent-drift/README.md.
 *
 *   node scripts/bench/agent-drift/run.mjs exec --edition 2027-01 --tool claude-code --model sonnet
 *   node scripts/bench/agent-drift/run.mjs score --edition 2027-01
 *
 * `exec` starts the tool once per cell in a fresh temporary project and keeps
 * what it wrote. A run that is already in the edition is skipped, so an
 * interrupted edition continues where it stopped. `score` reads the kept
 * files and rewrites results.json and RESULTS.md; it starts no tool.
 */
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parseArgs } from 'node:util';

import { FAMILIES, here, loadBriefs, prepareProject, promptFor, repoRoot, rhythmguardFindings, scoreProject, totals } from './lib.mjs';

const SYSTEMS = ['conventional', 'unusual'];

export function cells({ model, repeats, tool }) {
  const { briefs, guidance } = loadBriefs();
  const list = [];
  for (let repeat = 1; repeat <= repeats; repeat += 1) {
    for (const system of SYSTEMS) {
      for (const g of Object.keys(guidance)) {
        for (const brief of Object.keys(briefs)) {
          list.push({ brief, guidance: g, id: [tool, model, system, g, brief, repeat].join('__'), model, repeat, system, tool });
        }
      }
    }
  }
  return list;
}

/** Keep what a finished project holds, next to a record of how it was made. */
export function keepRun(editionDir, project, record) {
  const target = path.join(editionDir, 'runs', record.id);
  fs.mkdirSync(target, { recursive: true });
  fs.cpSync(path.join(project, 'src'), path.join(target, 'src'), { recursive: true });
  fs.writeFileSync(path.join(target, 'run.json'), `${JSON.stringify(record, null, 2)}\n`);
}

/**
 * What the tool printed. Claude Code's JSON names the exact model and the
 * tokens; any other output is kept as text. The temporary path is removed.
 */
export function readReply(stdout, project) {
  const clean = (text) => String(text).replaceAll(fs.realpathSync(project), '<project>').replaceAll(project, '<project>');
  let parsed;
  try {
    parsed = JSON.parse(stdout);
  } catch {
    return { failed: false, text: clean(stdout) };
  }
  if (!parsed || !parsed.modelUsage) return { failed: false, text: clean(stdout) };
  return { failed: Boolean(parsed.is_error), modelId: Object.keys(parsed.modelUsage).sort().join(', '), text: clean(parsed.result), tokens: parsed.modelUsage };
}

function exec(editionDir, { model, repeats, tool, toolsFile }) {
  const tools = JSON.parse(fs.readFileSync(toolsFile, 'utf8'));
  if (!tools[tool]) throw new Error(`No tool "${tool}" in ${toolsFile}`);
  const { command, env = {}, version } = tools[tool];
  const toolVersion = version ? spawnSync(version[0], version.slice(1), { encoding: 'utf8' }).stdout.trim() : null;
  for (const cell of cells({ model, repeats, tool })) {
    if (fs.existsSync(path.join(editionDir, 'runs', cell.id))) continue;
    const project = fs.mkdtempSync(path.join(os.tmpdir(), 'ledgerly-'));
    prepareProject(project, cell);
    const prompt = promptFor(cell);
    const argv = command.map((part) => part.replace('{model}', () => model).replace('{prompt}', () => prompt));
    const startedAt = new Date().toISOString();
    const result = spawnSync(argv[0], argv.slice(1), { cwd: project, encoding: 'utf8', env: { ...process.env, ...env }, input: '', maxBuffer: 1 << 28, timeout: 20 * 60 * 1000 });
    const reply = readReply(result.stdout || '', project);
    const status = result.error ? String(result.error.message) : result.status;
    if (status !== 0 || reply.failed) {
      // Stop at the first failure: a missing sign-in or a spent quota would fail every cell.
      console.error(`${cell.id}: failed (${status})\n${`${result.stdout}${result.stderr}`.slice(0, 500)}`);
      fs.rmSync(project, { force: true, recursive: true });
      process.exitCode = 1;
      return;
    }
    keepRun(editionDir, project, { ...cell, modelId: reply.modelId, prompt, reply: reply.text, startedAt, tokens: reply.tokens, toolVersion });
    fs.rmSync(project, { force: true, recursive: true });
    console.log(`${cell.id}: done`);
  }
}

export function scoreEdition(editionDir) {
  const runsDir = path.join(editionDir, 'runs');
  const runs = fs.readdirSync(runsDir).sort().map((name) => {
    const dir = path.join(runsDir, name);
    const record = JSON.parse(fs.readFileSync(path.join(dir, 'run.json'), 'utf8'));
    const original = fs.mkdtempSync(path.join(os.tmpdir(), 'ledgerly-original-'));
    prepareProject(original, record);
    const score = scoreProject(dir, original);
    fs.rmSync(original, { force: true, recursive: true });
    return {
      brief: record.brief,
      counts: score.counts,
      guidance: record.guidance,
      id: record.id,
      model: record.model,
      modelId: record.modelId,
      off: score.values.filter((v) => v.kind === 'off'),
      relative: score.values.filter((v) => v.kind === 'relative'),
      rhythmguard: rhythmguardFindings(dir),
      system: record.system,
      tokensEdited: fs.readFileSync(path.join(dir, 'src', 'tokens.css'), 'utf8') !== fs.readFileSync(path.join(here, 'systems', record.system, 'tokens.css'), 'utf8'),
      tool: record.tool,
      total: totals(score.counts),
    };
  });
  return runs;
}

const percent = (n) => `${(n * 100).toFixed(1)}%`;

/** One table row per value of `keys`, pooling the values of the runs in it. */
export function groupRows(runs, keys) {
  const groups = new Map();
  for (const run of runs) {
    const name = keys.map((k) => run[k]).join(' | ');
    groups.set(name, [...(groups.get(name) || []), run]);
  }
  return [...groups].sort(([a], [b]) => a.localeCompare(b)).map(([name, list]) => {
    const sum = (fn) => list.reduce((n, run) => n + fn(run), 0);
    const [judged, off, literal, token] = ['judged', 'off', 'literal', 'token'].map((k) => sum((r) => r.total[k]));
    return { clean: list.filter((r) => r.total.off === 0).length, judged, literal, name, off, runs: list.length, share: judged ? off / judged : 0, token };
  });
}

export function renderResults(edition, runs) {
  const table = (title, keys) => [
    `## ${title}`, '',
    `| ${keys.join(' | ')} | Runs | Runs with no off-system value | Values judged | Token | Hard-coded, right value | Off-system | Off-system share |`,
    `| ${keys.map(() => '---').join(' | ')} | ---: | ---: | ---: | ---: | ---: | ---: | ---: |`,
    ...groupRows(runs, keys).map((r) => `| ${r.name} | ${r.runs} | ${r.clean} | ${r.judged} | ${r.token} | ${r.literal} | ${r.off} | ${percent(r.share)} |`), '',
  ];
  const lines = [`# Agent drift, ${edition}: numbers`, '', 'Generated by `node scripts/bench/agent-drift/run.mjs score`. Do not edit; the method and the reading are in [`README.md`](../README.md).', ''];
  lines.push(...table('By model', ['model']), ...table('By model and guidance', ['model', 'guidance']), ...table('By system and guidance', ['system', 'guidance']), ...table('By brief', ['brief']));
  lines.push('## By kind of value', '', '| Kind | Token | Hard-coded, right value | Off-system | Off-system share | em, not judged |', '| --- | ---: | ---: | ---: | ---: | ---: |');
  for (const family of FAMILIES) {
    const sums = totals(Object.fromEntries([[family, runs.reduce((acc, r) => {
      for (const [k, n] of Object.entries(r.counts[family])) acc[k] = (acc[k] || 0) + n;
      return acc;
    }, {})]]), [family]);
    lines.push(`| ${family} | ${sums.token} | ${sums.literal} | ${sums.off} | ${percent(sums.offShare)} | ${sums.relative} |`);
  }
  lines.push('', '## Every run', '', '| Run | Model id | Token | Hard-coded | Off-system | Share | Spacing findings, scorer | Spacing findings, Rhythmguard | Edited tokens.css |', '| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | --- |');
  for (const r of runs) {
    lines.push(`| [${r.id}](./runs/${r.id}/) | ${r.modelId || ''} | ${r.total.token} | ${r.total.literal} | ${r.total.off} | ${percent(r.total.offShare)} | ${r.counts.spacing.off} | ${r.rhythmguard.length} | ${r.tokensEdited ? 'yes' : 'no'} |`);
  }
  lines.push('', '## Every off-system value', '', '| Run | Where | Property | Value |', '| --- | --- | --- | --- |');
  for (const r of runs) for (const v of r.off) lines.push(`| ${r.id} | \`${v.file}:${v.line}\` | \`${v.property}\` | \`${v.value.replace(/\|/g, '\\|')}\` |`);
  return `${lines.join('\n')}\n`;
}

function main() {
  const { positionals: [command], values } = parseArgs({
    allowPositionals: true,
    options: {
      edition: { type: 'string' },
      model: { type: 'string' },
      repeats: { default: '1', type: 'string' },
      tool: { default: 'claude-code', type: 'string' },
      'tools-file': { default: path.join(here, 'tools.json'), type: 'string' },
    },
  });
  if (!values.edition || !['exec', 'score'].includes(command) || (command === 'exec' && !values.model)) {
    console.error('Usage: run.mjs exec --edition <name> --model <model> [--tool <tool>] [--repeats <n>] [--tools-file <json>]\n       run.mjs score --edition <name>');
    process.exitCode = 2;
    return;
  }
  const editionDir = path.join(repoRoot, 'benchmarks', 'agent-drift', values.edition);
  if (command === 'exec') exec(editionDir, { model: values.model, repeats: Number(values.repeats), tool: values.tool, toolsFile: values['tools-file'] });
  else {
    const runs = scoreEdition(editionDir);
    fs.writeFileSync(path.join(editionDir, 'results.json'), `${JSON.stringify(runs, null, 2)}\n`);
    fs.writeFileSync(path.join(editionDir, 'RESULTS.md'), renderResults(values.edition, runs));
    console.log(`${runs.length} runs scored`);
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.join(here, 'run.mjs')) main();
