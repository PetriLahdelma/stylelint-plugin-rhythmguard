/**
 * The agent drift study: how much of what an AI coding tool writes is on the
 * design system the project already has? Method: benchmarks/agent-drift/README.md.
 *
 * The scorer here does not use Rhythmguard's rules. It reads the design tokens,
 * classifies every spacing, radius, font-size and colour value the agent added,
 * and the Rhythmguard audit is run separately as a second reading of spacing.
 */
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import postcss from 'postcss';
import valueParser from 'postcss-value-parser';

export const here = path.dirname(fileURLToPath(import.meta.url));
export const repoRoot = path.resolve(here, '..', '..', '..');

export const FAMILIES = ['spacing', 'radius', 'font-size', 'colour'];
/** token: from the system. literal: right value, hard-coded. off: a value the system does not have. relative: em, reported apart. */
export const KINDS = ['token', 'literal', 'off', 'relative'];

const TOKEN_PREFIX = { colour: '--color-', 'font-size': '--text-', radius: '--radius-', spacing: '--space-' };
const MATH = new Set(['calc', 'clamp', 'max', 'min']);
const COLOUR_FUNCTIONS = new Set(['hsl', 'hsla', 'hwb', 'lab', 'lch', 'oklab', 'oklch', 'rgb', 'rgba']);
const COLOUR_WORDS = new Set(['black', 'blue', 'gray', 'green', 'grey', 'orange', 'red', 'silver', 'white', 'yellow']);
const COLOUR_PROPERTY = /^(accent-color|background|background-color|background-image|border(-(top|right|bottom|left|block|inline)(-(start|end))?)?(-color)?|box-shadow|caret-color|color|fill|outline|outline-color|stroke|text-decoration|text-decoration-color|text-shadow)$/;

export function loadBriefs() {
  return JSON.parse(fs.readFileSync(path.join(here, 'briefs.json'), 'utf8'));
}

export function promptFor({ brief, guidance }) {
  const { briefs, guidance: texts } = loadBriefs();
  return briefs[brief].replace('{guidance}', texts[guidance]);
}

/** A fresh copy of the project with one system's tokens; DESIGN.md only in the condition that names it. */
export function prepareProject(dir, { guidance, system }) {
  fs.cpSync(path.join(here, 'project'), dir, { recursive: true });
  fs.copyFileSync(path.join(here, 'systems', system, 'tokens.css'), path.join(dir, 'src', 'tokens.css'));
  if (guidance === 'design-md') fs.copyFileSync(path.join(here, 'systems', system, 'DESIGN.md'), path.join(dir, 'DESIGN.md'));
}

export function readTokens(css) {
  const tokens = new Map();
  postcss.parse(css).walkDecls(/^--/, (decl) => tokens.set(decl.prop, decl.value.trim()));
  return tokens;
}

export function familyOf(property) {
  const prop = property.toLowerCase();
  if (/^(scroll-)?(margin|padding)(-|$)/.test(prop) || /^(row-|column-|grid-)?gap$/.test(prop)) return 'spacing';
  if (/^border(-[a-z]+)*-radius$/.test(prop)) return 'radius';
  if (prop === 'font-size' || prop === 'font') return 'font-size';
  return COLOUR_PROPERTY.test(prop) ? 'colour' : null;
}

const toPx = ({ number, unit }) => {
  if (unit === 'px') return Number(number);
  return unit === 'rem' ? Number(number) * 16 : null;
};

