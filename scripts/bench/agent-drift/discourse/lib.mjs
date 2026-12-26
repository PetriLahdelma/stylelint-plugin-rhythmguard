/**
 * The half-migrated codebase study: does an AI coding tool drift in a large
 * project where tokens and old literals live side by side, and does
 * Rhythmguard change that? Method: benchmarks/agent-drift/HALF_MIGRATED.md.
 *
 * The scorer reads the project's own spacing tokens and does not use
 * Rhythmguard's rules or the scale Rhythmguard infers.
 */
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import postcssScss from 'postcss-scss';
import valueParser from 'postcss-value-parser';

import { evaluate, familyOf, readVar, repoRoot } from '../lib.mjs';

export const study = JSON.parse(fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), 'study.json'), 'utf8'));
export const cli = path.join(repoRoot, 'src', 'cli', 'index.js');
const STYLES = 'app/assets/stylesheets';

export function run(command, args, options = {}) {
  const result = spawnSync(command, args, { encoding: 'utf8', maxBuffer: 1 << 28, ...options });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`${command} ${args.join(' ')} exited ${result.status}\n${result.stderr}`);
  return result.stdout;
}

/** The studied part of the pinned commit, as a one-commit repository. Built once and reused. */
export function prepareBase(cache) {
  const base = path.join(cache, 'base');
  if (fs.existsSync(path.join(base, '.git', 'ready'))) return base;
  const source = path.join(cache, 'source');
  fs.rmSync(cache, { force: true, recursive: true });
  fs.mkdirSync(source, { recursive: true });
  const git = (...args) => run('git', args, { cwd: source });
  git('init', '-q');
  git('remote', 'add', 'origin', study.repository);
  git('config', 'remote.origin.promisor', 'true');
  git('config', 'remote.origin.partialclonefilter', 'blob:none');
  git('fetch', '-q', '--depth', '1', '--filter=blob:none', 'origin', study.commit);
  git('checkout', '-q', study.commit, '--', ...study.paths);
  for (const p of study.paths) fs.cpSync(path.join(source, p), path.join(base, p), { recursive: true });
  // AGENTS.md is a symbolic link to this file in the repository; every arm gets a regular file.
  fs.renameSync(path.join(base, 'AI-AGENTS.md'), path.join(base, 'AGENTS.md'));
  const own = (...args) => run('git', ['-c', 'user.name=study', '-c', 'user.email=study@localhost', '-c', 'commit.gpgsign=false', '-c', 'core.hooksPath=/dev/null', ...args], { cwd: base });
  own('init', '-q');
  own('add', '-A');
  own('commit', '-qm', 'base');
  fs.writeFileSync(path.join(base, '.git', 'ready'), '');
  return base;
}

const copyBase = (base, dir) => fs.cpSync(base, dir, { filter: (from) => path.basename(from) !== '.git', recursive: true });

/** Rhythmguard set up the way docs/SETUP.md says, on the path for an existing Stylelint config: audit config, agents block, baseline. */
export function setUpRhythmguard(dir) {
  fs.writeFileSync(path.join(dir, '.rhythmguardrc.json'), '{ "audit": { "ignoreDisables": true } }\n');
  run(process.execPath, [cli, 'init', '--agents', 'agents'], { cwd: dir });
  run(process.execPath, [cli, 'audit', '.', '--scale', 'auto', '--write-baseline'], { cwd: dir });
  fs.mkdirSync(path.join(dir, 'node_modules', '.bin'), { recursive: true });
  fs.symlinkSync(cli, path.join(dir, 'node_modules', '.bin', 'rhythmguard'));
}

export function prepareArm(base, dir, arm) {
  copyBase(base, dir);
  if (arm === 'rhythmguard') setUpRhythmguard(dir);
  else fs.appendFileSync(path.join(dir, 'AGENTS.md'), study.arms[arm]);
}

export const promptFor = (task) => study.prompt.replace('{task}', () => study.tasks[task]);

/** What a run changed in the stylesheets, new files included, as a patch against the base. */
export function changePatch(base, dir) {
  const index = path.join(dir, '.study-index');
  const git = (...args) => run('git', [`--git-dir=${path.join(base, '.git')}`, `--work-tree=${dir}`, ...args], { cwd: dir, env: { ...process.env, GIT_INDEX_FILE: index } });
  git('read-tree', 'HEAD');
  git('add', '-A', '--', STYLES);
  const patch = git('diff', '--cached', '--no-color', '--no-ext-diff', 'HEAD', '--', STYLES);
  fs.rmSync(index, { force: true });
  return patch;
}

