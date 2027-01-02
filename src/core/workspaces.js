'use strict';

/**
 * The packages of a monorepo, from its root: the directories the `workspaces`
 * field of package.json or pnpm-workspace.yaml names. Files are read, never
 * run, and nothing outside the root is looked at.
 */
const fs = require('node:fs');
const path = require('node:path');

const { readJsonFile, stripBom } = require('./json');

/** The package.json in `dir`, or null when there is none that can be read. */
function readPackageJson(dir) {
  try {
    const pkg = readJsonFile(path.join(dir, 'package.json'));
    return pkg && typeof pkg === 'object' ? pkg : null;
  } catch {
    // No package.json, or one npm could not read either.
    return null;
  }
}

// One entry of `[ "{apps,packages}/*", tools/* ]`: a comma inside quotes or braces does not end it.
// The space before an entry is skipped first, or a quote after it would not open one.
const FLOW_ITEM = /(?<=^|,)\s*(?:"[^"]*"|'[^']*'|(?:\{[^{}]*\}|[^,])+)/g;

function unquote(text) {
  const match = /^\s*(?:"([^"]*)"|'([^']*)'|([^#]*?))\s*(?:#.*)?$/.exec(text);
  return match ? match[1] ?? match[2] ?? match[3] : text.trim();
}

/**
 * What Rhythmguard needs from pnpm-workspace.yaml: the `packages` list and the
 * version catalogs, `{ packages: [], catalogs: { default: { name: version } } }`.
 * Reads the block style pnpm writes and a one-line `packages: [a, b]`; it is
 * not a YAML parser, and a line it does not know is skipped.
 */
function readPnpmWorkspace(root) {
  const result = { catalogs: Object.create(null), packages: [] };
  let text;
  try {
    text = stripBom(fs.readFileSync(path.join(root, 'pnpm-workspace.yaml'), 'utf8'));
  } catch {
    // Not a pnpm workspace.
    return result;
  }
  let section = null;
  let catalog = null;
  for (const line of text.split(/\r?\n/)) {
    if (/^\s*(?:#|$)/.test(line)) {
      continue;
    }
    const item = /^\s*-\s+(.*)$/.exec(line);
    if (item) {
      if (section === 'packages') {
        result.packages.push(unquote(item[1]));
      }
      continue;
    }
    const entry = /^(\s*)(?:"([^"]+)"|'([^']+)'|([^\s:'"][^:]*)):(.*)$/.exec(line);
    if (!entry) {
      continue;
    }
    const key = entry[2] ?? entry[3] ?? entry[4];
    const value = unquote(entry[5]);
    if (entry[1] === '') {
      section = key;
      catalog = key === 'catalog' ? 'default' : null;
      if (key === 'packages' && /^\[.*\]$/.test(value)) {
        result.packages.push(...(value.slice(1, -1).match(FLOW_ITEM) || []).map(unquote).filter(Boolean));
      }
    } else if (section === 'catalogs' && value === '') {
      catalog = key;
    } else if (catalog) {
      result.catalogs[catalog] = result.catalogs[catalog] || Object.create(null);
      result.catalogs[catalog][key] = value;
    }
  }
  return result;
}

/** A workspace glob as a RegExp over a root-relative posix path: `*`, `**` and `{a,b}`. */
function patternRegExp(pattern) {
  const source = pattern.split('/').map((segment, index, all) => {
    const last = index === all.length - 1;
    if (segment === '**') {
      return last ? '.*' : '(?:[^/]+/)*';
    }
    const text = segment
      .replace(/[.+?^$()|[\]\\]/g, '\\$&')
      .replace(/\*+/g, '[^/]*')
      .replace(/\{([^{}]*)\}/g, (_, options) => `(?:${options.split(',').join('|')})`);
    return last ? text : `${text}/`;
  }).join('');
  return new RegExp(`^${source}$`);
}

/** `./apps/*\/` as `apps/*`; null for a pattern that leaves the root. */
function normalizePattern(pattern) {
  const text = pattern.replace(/\\/g, '/').replace(/^\.\//, '').replace(/\/+$/, '');
  return text === '' || text.startsWith('/') || text.split('/').includes('..') ? null : text;
}

function workspacePatterns(root) {
  const pkg = readPackageJson(root) || {};
  const declared = Array.isArray(pkg.workspaces) ? pkg.workspaces : pkg.workspaces && pkg.workspaces.packages;
  return [...(Array.isArray(declared) ? declared : []), ...readPnpmWorkspace(root).packages]
    .filter((pattern) => typeof pattern === 'string');
}

/**
 * The workspace packages under `root` as root-relative posix paths, sorted:
 * every directory with a package.json that a pattern names and no `!` pattern
 * takes out. Empty when `root` is not a workspace root. Below the
 * part of a pattern without a glob, symbolic links, node_modules and dot
 * directories are not entered.
 */
function workspaceDirs(root) {
  const include = [];
  const exclude = [];
  for (const raw of workspacePatterns(root)) {
    const negated = raw.startsWith('!');
    const pattern = normalizePattern(negated ? raw.slice(1) : raw);
    if (pattern) {
      (negated ? exclude : include).push(pattern);
    }
  }
  const excluded = exclude.map(patternRegExp);
  const found = new Set();

  const walk = (relative, regexp, depth) => {
    let entries;
    try {
      entries = fs.readdirSync(path.join(root, relative), { withFileTypes: true });
    } catch {
      // A pattern whose directory does not exist names no package.
      return;
    }
    if (relative !== '' && regexp.test(relative) && entries.some((entry) => entry.name === 'package.json') && !excluded.some((rule) => rule.test(relative))) {
      found.add(relative);
    }
    if (depth === 0) {
      return;
    }
    for (const entry of entries) {
      if (entry.isDirectory() && entry.name !== 'node_modules' && !entry.name.startsWith('.')) {
        walk(relative === '' ? entry.name : `${relative}/${entry.name}`, regexp, depth - 1);
      }
    }
  };

  for (const pattern of include) {
    const segments = pattern.split('/');
    const firstGlob = segments.findIndex((segment) => /[*{]/.test(segment));
    const literal = firstGlob === -1 ? segments : segments.slice(0, firstGlob);
    const depth = segments.includes('**') ? Infinity : segments.length - literal.length;
    walk(literal.join('/'), patternRegExp(pattern), depth);
  }
  return [...found].sort();
}

module.exports = { readPackageJson, readPnpmWorkspace, workspaceDirs };