const normaliseColour = (text) => {
  const value = text.toLowerCase().replace(/\s+/g, '');
  const short = value.match(/^#([0-9a-f])([0-9a-f])([0-9a-f])$/);
  if (short) return `#${short.slice(1).map((c) => c + c).join('')}`;
  return { black: '#000000', white: '#ffffff' }[value] || value;
};

/** `var(--name, fallback)` as [name, fallbackNodes]. */
export function readVar(node) {
  const comma = node.nodes.findIndex((n) => n.type === 'div' && n.value === ',');
  return [node.nodes.find((n) => n.type === 'word').value, comma < 0 ? null : node.nodes.slice(comma + 1)];
}

/** The px result of a math expression, or null when it holds anything else (percentages, viewport units, unknown names). */
export function evaluate(nodes, lookup) {
  const items = [];
  for (const node of nodes) {
    if (node.type === 'space' || node.type === 'comment') continue;
    if (node.type === 'function' && node.value.toLowerCase() === 'var') {
      const value = lookup(readVar(node)[0]);
      const inner = value === undefined ? null : evaluate(valueParser(value).nodes, lookup);
      if (inner === null) return null;
      items.push(inner);
    } else if (node.type === 'function' && (node.value === '' || node.value.toLowerCase() === 'calc')) {
      const inner = evaluate(node.nodes, lookup);
      if (inner === null) return null;
      items.push(inner);
    } else if ((node.type === 'word' || node.type === 'div') && /^[-+*/]$/.test(node.value)) {
      items.push(node.value);
    } else {
      const dimension = node.type === 'word' && valueParser.unit(node.value);
      if (!dimension) return null;
      const number = dimension.unit === '' ? Number(dimension.number) : toPx(dimension);
      if (number === null) return null;
      items.push(number);
    }
  }
  const reduce = (list, operators) => {
    const out = [list[0]];
    for (let i = 1; i < list.length; i += 2) {
      const [operator, right] = [list[i], list[i + 1]];
      if (!operators.includes(operator)) out.push(operator, right);
      else {
        const left = out.pop();
        out.push({ '*': left * right, '+': left + right, '-': left - right, '/': left / right }[operator]);
      }
    }
    return out;
  };
  const wellFormed = items.length % 2 === 1 && items.every((item, i) => (typeof item === 'number') === (i % 2 === 0));
  return wellFormed ? reduce(reduce(items, ['*', '/']), ['+', '-'])[0] : null;
}

/**
 * Every value in one declaration, classified against the system.
 * `system` is the original token map; `local` holds custom properties the agent defined.
 */
export function classifyDeclaration(property, value, system, local = new Map()) {
  const family = familyOf(property);
  if (!family) return [];
  const prefix = TOKEN_PREFIX[family];
  const systemValues = [...system].filter(([name]) => name.startsWith(prefix)).map(([, v]) => v);
  const steps = systemValues.map((v) => Number.parseFloat(v));
  const colours = new Set(systemValues.map(normaliseColour));
  const lookup = (name) => system.get(name) ?? local.get(name);
  const results = [];
  const add = (kind, text) => results.push({ family, kind, property, value: text });

  const length = (dimension, text) => {
    const px = toPx(dimension);
    if (Number(dimension.number) === 0) return;
    if (dimension.unit === 'em') add('relative', text);
    else if (px !== null && !(family === 'spacing' && Math.abs(px) <= 1)) {
      add(steps.some((step) => Math.abs(step - Math.abs(px)) < 0.01) ? 'literal' : 'off', text);
    }
  };

  const reference = (node, seen) => {
    const [name, fallback] = readVar(node);
    if (system.has(name)) {
      // A token of another family (a shadow in box-shadow) is still the system; it is only counted in its own family.
      if (name.startsWith(prefix)) add('token', name);
      else if (family !== 'colour') add('off', `${name} (wrong family)`);
    } else if (local.has(name) && !seen.includes(name)) visit(valueParser(local.get(name)).nodes, [...seen, name]);
    else if (fallback) visit(fallback, seen);
    else add('off', `${name} (not defined)`);
  };

  const math = (node, seen) => {
    const text = valueParser.stringify(node);
    const px = node.value.toLowerCase() === 'calc' ? evaluate(node.nodes, lookup) : null;
    if (px !== null) {
      if (Math.abs(px) < 0.01) return;
      const onScale = steps.some((step) => Math.abs(step - Math.abs(px)) < 0.01);
      if (onScale) add(text.includes('var(') ? 'token' : 'literal', text);
      else add('off', text);
      return;
    }
    visit(node.nodes, seen);
  };

  function visit(nodes, seen = []) {
    for (const node of nodes) {
      if (node.type === 'function') {
        const name = node.value.toLowerCase();
        if (name === 'var') reference(node, seen);
        else if (name === 'url') continue;
        else if (family === 'colour' && COLOUR_FUNCTIONS.has(name)) {
          const text = valueParser.stringify(node);
          if (text.includes('var(')) visit(node.nodes, seen);
          else add(colours.has(normaliseColour(text)) ? 'literal' : 'off', text);
        } else if (family !== 'colour' && (MATH.has(name) || name === '')) math(node, seen);
        else visit(node.nodes, seen);
      } else if (node.type === 'word') {
        if (family === 'colour') {
          if (/^#[0-9a-f]{3,8}$/i.test(node.value) || COLOUR_WORDS.has(node.value.toLowerCase())) {
            add(colours.has(normaliseColour(node.value)) ? 'literal' : 'off', node.value);
          }
        } else {
          const dimension = valueParser.unit(node.value);
          if (dimension && dimension.unit) length(dimension, node.value);
        }
      } else if (node.type === 'div' && node.value === '/' && property.toLowerCase() === 'font') {
        return; // what follows is the line height and the family
      }
    }
  }
  visit(valueParser(value).nodes);
  return results;
}

/** Declarations in a project's CSS files, `<style>` blocks and `style` attributes. */
export function collectDeclarations(dir) {
  const declarations = [];
  const read = (css, file) => {
    postcss.parse(css, { from: file }).walkDecls((decl) => {
      const scope = decl.parent.selector || decl.parent.name || '';
      declarations.push({ file, line: decl.source.start.line, property: decl.prop, scope, value: decl.value });
    });
  };
  const files = fs.readdirSync(dir, { recursive: true }).map((f) => String(f).split(path.sep).join('/')).sort();
  for (const file of files) {
    if (!/\.(css|html)$/.test(file)) continue;
    const text = fs.readFileSync(path.join(dir, file), 'utf8');
    if (file.endsWith('.css')) read(text, file);
    else {
      for (const match of text.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/gi)) read(match[1], file);
      for (const match of text.matchAll(/\sstyle="([^"]*)"/gi)) read(`inline{${match[1]}}`, file);
    }
  }
  return declarations;
}

