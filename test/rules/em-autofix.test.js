'use strict';

/**
 * An em length follows the element's own font size, which a linter cannot
 * know. Reading it through baseFontSize is good enough to report it, never to
 * rewrite it: at font-size 32px, 0.25em is 8px, not the 4px token (fix-04).
 */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { Linter } = require('eslint');

const eslintPlugin = require('../../src/eslint');
const { lintCss } = require('../helpers/lint');

const SCALE = [0, 4, 8, 12, 16];

async function lintAndFix(code, rules) {
  const { warnings } = await lintCss({ code, rules });
  const fixed = await lintCss({ code, rules, fix: true });
  return { fixed: fixed.code, messages: warnings.map(({ text }) => text) };
}

test('prefer-token names the token an em value converts to and never writes it', async () => {
  const code = '.a { font-size: 32px; padding: 0.25em; margin: -0.25em; }';
  const { fixed, messages } = await lintAndFix(code, { 'rhythmguard/prefer-token': [true, { tokenMap: { '4px': 'var(--space-1)' } }] });
  assert.equal(fixed, code);
  assert.deepEqual(messages, [
    'Unexpected raw scale value "0.25em". Use var(--space-1). (rhythmguard/prefer-token)',
    'Unexpected raw scale value "-0.25em". Use calc(-1 * var(--space-1)). (rhythmguard/prefer-token)',
  ]);
});

test('prefer-token does not write a px token from the stylesheet for an em value', async () => {
  const code = ':root { --space-1: 4px; }\n.a { font-size: 32px; padding: 0.25em 0.25rem; }';
  const { fixed } = await lintAndFix(code, { 'rhythmguard/prefer-token': [true, { tokenMapFromCssCustomProperties: true }] });
  assert.equal(fixed, ':root { --space-1: 4px; }\n.a { font-size: 32px; padding: 0.25em var(--space-1); }');
});

test('prefer-token does not write the one ambiguous px token that fits the property for an em value', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rhythmguard-em-'));
  t.after(() => fs.rmSync(dir, { force: true, recursive: true }));
  const tokenMapFile = path.join(dir, 'tokens.json');
  fs.writeFileSync(tokenMapFile, JSON.stringify({ '--radius-1': '4px', '--space-1': '4px' }));
  const { fixed } = await lintAndFix('.a { padding: 0.25em 4px; }', { 'rhythmguard/prefer-token': [true, { tokenMapFile }] });
  assert.equal(fixed, '.a { padding: 0.25em var(--space-1); }');
});

test('prefer-token still writes a token mapped to the em value itself', async () => {
  const { fixed } = await lintAndFix('.a { padding: 0.25em; }', { 'rhythmguard/prefer-token': [true, { tokenMap: { '0.25em': 'var(--inset)', '4px': 'var(--space-1)' } }] });
  assert.equal(fixed, '.a { padding: var(--inset); }');
});

test('prefer-token names a token defined in em for a px or rem value and never writes it', async () => {
  const code = ':root { --space-inset: 0.25em; }\n.a { font-size: 32px; padding: 4px 0.25rem; margin: -4px; }';
  const { fixed, messages } = await lintAndFix(code, { 'rhythmguard/prefer-token': [true, { tokenMapFromCssCustomProperties: true }] });
  assert.equal(fixed, code);
  assert.equal(messages.length, 3);
  assert.match(messages[0], /^Unexpected raw scale value "4px"\. Use var\(--space-inset\)/);
});

test('prefer-token writes a token defined in em for the same em value', async () => {
  const { fixed } = await lintAndFix(':root { --space-inset: 0.25em; }\n.a { padding: 0.25em; }', { 'rhythmguard/prefer-token': [true, { tokenMapFromCssCustomProperties: true }] });
  assert.equal(fixed, ':root { --space-inset: 0.25em; }\n.a { padding: var(--space-inset); }');
});

function tokenFile(t, tokens) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rhythmguard-em-'));
  t.after(() => fs.rmSync(dir, { force: true, recursive: true }));
  const file = path.join(dir, 'tokens.json');
  fs.writeFileSync(file, JSON.stringify(tokens));
  return file;
}

