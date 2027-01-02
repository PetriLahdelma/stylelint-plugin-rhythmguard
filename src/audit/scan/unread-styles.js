'use strict';

/**
 * Template files that hold styles the audit does not read: CSS-in-JS and
 * component `<style>` blocks. They are counted, so a project whose styles all
 * live there is not reported as clean. Nothing in them is checked.
 */
const path = require('node:path');

const CSS_IN_JS = new Map([
  ['styled-components', 'styled-components'],
  ['styled-components/macro', 'styled-components'],
  ['@emotion/styled', 'Emotion'],
  ['@emotion/react', 'Emotion'],
  ['@emotion/css', 'Emotion'],
  ['@emotion/core', 'Emotion'],
  ['emotion', 'Emotion'],
  ['@linaria/core', 'Linaria'],
  ['@linaria/react', 'Linaria'],
  ['@vanilla-extract/css', 'vanilla-extract'],
  ['@vanilla-extract/recipes', 'vanilla-extract'],
  ['@stylexjs/stylex', 'StyleX'],
  ['@stitches/react', 'Stitches'],
  ['@griffel/react', 'Griffel'],
  ['@pigment-css/react', 'Pigment CSS'],
  ['@mui/material/styles', 'MUI styled'],
  ['@mui/system', 'MUI styled'],
  ['goober', 'goober'],
  ['react-jss', 'JSS'],
]);

// What a file imports to write styles, as opposed to `useTheme` or `ThemeProvider`.
const STYLE_EXPORT = /\b(?:styled|css|cx|createGlobalStyle|globalStyle|injectGlobal|Global|keyframes|style|styleVariants|recipe|create|makeStyles|createUseStyles)\b/;
// At the start of a statement, so a commented-out import does not count.
const IMPORT = /(?:^|[;>])[ \t]*import\s+(?!type\b)([^'";]+?)\s*\bfrom\s*['"]([^'"\n]+)['"]/gm;
const REQUIRE = /(?:^|[;>])[ \t]*(?:const|let|var)\s+([^=;]+?)\s*=\s*require\(\s*['"]([^'"\n]+)['"]\s*\)/gm;
// Comments and string literals, whole. A template literal or block comment can hold a line that starts like an import.
const TEXT = /\/\/[^\n]*|\/\*[\s\S]*?\*\/|"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'|`(?:\\[\s\S]|[^`\\])*`/g;
const EMOTION_PRAGMA = /@jsxImportSource\s+@emotion\/react\b/;
const STYLE_BLOCK = /<style(?:\s[^>]*)?>/;
const STYLED_JSX = /<style\s+(?:global\s+)?jsx\b/;
const COMPONENT_EXTENSIONS = new Set(['.vue', '.svelte', '.astro']);

/** A default or namespace import is the styling API itself; named imports count when one of them writes styles. */
function writesStyles(clause) {
  return !clause.startsWith('{') || STYLE_EXPORT.test(clause.replace(/\btype\s+\w+(?:\s+as\s+\w+)?/g, ''));
}

/** Whether `offset` is inside a comment or a string literal, such as a code sample in a template literal. */
function insideText(source, offset) {
  for (const match of source.matchAll(TEXT)) {
    if (match.index >= offset) {
      return false;
    }
    if (match.index + match[0].length > offset) {
      return true;
    }
  }
  return false;
}

/** Where a template file keeps styles the audit does not read, or null. */
function unreadStyleSource(filePath, source) {
  if (COMPONENT_EXTENSIONS.has(path.extname(filePath)) && STYLE_BLOCK.test(source)) {
    return '<style> blocks';
  }
  for (const pattern of [IMPORT, REQUIRE]) {
    for (const match of source.matchAll(pattern)) {
      const [statement, clause, specifier] = match;
      if (CSS_IN_JS.has(specifier) && writesStyles(clause) && !insideText(source, match.index + statement.search(/\w/))) {
        return CSS_IN_JS.get(specifier);
      }
    }
  }
  if (EMOTION_PRAGMA.test(source)) {
    return 'Emotion';
  }
  return STYLED_JSX.test(source) ? 'styled-jsx' : null;
}

/** `{ files, sources: { 'styled-components': 312 } }` over the template files. */
function collectUnreadStyles(templateFiles, readSource) {
  const counts = new Map();
  let files = 0;
  for (const filePath of templateFiles) {
    let source;
    try {
      source = readSource(filePath);
    } catch {
      // Unreadable since the scan (deleted, permissions): this pass reads only what it can.
      continue;
    }
    const kind = unreadStyleSource(filePath, source);
    if (kind) {
      files += 1;
      counts.set(kind, (counts.get(kind) || 0) + 1);
    }
  }
  return { files, sources: Object.fromEntries([...counts].sort((a, b) => b[1] - a[1])) };
}

module.exports = { collectUnreadStyles, unreadStyleSource };