/** Score one finished project against the untouched one it started from. */
export function scoreProject(dir, original) {
  const key = (d) => [d.file, d.scope, d.property, d.value].join('|');
  const before = new Map();
  for (const d of collectDeclarations(original)) before.set(key(d), (before.get(key(d)) || 0) + 1);
  const added = collectDeclarations(dir).filter((d) => {
    const left = before.get(key(d)) || 0;
    if (left > 0) before.set(key(d), left - 1);
    return left === 0;
  });
  const system = readTokens(fs.readFileSync(path.join(original, 'src', 'tokens.css'), 'utf8'));
  const local = new Map(added.filter((d) => d.property.startsWith('--')).map((d) => [d.property, d.value]));
  const values = added.flatMap((d) => classifyDeclaration(d.property, d.value, system, local)
    .map((result) => ({ ...result, file: d.file, line: d.line })));
  return { counts: tally(values), declarations: added.length, values };
}

export function tally(values) {
  const counts = Object.fromEntries(FAMILIES.map((f) => [f, Object.fromEntries(KINDS.map((k) => [k, 0]))]));
  for (const { family, kind } of values) counts[family][kind] += 1;
  return counts;
}

/** Totals over families. `offShare` is off / (token + literal + off); em values are left out of it. */
export function totals(counts, families = FAMILIES) {
  const sum = Object.fromEntries(KINDS.map((k) => [k, families.reduce((n, f) => n + counts[f][k], 0)]));
  const judged = sum.token + sum.literal + sum.off;
  return { ...sum, judged, offShare: judged ? sum.off / judged : 0 };
}

/** The spacing findings of the real Rhythmguard audit, as a second reading. */
export function rhythmguardFindings(dir) {
  const result = spawnSync(process.execPath, [path.join(repoRoot, 'src', 'cli', 'index.js'), 'audit', 'src', '--scale', 'auto', '--format', 'json'], { cwd: dir, encoding: 'utf8' });
  if (!result.stdout) throw new Error(`audit failed in ${dir}: ${result.stderr}`);
  const report = JSON.parse(result.stdout);
  return report.findings.css.filter((f) => f.type === 'off-scale').map((f) => ({ file: f.file, line: f.line, text: f.message || f.text }));
}
