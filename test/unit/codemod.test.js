'use strict';

/**
 * The targeted codemod replaces one length with one replacement, on spacing
 * properties, matching by px so `0.625rem` and `10px` are the same value. It
 * never touches token definitions or values already inside a token function,
 * and it keeps the sign.
 */
const assert = require('node:assert/strict');
const test = require('node:test');
const postcss = require('postcss');

const { replaceLength } = require('../../src/audit/codemod');

function run(css, options) {
  const root = postcss.parse(css);
  const changes = replaceLength(root, { baseFontSize: 16, ...options });
  return { changes, css: root.toString() };
}

test('replaceLength swaps every spacing literal equal to the value, across units, keeping the sign', () => {
  const { changes, css } = run(
    '.a { margin: 10px; padding: 10px 15px; gap: 0.625rem; inset: -10px; }',
    { px: 10, replacement: 'var(--space-sm)' },
  );
  assert.equal(css, '.a { margin: var(--space-sm); padding: var(--space-sm) 15px; gap: var(--space-sm); inset: calc(-1 * var(--space-sm)); }');
  assert.equal(changes.length, 4);
  assert.deepEqual(changes[0], { column: 14, from: '10px', line: 1, property: 'margin', to: 'var(--space-sm)' });
});

test('replaceLength applies several replacements in one pass, never rewriting a value another replacement wrote (#256)', () => {
  const { changes, css } = run(
    '.a { padding: 10px 14px; margin: 14px; gap: 0.625rem; }',
    { replacements: [{ px: 10, replacement: '14px' }, { px: 14, replacement: '16px' }] },
  );
  assert.equal(css, '.a { padding: 14px 16px; margin: 16px; gap: 14px; }');
  assert.deepEqual(changes.map((change) => `${change.from} -> ${change.to}`), ['10px -> 14px', '14px -> 16px', '14px -> 16px', '0.625rem -> 14px']);
});

test('replaceLength leaves token definitions, token functions, non-spacing properties and other values alone', () => {
  const { changes, css } = run(
    ':root { --space-sm: 10px; }\n.a { font-size: 10px; width: 10px; margin: var(--x, 10px); padding: 110px; border-width: 10px; }',
    { px: 10, replacement: 'var(--space-sm)' },
  );
  assert.equal(css, ':root { --space-sm: 10px; }\n.a { font-size: 10px; width: 10px; margin: var(--x, 10px); padding: 110px; border-width: 10px; }');
  assert.equal(changes.length, 0);
});

test('replaceLength can be limited to some properties and can write a literal', () => {
  const { css } = run('.a { margin: 10px; padding: 10px; }', { px: 10, properties: ['margin'], replacement: '8px' });
  assert.equal(css, '.a { margin: 8px; padding: 10px; }');
});

test('replaceLength rewrites an em literal only when the value asked for is in em', () => {
  const source = '.a { font-size: 32px; padding: 0.25em 4px; margin: -0.25em 0.25rem; }';
  assert.equal(run(source, { px: 4, replacement: '8px' }).css, '.a { font-size: 32px; padding: 0.25em 8px; margin: -0.25em 8px; }');
  assert.equal(run(source, { em: 0.25, px: 4, replacement: '0.5em' }).css, '.a { font-size: 32px; padding: 0.5em 4px; margin: calc(-1 * 0.5em) 0.25rem; }');
});