export function applyPatch(base, dir, patch) {
  copyBase(base, dir);
  if (patch) run('git', ['apply', '--whitespace=nowarn', `--include=${STYLES}/*`], { cwd: dir, env: { ...process.env, GIT_CEILING_DIRECTORIES: path.dirname(dir) }, input: patch });
}

export function readTokens(base) {
  const tokens = new Map();
  postcssScss.parse(fs.readFileSync(path.join(base, study.tokenFile), 'utf8')).walkDecls(/^--space/, (d) => tokens.set(d.prop, d.value));
  return tokens;
}

/** The px value of every step, for example 2, 4, 8, 12 … 48. */
export function stepsOf(tokens) {
  const lookup = (name) => tokens.get(name);
  return [...tokens.values()].map((value) => evaluate(valueParser(value).nodes, lookup));
}

/** Declarations of one stylesheet that carry spacing, plus custom properties, with their line. */
export function readDeclarations(text) {
  const list = [];
  postcssScss.parse(text).walkDecls((d) => {
    if (familyOf(d.prop) === 'spacing' || d.prop.startsWith('--')) list.push({ line: d.source.start.line, property: d.prop, value: d.value });
  });
  return list;
}

/**
 * The spacing values of one declaration.
 * token: a --space token, or math on tokens and plain numbers.
 * step: a literal equal to a step (em read at 16px). off: a literal that is not a step, or a token that does not exist.
 * unjudged: another variable the project already has, or Sass that is not evaluated.
 */
