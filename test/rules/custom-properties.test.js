'use strict';

/**
 * `checkCustomProperties`: a scale property that reads a local custom property
 * (`--chip-gap: 6px; gap: var(--chip-gap)`) is checked against the value the
 * custom property holds, so moving a length into a variable is no longer a way
 * to leave the scale without a finding. The finding sits on the var() and
 * names the declaration; nothing is rewritten.
 */
const assert = require('node:assert/strict');
const test = require('node:test');
const { lintCss } = require('../helpers/lint');

const SCALE = [0, 2, 4, 8, 12, 16, 24, 32, 40, 48, 64];
const useScale = (extra = {}) => ({
  'rhythmguard/use-scale': [true, { checkCustomProperties: true, scale: SCALE, ...extra }],
});
const texts = (result) => result.warnings.map((warning) => warning.text);

test('without checkCustomProperties, a value held in a custom property stays unchecked as before', async () => {
  const result = await lintCss({
    code: '.a { --gap: 6px; gap: var(--gap); }',
    rules: useScale({ checkCustomProperties: false }),
  });

  assert.deepEqual(result.invalidOptionWarnings, []);
  assert.deepEqual(texts(result), []);
});

test('an off-scale value in a custom property is reported where a scale property uses it', async () => {
  const code = '.a {\n  --gap: 6px;\n  gap: var(--gap);\n}';
  const result = await lintCss({ code, rules: useScale() });

  assert.deepEqual(result.invalidOptionWarnings, []);
  assert.deepEqual(texts(result), [
    'Unexpected off-scale value "6px". Use scale values (nearest: 4px or 8px). From --gap on line 2. (rhythmguard/use-scale)',
  ]);
  const [warning] = result.warnings;
  assert.equal(warning.line, 3);
  assert.equal(warning.column, 8);
  assert.equal(warning.endColumn, 18);
});

test('an on-scale value, and a value used only by a property outside the checked groups, pass', async () => {
  const result = await lintCss({
    code: '.a { --gap: 8px; gap: var(--gap); } .b { --w: 6px; width: var(--w); }',
    rules: useScale(),
  });

  assert.deepEqual(texts(result), []);
});

test('the scale is the using property\'s: the same variable in font-size is checked against the typography scale', async () => {
  const result = await lintCss({
    code: '.a { --step: 15px; padding: var(--step); font-size: var(--step); }',
    rules: useScale({ propertyGroups: ['spacing', 'typography'], scales: { typography: [12, 14, 16, 20] } }),
  });

  assert.deepEqual(texts(result), [
    'Unexpected off-scale value "15px". Use scale values (nearest: 12px or 16px). From --step on line 1. (rhythmguard/use-scale)',
    'Unexpected off-scale value "15px". Use typography scale values (nearest: 14px or 16px). From --step on line 1. (rhythmguard/use-scale)',
  ]);
});

test('a declaration in the using rule wins over the others in the file', async () => {
  const own = await lintCss({
    code: '.a { --gap: 6px; } .b { --gap: 8px; gap: var(--gap); }',
    rules: useScale(),
  });
  assert.deepEqual(texts(own), []);

  const nested = await lintCss({
    code: '.a { --gap: 10px; & .b { gap: var(--gap); } } .c { --gap: 8px; }',
    rules: useScale(),
  });
  assert.deepEqual(texts(nested), [
    'Unexpected off-scale value "10px". Use scale values (nearest: 8px or 12px). From --gap on line 1. (rhythmguard/use-scale)',
  ]);
});

test('with no declaration in the using rule or around it, every distinct value declared in the file is checked', async () => {
  const result = await lintCss({
    code: ':root { --gap: 6px; }\n.dense { --gap: 10px; }\n.wide { --gap: 6px; }\n.c { gap: var(--gap); }',
    rules: useScale(),
  });

  assert.deepEqual(texts(result), [
    'Unexpected off-scale value "6px". Use scale values (nearest: 4px or 8px). From --gap on line 1. (rhythmguard/use-scale)',
    'Unexpected off-scale value "10px". Use scale values (nearest: 8px or 12px). From --gap on line 2. (rhythmguard/use-scale)',
  ]);
});

