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
// What ends or opens text in code: comments, '' and "" strings and regex literals whole, then backticks and braces.
const CODE_TOKEN = /\/\/[^\n]*|\/\*[\s\S]*?\*\/|"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'|(?<=(?:^|[=(,:[!&|?{;]|=>|\breturn)[ \t]*)\/(?:\\.|\[(?:\\.|[^\]\\\n])*\]|[^/\\\n[])+\/|[`{}]/gm;
const TEMPLATE_TOKEN = /\\[\s\S]|\$\{|`/g;
const EMOTION_PRAGMA = /@jsxImportSource\s+@emotion\/react\b/;
const STYLE_BLOCK = /<style(?:\s[^>]*)?>/;
const STYLED_JSX = /<style\s+(?:global\s+)?jsx\b/;
const COMPONENT_EXTENSIONS = new Set(['.vue', '.svelte', '.astro']);

/** A default or namespace import is the styling API itself; named imports count when one of them writes styles. */
function writesStyles(clause) {
  return !clause.startsWith('{') || STYLE_EXPORT.test(clause.replace(/\btype\s+\w+(?:\s+as\s+\w+)?/g, ''));
}

/**
 * The `[start, end]` ranges that are text, not code: comments, strings, regex
 * literals and the text of template literals, but not their `${}` expressions.
 * A template literal can hold a code sample with a line that starts like an
 * import. One that never closes is no range, so it hides nothing after it.
 */
function textRanges(source) {
  const ranges = [];
  // Open braces in each `${}` around the current position, innermost last.
  const depths = [];
  let index = 0;
  let textStart = -1;
  for (;;) {
    const pattern = textStart === -1 ? CODE_TOKEN : TEMPLATE_TOKEN;
    pattern.lastIndex = index;
    const match = pattern.exec(source);
    if (!match) {
      return ranges;
    }
    const [token] = match;
    index = pattern.lastIndex;
    if (textStart !== -1) {
      if (token === '`' || token === '${') {
        ranges.push([textStart, match.index]);
        textStart = -1;
      }
      if (token === '${') {
        depths.push(0);
      }
    } else if (token === '`') {
      textStart = index;
    } else if (token === '{' || token === '}') {
      const depth = depths.pop();
      if (depth === 0 && token === '}') {
        textStart = index;
      } else if (depth !== undefined) {
        depths.push(token === '{' ? depth + 1 : depth - 1);
      }
    } else {
      ranges.push([match.index, index]);
    }
  }
}

/** Where a template file keeps styles the audit does not read, or null. */
function unreadStyleSource(filePath, source) {
  if (COMPONENT_EXTENSIONS.has(path.extname(filePath)) && STYLE_BLOCK.test(source)) {
    return '<style> blocks';
  }
  // Most files import no CSS-in-JS and need no ranges.
  let ranges = null;
  const inText = (offset) => {
    ranges = ranges || textRanges(source);
    return ranges.some(([start, end]) => start <= offset && offset < end);
  };
  for (const pattern of [IMPORT, REQUIRE]) {
    for (const match of source.matchAll(pattern)) {
      const [statement, clause, specifier] = match;
      if (CSS_IN_JS.has(specifier) && writesStyles(clause) && !inText(match.index + statement.search(/\w/))) {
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