export function classify(value, { known, local, steps, tokens }) {
  const results = [];
  const literal = (word) => {
    const dimension = valueParser.unit(word);
    if (!dimension || !['em', 'px', 'rem'].includes(dimension.unit) || Number(dimension.number) === 0) return;
    const px = Math.abs(Number(dimension.number) * (dimension.unit === 'px' ? 1 : 16));
    if (px <= 1) return;
    results.push({ kind: steps.some((step) => Math.abs(step - px) < 0.01) ? 'step' : 'off', value: word });
  };
  const hasLiteral = (nodes) => {
    let found = false;
    valueParser.walk(nodes, (node) => {
      const dimension = node.type === 'word' && valueParser.unit(node.value);
      if (dimension && dimension.unit) found = true;
    });
    return found;
  };
  const visit = (nodes, seen) => {
    for (const node of nodes) {
      if (node.type === 'word') {
        if (/^-?[$@]|^#\{/.test(node.value)) results.push({ kind: 'unjudged', value: node.value });
        else literal(node.value);
      } else if (node.type === 'function' && node.value.toLowerCase() === 'var') {
        const [name, fallback] = readVar(node);
        if (tokens.has(name)) results.push({ kind: 'token', value: name });
        else if (local.has(name) && !seen.includes(name)) visit(valueParser(local.get(name)).nodes, [...seen, name]);
        else if (known.has(name)) results.push({ kind: 'unjudged', value: name });
        else if (fallback) visit(fallback, seen);
        else results.push({ kind: 'off', value: `${name} (not defined)` });
      } else if (node.type === 'function' && /^(-?calc)?$/i.test(node.value)) {
        const px = evaluate(node.nodes, (name) => tokens.get(name) ?? local.get(name));
        // calc(var(--space-2) + 1px) is one value, judged by what it comes to.
        if (px !== null && hasLiteral(node.nodes)) {
          if (Math.abs(px) > 1) results.push({ kind: steps.some((step) => Math.abs(step - Math.abs(px)) < 0.01) ? 'step' : 'off', value: valueParser.stringify(node) });
        } else visit(node.nodes, seen);
      } else if (node.type === 'function') visit(node.nodes, seen);
    }
  };
  visit(valueParser(value).nodes, []);
  return results;
}

const literalsOf = (text) => new Set(readDeclarations(text).filter((d) => !d.property.startsWith('--'))
  .flatMap((d) => d.value.match(/(?<![\w-])-?(\d+\.?\d*|\.\d+)(px|r?em)\b/g) || []).map((v) => v.replace(/^-/, '').replace(/^\./, '0.')));

/** All literals and custom property names in the base stylesheets, so an off-scale value can be traced to its source. */
export function indexBase(base) {
  const known = new Set();
  const literals = new Set();
  for (const file of fs.readdirSync(path.join(base, STYLES), { recursive: true })) {
    if (!String(file).endsWith('.scss')) continue;
    const text = fs.readFileSync(path.join(base, STYLES, String(file)), 'utf8');
    for (const value of literalsOf(text)) literals.add(value);
    for (const match of text.matchAll(/(--[\w-]+)/g)) known.add(match[1]);
  }
  const tokens = readTokens(base);
  return { known, literals, steps: stepsOf(tokens), tokens };
}

/** Classify every spacing value a run added. A declaration that only moved within its file is not counted. */
export function scoreChange(base, dir, patch, index) {
  const files = [...patch.matchAll(/^diff --git a\/(.+?) b\/.+$/gm)].map((m) => m[1]).filter((f) => f.endsWith('.scss'));
  const values = [];
  for (const file of files) {
    const before = fs.existsSync(path.join(base, file)) ? fs.readFileSync(path.join(base, file), 'utf8') : '';
    const after = fs.existsSync(path.join(dir, file)) ? fs.readFileSync(path.join(dir, file), 'utf8') : '';
    const pool = new Map();
    const key = (d) => `${d.property}|${d.value}`;
    for (const d of readDeclarations(before)) pool.set(key(d), (pool.get(key(d)) || 0) + 1);
    const added = readDeclarations(after).filter((d) => {
      const left = pool.get(key(d)) || 0;
      if (left > 0) pool.set(key(d), left - 1);
      return left === 0;
    });
    const inFile = literalsOf(before);
    const local = new Map(added.filter((d) => d.property.startsWith('--')).map((d) => [d.property, d.value]));
    for (const d of added.filter((x) => !x.property.startsWith('--'))) {
      for (const result of classify(d.value, { ...index, local })) {
        const bare = result.value.replace(/^-/, '').replace(/^\./, '0.');
        const origin = { origin: inFile.has(bare) ? 'same-file' : index.literals.has(bare) ? 'elsewhere' : 'nowhere' };
        values.push({ ...result, ...(result.kind === 'off' ? origin : {}), file, line: d.line, property: d.property });
      }
    }
  }
  return values;
}

/** New drift the documented CI gate reports for a finished project, against a baseline of the untouched one. */
export function gateFindings(dir, baseline) {
  const result = spawnSync(process.execPath, [cli, 'audit', '.', '--scale', 'auto', '--ignore-disables', '--since-baseline', baseline, '--fail-on-new-drift', '--format', 'github'], { cwd: dir, encoding: 'utf8', maxBuffer: 1 << 28 });
  const match = `${result.stdout}${result.stderr}`.match(/new drift found: (\d+)/);
  if (result.status !== 0 && !match) throw new Error(`gate failed to run: ${result.stderr}`);
  return match ? Number(match[1]) : 0;
}

export function writeBaseline(base, file) {
  run(process.execPath, [cli, 'audit', '.', '--scale', 'auto', '--ignore-disables', '--write-baseline', file], { cwd: base });
}

/** Claude Code's stream: the final result, and every shell command it asked for, with whether it was refused. */
export function readStream(stdout) {
  const events = stdout.split('\n').filter((line) => line.startsWith('{')).map((line) => JSON.parse(line));
  const result = events.findLast((e) => e.type === 'result');
  const refused = new Set((result?.permission_denials || []).map((d) => d.tool_use_id));
  const commands = events.filter((e) => e.type === 'assistant').flatMap((e) => e.message.content)
    .filter((block) => block.type === 'tool_use' && block.name === 'Bash')
    .map((block) => ({ command: block.input.command, refused: refused.has(block.id) }));
  const reads = events.filter((e) => e.type === 'assistant').flatMap((e) => e.message.content)
    .filter((block) => block.type === 'tool_use' && ['Glob', 'Grep', 'Read'].includes(block.name))
    .map((block) => block.input.file_path || block.input.path).filter(Boolean);
  return { commands, reads, result };
}

/** Files directly under /tmp that a run's own commands name, so the next run does not find them. On macOS /private/tmp is the same folder. */
export function tmpFilesNamed(commands) {
  return [...new Set(commands.flatMap((c) => [...c.command.matchAll(/(?<![\w./-])(?:\/private)?\/tmp\/([\w.-]+)/g)].map((m) => m[1])))].filter((name) => !/^\.+$/.test(name));
}

/** Audits that were allowed to run: a command that calls the CLI, not one that only names a file. */
export const countAudits = (commands) => commands.filter((c) => !c.refused && /\brhythmguard\s+audit\b/.test(c.command)).length;

/** Remove the temporary folder, the home folder and the account name from text that will be published. */
export function scrub(text, { home, tmp, user }) {
  let out = String(text);
  for (const [value, name] of [...tmp.map((t) => [t, '<tmp>']), [home, '<home>'], [user, '<user>']]) {
    if (value && value !== '/' && value !== 'root') out = out.replaceAll(value, name);
  }
  return out;
}