test('prefer-token does not write an em token from a token map file for a px or rem value', async (t) => {
  const code = '.a { padding: 4px 0.25rem; }';
  for (const tokens of [{ '--space-inset': '0.25em' }, { '--radius-1': '0.25rem', '--space-inset': '0.25em' }]) {
    const { fixed, messages } = await lintAndFix(code, { 'rhythmguard/prefer-token': [true, { tokenMapFile: tokenFile(t, tokens) }] });
    assert.equal(messages.length, 2);
    assert.ok(!fixed.includes('--space-inset'), fixed);
  }
});

test('an em token never takes a px value away from a px token of an earlier source', async (t) => {
  const code = ':root { --space-inset: 0.25em; }\n.a { padding: 4px; }';
  const { fixed } = await lintAndFix(code, { 'rhythmguard/prefer-token': [true, { tokenMapFile: tokenFile(t, { '--space-1': '4px' }), tokenMapFromCssCustomProperties: true }] });
  assert.equal(fixed, ':root { --space-inset: 0.25em; }\n.a { padding: var(--space-1); }');
});

test('an explicit px key mapped to an em token is still written', async (t) => {
  const tokenMapFile = tokenFile(t, { '--space-inset': '0.25em' });
  const { fixed } = await lintAndFix('.a { padding: 4px; }', { 'rhythmguard/prefer-token': [true, { tokenMap: { '4px': 'var(--space-inset)' }, tokenMapFile }] });
  assert.equal(fixed, '.a { padding: var(--space-inset); }');
});

test('use-scale reports an off-scale em value without a fix and still fixes rem and px', async () => {
  const { fixed, messages } = await lintAndFix('.a { font-size: 20px; padding: 0.6em 0.7rem 13px; }', { 'rhythmguard/use-scale': [true, { scale: SCALE }] });
  assert.equal(fixed, '.a { font-size: 20px; padding: 0.6em 0.75rem 12px; }');
  assert.equal(messages[0], 'Unexpected off-scale value "0.6em". Use scale values (nearest: 8px or 12px). (rhythmguard/use-scale)');
  assert.equal(messages.length, 3);
});

test('use-scale with fixWith "token" does not snap an em value to an em token through the root size', async () => {
  const code = ':root { --space-inset: 0.25em; }\n.a { font-size: 32px; padding: 0.3em; }';
  const { fixed, messages } = await lintAndFix(code, { 'rhythmguard/use-scale': [true, { fixWith: 'token', scale: SCALE }] });
  assert.equal(fixed, code);
  assert.equal(messages.length, 1);
});

test('unitStrategy "exact" with an em scale compares em with em, so it still fixes', async () => {
  const { fixed } = await lintAndFix('.a { padding: 0.3em; }', { 'rhythmguard/use-scale': [true, { scale: ['0.25em', '0.5em'], unitStrategy: 'exact' }] });
  assert.equal(fixed, '.a { padding: 0.25em; }');
});

test('no-offscale-transform reports an off-scale em translation without a fix', async () => {
  const { fixed, messages } = await lintAndFix('.a { transform: translate(0.6em, 0.7rem); }', { 'rhythmguard/no-offscale-transform': [true, { scale: SCALE }] });
  assert.equal(fixed, '.a { transform: translate(0.6em, 0.75rem); }');
  assert.equal(messages.length, 2);
});

test('fixOffScale "nearest" leaves em class values alone and keeps their suggestions', () => {
  const linter = new Linter();
  const config = {
    languageOptions: { ecmaVersion: 2022, sourceType: 'module' },
    plugins: { 'rhythmguard-tailwind': eslintPlugin },
    rules: { 'rhythmguard-tailwind/tailwind-class-use-scale': ['error', { fixOffScale: 'nearest', scale: SCALE }] },
  };
  const code = "cn('p-[0.6em] p-[0.7rem]');";
  assert.equal(linter.verifyAndFix(code, config).output, "cn('p-[0.6em] p-3');");
  assert.deepEqual(linter.verify(code, config)[0].suggestions.map(({ fix }) => fix.text), ['p-[0.5em]', 'p-[0.75em]']);
});
