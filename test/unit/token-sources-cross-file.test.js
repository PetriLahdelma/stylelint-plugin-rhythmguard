'use strict';

/**
 * A semantic token file usually names its values through another file: DTCG
 * aliases into a primitives file (`{size.4}`), or a generated stylesheet whose
 * `--space-s: var(--size-4)` points at a primitive declared in the same file.
 * Configured together, the sources resolve through each other, so the scale is
 * read from the system's own tokens instead of falling back.
 */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');

const { parseTokenSources } = require('../../src/core/token-sources');
const { scaleFromDefinitions } = require('../../src/core/scale-inference');

function writeSources(files) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rhythmguard-cross-file-'));
  return Object.entries(files).map(([name, content]) => {
    const file = path.join(dir, name);
    fs.writeFileSync(file, typeof content === 'string' ? content : JSON.stringify(content, null, 2));
    return file;
  });
}

function read(files, options = {}) {
  const parsed = parseTokenSources({ sources: writeSources(files).map((file) => ({ path: file })), ...options });
  const values = Object.fromEntries([...parsed.definitions].map(([token, definition]) => [token, [...definition.values].join(' | ')]));
  return { ...parsed, scale: scaleFromDefinitions(parsed.definitions), values };
}

const SEMANTIC = {
  space: {
    $type: 'dimension',
    s: { $value: '{size.4}' },
    m: { $value: '{size.8}' },
    l: { $value: '{size.16}' },
  },
};
const PRIMITIVES = {
  size: {
    $type: 'dimension',
    4: { $value: { value: 4, unit: 'px' } },
    8: { $value: { value: 8, unit: 'px' } },
    16: { $value: '{size.base}' },
    base: { $value: { value: 16, unit: 'px' } },
  },
};

test('DTCG aliases resolve into another configured file, through aliases inside it', () => {
  const parsed = read({ 'tokens.json': SEMANTIC, 'primitives.json': PRIMITIVES }, { warnWhenEmpty: true });

  assert.deepEqual(parsed.values, { '--space-s': '4px', '--space-m': '8px', '--space-l': '16px' });
  assert.deepEqual(parsed.scale, [0, 4, 8, 16]);
  assert.deepEqual(parsed.warnings, [], 'no "none carries a length", and the primitives file is not called empty');
  assert.equal(parsed.sources[1].referenced, true);
});

test('the order of the sources does not matter, and the file a token is in wins over another', () => {
  const own = { space: { $type: 'dimension', s: { $value: '{size.4}' } }, size: { 4: { $value: '6px' } } };
  const parsed = read({ 'primitives.json': PRIMITIVES, 'tokens.json': own });

  assert.equal(parsed.values['--space-s'], '6px');
});

test('a primitives file that nothing aliases into is still called empty', () => {
  const unrelated = { color: { red: { $type: 'color', $value: '#f00' } } };
  const parsed = read({ 'tokens.json': SEMANTIC, 'primitives.json': PRIMITIVES, 'colors.json': unrelated }, { warnWhenEmpty: true });

  assert.equal(parsed.warnings.length, 1);
  assert.match(parsed.warnings[0], /colors\.json \(dtcg\) yielded no spacing tokens/);
});

test('an alias no configured file holds keeps its text and still warns', () => {
  const parsed = read({ 'tokens.json': { space: { $type: 'dimension', s: { $value: '{missing.4}' } } } });

  assert.equal(parsed.values['--space-s'], '{missing.4}');
  assert.match(parsed.warnings[0], /an alias to a token outside this file/);
});

test('a var() chain resolves through the custom properties the same stylesheet declares', () => {
  const css = ':root { --size-4: 4px; --size-8: 8px; --space-s: var(--size-4); --space-m: var(--size-8); --space-l: var(--space-m); }';
  const parsed = read({ 'tokens.css': css });

  assert.equal(parsed.values['--space-s'], '4px');
  assert.equal(parsed.values['--space-l'], '8px');
  assert.deepEqual(parsed.warnings, []);
});

test('a var() chain resolves into another configured stylesheet, and the unconditioned value wins', () => {
  const primitives = '@media (min-width: 900px) { :root { --size-4: 6px; } } :root { --size-4: 4px; }';
  const parsed = read({ 'semantic.css': ':root { --space-s: var(--size-4); }', 'primitives.css': primitives }, { warnWhenEmpty: true });

  assert.equal(parsed.values['--space-s'], '4px');
  assert.deepEqual(parsed.warnings, []);
});

test('a var() fallback, a cycle, a component variable and calc() over a var()', () => {
  const css = [
    ':root {',
    '  --space-a: var(--nothing, 12px);',
    '  --space-b: var(--space-c);',
    '  --space-c: var(--space-b);',
    '  --space-d: var(--chip-pad);',
    '  --space-e: calc(var(--size-4) * 2);',
    '  --size-4: 4px;',
    '}',
    '.chip { --chip-pad: 3px; }',
  ].join('\n');
  const parsed = read({ 'tokens.css': css });

  assert.equal(parsed.values['--space-a'], '12px');
  assert.equal(parsed.values['--space-b'], 'var(--space-c)', 'a cycle keeps its text');
  assert.equal(parsed.values['--space-d'], 'var(--chip-pad)', 'a component variable is not the page value');
  assert.equal(parsed.values['--space-e'], 'calc(var(--size-4) * 2)');
});