test('a chain of custom properties is followed to its value, and the message names the chain', async () => {
  const result = await lintCss({
    code: ':root {\n  --base: 6px;\n  --gap: var(--base);\n}\n.c { gap: var(--gap); }',
    rules: useScale(),
  });

  assert.deepEqual(texts(result), [
    'Unexpected off-scale value "6px". Use scale values (nearest: 4px or 8px). From --base on line 2, through --gap. (rhythmguard/use-scale)',
  ]);
});

test('each length of a list value is checked, and a cycle ends the walk without a finding', async () => {
  const list = await lintCss({
    code: '.a { --pad: 4px 6px; padding: var(--pad); }',
    rules: useScale(),
  });
  assert.deepEqual(texts(list), [
    'Unexpected off-scale value "6px". Use scale values (nearest: 4px or 8px). From --pad on line 1. (rhythmguard/use-scale)',
  ]);

  const cycle = await lintCss({
    code: '.a { --x: var(--y); --y: var(--x); gap: var(--x); }',
    rules: useScale(),
  });
  assert.deepEqual(texts(cycle), []);
});

test('tokens, undeclared names and fallbacks keep their behaviour', async () => {
  const result = await lintCss({
    code: '.a { --space-odd: 6px; --gap: 8px; gap: var(--space-odd); margin: var(--undeclared); padding: var(--gap, 10px); }',
    rules: useScale(),
  });

  // --space-odd matches tokenPattern: a token is checked where the scale is read, not here.
  // The fallback 10px is reported as it was before the option.
  assert.deepEqual(texts(result), [
    'Unexpected off-scale value "10px". Use scale values (nearest: 8px or 12px). (rhythmguard/use-scale)',
  ]);
});

test('math functions follow enforceInsideMathFunctions and checkMathBounds, in the custom property and at the use', async () => {
  const code = '.a { --gap: calc(6px * 1); --pad: clamp(6px, 2vi, 8px); --m: 6px; gap: var(--gap); padding: var(--pad); margin: calc(var(--m) * 2); }';

  const plain = await lintCss({ code, rules: useScale() });
  assert.deepEqual(texts(plain), []);

  const bounds = await lintCss({ code, rules: useScale({ checkMathBounds: true }) });
  assert.deepEqual(texts(bounds), [
    'Unexpected off-scale clamp() minimum "6px". Use scale values (nearest: 4px or 8px). From --pad on line 1. (rhythmguard/use-scale)',
  ]);

  const inside = await lintCss({ code, rules: useScale({ enforceInsideMathFunctions: true }) });
  assert.deepEqual(texts(inside), [
    'Unexpected off-scale value "6px". Use scale values (nearest: 4px or 8px). From --gap on line 1. (rhythmguard/use-scale)',
    'Unexpected off-scale value "6px". Use scale values (nearest: 4px or 8px). From --pad on line 1. (rhythmguard/use-scale)',
    'Unexpected off-scale value "6px". Use scale values (nearest: 4px or 8px). From --m on line 1. (rhythmguard/use-scale)',
  ]);
});

test('--fix leaves the custom property and the var() alone', async () => {
  const code = '.a { --gap: 6px; gap: var(--gap); padding: 7px; }';
  const result = await lintCss({ code, fix: true, rules: useScale() });

  assert.equal(result.code, '.a { --gap: 6px; gap: var(--gap); padding: 8px; }');
  assert.deepEqual(texts(result), [
    'Unexpected off-scale value "6px". Use scale values (nearest: 4px or 8px). From --gap on line 1. (rhythmguard/use-scale)',
  ]);
});

test('checkCustomProperties must be a boolean', async () => {
  const result = await lintCss({ code: '.a { padding: 8px; }', rules: useScale({ checkCustomProperties: 'yes' }) });

  assert.equal(result.invalidOptionWarnings.length, 1);
  assert.match(result.invalidOptionWarnings[0].text, /checkCustomProperties/);
});
