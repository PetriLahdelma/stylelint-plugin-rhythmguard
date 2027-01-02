'use strict';

const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');

const { unreadStyleSource } = require('../../src/audit/scan/unread-styles');

const cliPath = path.join(__dirname, '..', '..', 'src', 'cli', 'index.js');

function project(files) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'rhythmguard-unread-'));
  fs.writeFileSync(path.join(root, 'package.json'), '{}');
  for (const [file, content] of Object.entries(files)) {
    fs.writeFileSync(path.join(root, file), content);
  }
  return root;
}

function run(cwd, ...args) {
  const result = spawnSync(process.execPath, [cliPath, ...args], { cwd, encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  return result.stdout;
}

const STYLED = "import styled from 'styled-components';\nexport const Box = styled.div`padding: 13px;`;\n";

test('unreadStyleSource names where a template file keeps its styles', () => {
  const cases = [
    ['a.tsx', "import styled, { css } from \"styled-components\";", 'styled-components'],
    ['a.ts', "import {\n  css,\n  useTheme,\n} from '@emotion/react';", 'Emotion'],
    ['a.js', "const styled = require('styled-components');", 'styled-components'],
    ['a.ts', "import * as stylex from '@stylexjs/stylex';", 'StyleX'],
    ['a.css.ts', "import { style } from '@vanilla-extract/css';", 'vanilla-extract'],
    ['a.jsx', '/** @jsxImportSource @emotion/react */', 'Emotion'],
    ['a.jsx', '<style jsx>{`a { margin: 13px }`}</style>', 'styled-jsx'],
    ['a.vue', '<style scoped lang="scss">a { margin: 13px }</style>', '<style> blocks'],
    // Reading the theme, types and other packages write no styles.
    ['a.tsx', "import { useTheme, ThemeProvider } from 'styled-components';", null],
    ['a.tsx', "import type { CSSProp } from 'styled-components';", null],
    ['a.tsx', "import React from 'react';\nimport { css } from './styles';", null],
    ['a.vue', "<script>\nimport { css } from '@emotion/css'\n</script>", 'Emotion'],
    ['a.ts', "import { type css } from '@emotion/react';", null],
    ['a.ts', "import { type Theme, css } from '@emotion/react';", 'Emotion'],
    ['a.ts', "// import styled from 'styled-components';", null],
    // Nor does a code sample or a comment that holds an import.
    ['a.js', "export const sample = `\nimport styled from 'styled-components';\nconst A = styled.div\\`margin: 13px\\`;\n`;", null],
    ['a.js', "const sample = `\nconst styled = require('styled-components');\n`;", null],
    ['a.js', "/*\nimport styled from 'styled-components';\n*/", null],
    ['a.js', "const sample = `\nimport styled from 'styled-components';\n`;\nimport { css } from '@emotion/css';", 'Emotion'],
    ['a.js', "// don't use `\nimport styled from 'styled-components';\nconst A = styled.p`a`;", 'styled-components'],
    // The code in ${} is code, and a backtick in a regex opens no template literal.
    ['a.js', "const out = `${(() => {\nconst styled = require('styled-components');\nreturn styled.p`a`;\n})()}`;", 'styled-components'],
    ['a.js', "const out = `${[1].map((n) => { return `${n}`; })}\nimport styled from 'styled-components';\n`;", null],
    ['a.js', "const tick = /`/;\nimport styled from 'styled-components';\nconst A = styled.p`a`;", 'styled-components'],
    ['a.js', "const tick = () => /`/;\nimport styled from 'styled-components';\nconst A = styled.p`a`;", 'styled-components'],
    ['a.vue', '<template><p class="p-2" /></template>', null],
  ];
  for (const [file, source, expected] of cases) {
    assert.equal(unreadStyleSource(file, source), expected, `${file}: ${source}`);
  }
});

test('the quickstart says a CSS-in-JS project was not checked, instead of 100% clean', () => {
  const out = run(project({ 'a.tsx': STYLED, 'b.ts': 'export const a = 1;\n' }));
  assert.match(out, /Not checked: this project's styles are where Rhythmguard does not read them\.\n\s+styled-components\s+1 file\n/);
  assert.doesNotMatch(out, /100%/);
  assert.doesNotMatch(out, /npx stylelint/, 'there is no stylesheet to lint');
});

test('the quickstart still prints token source warnings for a project it could not check', () => {
  const dir = project({ 'a.tsx': STYLED, '.rhythmguardrc.json': '{"audit":{"tokenSources":["missing.json"]}}' });
  assert.match(run(dir), /Not checked[\s\S]*! .*missing\.json/);
});

test('the quickstart points <style> blocks at postcss-html', () => {
  assert.match(run(project({ 'a.vue': '<style>a { margin: 13px }</style>' })), /postcss-html[\s\S]*FRAMEWORKS\.md/);
});

test('every audit format says cleanliness was not measured, and the JSON counts the files', () => {
  const dir = project({ 'a.tsx': STYLED });
  const text = run(dir, 'audit', '.');
  assert.match(text, /Styles not read\s+1 {2}\(files with styled-components/);
  assert.match(text, /Scale cleanliness\s+not measured/);
  assert.doesNotMatch(text, /rhythm is clean/);
  assert.match(run(dir, 'audit', '.', '--format', 'markdown'), /\| Scale cleanliness \| not measured \|/);
  assert.match(run(dir, 'audit', '.', '--format', 'html'), /<strong>not measured<\/strong>/);
  assert.match(run(dir, 'audit', '.', '--format', 'github'), /scale cleanliness not measured/);
  assert.equal(JSON.parse(run(dir, 'audit', '.', '--format', 'badge')).message, 'not measured');
  const json = JSON.parse(run(dir, 'audit', '.', '--format', 'json'));
  assert.deepEqual(json.scanned.unreadStyles, { files: 1, sources: { 'styled-components': 1 } });
});

test('with stylesheets beside the CSS-in-JS, the score stays and the unread files are named', () => {
  const dir = project({ 'a.tsx': STYLED, 'a.css': 'a { margin: 0; }\n' });
  const text = run(dir, 'audit', '.');
  assert.match(text, /100%/);
  assert.match(text, /No issues in the files the audit reads\. Styles in 1 more were not checked\./);
  assert.match(run(dir), /Styles not read 1 \(styled-components\)/);
});

test('a project without unread styles reports as before', () => {
  const dir = project({ 'a.css': 'a { margin: 0; }\n', 'b.tsx': 'export const A = () => <p className="p-2" />;\n' });
  assert.match(run(dir, 'audit', '.'), /rhythm is clean/);
  assert.equal(JSON.parse(run(dir, 'audit', '.', '--format', 'json')).scanned.unreadStyles, undefined);
});
