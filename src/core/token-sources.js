'use strict';

const fs = require('node:fs');
const path = require('node:path');

const { stripBom } = require('./json');
const {
  formatLength,
  parseLengthToken,
  toPx,
} = require('./length');

const VALID_TOKEN_SOURCE_FORMATS = new Set([
  'auto',
  'css',
  'flat-json',
  'style-dictionary',
  'dtcg',
]);

const VALID_TOKEN_KINDS = new Set([
  'spacing',
  'radius',
  'typography',
  'size',
  'motion',
  'all',
]);

const TOKEN_KIND_PATTERNS = Object.freeze({
  all: /^--/,
  radius: /^--radius-/,
  motion: /^--(?:motion|duration|delay|ease|easing)-/,
  size: /^--(?:size|width|height|container)-/,
  // Anchored or prefixed (--spacing-4, --lb-spacing-md, bare Tailwind v4 --spacing), never letter-/word-spacing.
  // CSS custom properties (--spacing-4, --lb-spacing-md, bare --spacing) and Sass
  // variables or map entries ($spacer, $spacers.3, $system-spacing.small.2).
  // Custom properties may carry a namespace (--lb-spacing-md, --mantine-spacing-xs, bare
  // --spacing) but never letter-/word-spacing. Sass names must start with the scale word
  // (an optional `system-` prefix allowed): $spacer, $spacers.3, $spacing-01, $system-spacing.
  // Component variables such as $dropdown-spacer or $card-spacer-y are not scale tokens.
  spacing: /^(?:\$(?:system-)?(?:space|spacing|spacer)s?(?:-|$|\.)|--(?:[\w-]*-)?(?<!letter-)(?<!word-)(?:space|spacing|spacer)(?:-|$))/,
  // Tailwind's --text-* and the --fs-* shorthand are font sizes, and tracking
  // tokens (--letter-spacing-*, --tw-word-spacing) are type, never spacing (issue #239).
  typography: /^--(?:(?:font|font-size|line-height|leading|tracking|typography|text|fs)-|(?:[\w-]*-)?(?:letter|word)-spacing(?:-|$))/,
});

/*
 * The second reading of a spacing token source, used only when the first, by
 * the names above, finds no length in it (tf-01). A file that resolved a scale
 * before resolves the same one; a file that gave nothing gets these chances:
 *
 * - names in any case, with a camelCase or digit boundary after the word:
 *   `--spacingXs` (the default @tokens-studio/sd-transforms output), `--Space-1`,
 *   `Space1` from Style Dictionary's json/flat;
 * - in JSON, a token typed as a dimension whatever its name: DTCG `$type:
 *   dimension` on the token or a group above it, or a Tokens Studio or Style
 *   Dictionary `type` of `spacing`, `sizing` or `dimension`. A typed token
 *   named for another kind (radius, font size, border width, breakpoint) is
 *   still left out.
 */
const RELAXED_SPACING_NAME = /^--(?:[\w-]*-)?(?<![Ll]etter-)(?<![Ww]ord-)(?<!LETTER-)(?<!WORD-)(?:[Ss]pac(?:e|ing|er)|SPAC(?:E|ING|ER))(?:-|$|(?=[A-Z0-9]))/;
const SPACING_TOKEN_TYPES = new Set(['dimension', 'spacing', 'sizing']);
const OTHER_KIND_NAME_SEGMENTS = new Set([
  'avatar', 'blur', 'border', 'breakpoint', 'breakpoints', 'container', 'corner', 'delay', 'duration', 'ease', 'easing',
  'elevation', 'font', 'fontsize', 'fs', 'height', 'icon', 'leading', 'letter', 'line', 'lineheight', 'motion', 'opacity',
  'outline', 'radii', 'radius', 'rounded', 'screen', 'screens', 'shadow', 'size', 'sizes', 'sizing', 'stroke', 'text',
  'tracking', 'typography', 'width', 'word', 'z',
]);

/** Whether a token's name says it belongs to another kind: `--radius-sm`, `--fontSize-200`, `--border-width-thin`. */
function isOtherKindName(token) {
  if (['typography', 'radius', 'motion', 'size'].some((kind) => TOKEN_KIND_PATTERNS[kind].test(token))) {
    return true;
  }
  return token
    .replace(/^--/, '')
    .replace(/([a-z0-9])([A-Z])/g, '$1-$2')
    .toLowerCase()
    .split(/[-_.\s]+/)
    .some((segment) => OTHER_KIND_NAME_SEGMENTS.has(segment));
}

function createRelaxedSpacingMatcher(matchesKind) {
  return (token) => matchesKind(token) || RELAXED_SPACING_NAME.test(token);
}

/** A token whose value is a length, so a scale can be built from it; a unitless ratio is not one. */
function isLengthToken(token) {
  const parsed = parseTokenValueLength(String(token.value));
  return Boolean(parsed) && !(parsed.unit === '' && parsed.number !== 0);
}

function isPlainObject(value) {
  return (
    value !== null &&
    typeof value === 'object' &&
    !Array.isArray(value)
  );
}

function normalizeTokenSourceFormat(format) {
  const normalized = String(format || 'auto').trim().toLowerCase();
  if (!VALID_TOKEN_SOURCE_FORMATS.has(normalized)) {
    throw new Error(`Invalid token source format "${format}". Expected auto, css, flat-json, style-dictionary, or dtcg.`);
  }

  return normalized;
}

function normalizeTokenKind(kind) {
  const normalized = String(kind || 'spacing').trim().toLowerCase();
  if (!VALID_TOKEN_KINDS.has(normalized)) {
    throw new Error(`Invalid token kind "${kind}". Expected spacing, radius, typography, size, motion, or all.`);
  }

  return normalized;
}

function createPatternMatcher(pattern, fallback) {
  try {
    const regex = new RegExp(pattern);
    return (token) => regex.test(token);
  } catch {
    // Unreachable for token sources, which are validated first; the kind matcher is the safe default.
    return fallback;
  }
}

function createTokenKindMatcher(kind) {
  const normalizedKind = normalizeTokenKind(kind);
  const pattern = TOKEN_KIND_PATTERNS[normalizedKind] || TOKEN_KIND_PATTERNS.spacing;

  return (token) => pattern.test(token);
}

/**
 * Why a source that parsed gave nothing: what was looked for, and for spacing
 * the naming rule a design-tool export most often misses (issue #163).
 */
function emptySourceWarning(source, format, tokenKind) {
  const prefix = `Token source ${source.displayPath} (${format}) yielded no`;
  if (source.tokenPattern) {
    return `${prefix} tokens matching tokenPattern "${source.tokenPattern}".`;
  }
  if (tokenKind === 'all') {
    return `${prefix} tokens.`;
  }
  if (tokenKind === 'spacing') {
    return `${prefix} spacing tokens; spacing tokens are read by name (space, spacing or spacer, in any case) or, in JSON, by a dimension type, so set a tokenPattern on this source if its tokens are named and typed otherwise.`;
  }
  return `${prefix} ${tokenKind} tokens.`;
}

/** Why a token value is not a length, for the warning that names a few (tf-02). */
function whyNotALength(value) {
  const text = String(value).trim();
  if (/^\{[^}]+\}$/.test(text)) return 'an alias to a token outside this file';
  if (/\{[^}]+\}/.test(text)) return 'arithmetic over aliases';
  if (/var\(/i.test(text)) return 'a var() chain';
  if (/^-?\d*\.?\d+$/.test(text)) return 'a unitless number';
  return 'not a length';
}

/**
 * A source whose tokens parse but none of which is a length: aliases into
 * another file, var() chains, unitless values. It counted its tokens and fell
 * back silently before (tf-02); this names the count, three examples and why.
 */
function noLengthWarning(source, format, tokens, kind) {
  const examples = tokens.slice(0, 3).map((token) => `${token.token}: ${String(token.value).trim()} (${whyNotALength(token.value)})`);
  return `Token source ${source.displayPath} (${format}): ${tokens.length} ${kind} token${tokens.length === 1 ? '' : 's'} found, none carries a length: ${examples.join('; ')}${tokens.length > 3 ? '; ...' : ''}. Add the file the aliases point to, or use values with a unit.`;
}

/**
 * Read token sources into definitions, with one report per source. With
 * `warnWhenEmpty`, a source that parses but yields no token of the kind read
 * gets a warning too; the audit and `rhythmguard doctor` ask for that for the
 * token sources a project configures.
 */
function parseTokenSources({
  baseFontSize = 16,
  sources = [],
  tokenKind = 'spacing',
  warnWhenEmpty = false,
} = {}) {
  const definitions = new Map();
  const sourceReports = [];
  const warnings = [];
  const matchesKind = createTokenKindMatcher(tokenKind);
  const kind = normalizeTokenKind(tokenKind);
  // Every source is read once more up front, so a `{size.4}` alias or a `var(--size-4)`
  // chain resolves into another configured source (a primitives file under a
  // semantic one), not only into its own file.
  const shared = readSharedSources(sources);
  const emptyWarnings = [];

  for (const [index, source] of sources.entries()) {
    const normalizedSource = normalizeTokenSource(source);
    const entry = shared[index];
    const sourceReport = {
      file: formatPath(normalizedSource.resolvedPath),
      format: normalizedSource.format,
      requestedFormat: normalizedSource.requestedFormat,
      tokenCount: 0,
      warnings: [],
    };

    if (!fs.existsSync(normalizedSource.resolvedPath)) {
      const warning = `Token source not found: ${normalizedSource.displayPath}`;
      sourceReport.warnings.push(warning);
      warnings.push(warning);
      sourceReports.push(sourceReport);
      continue;
    }

    const { text } = entry;
    if (entry.readError) {
      const warning = `Unable to read token source ${normalizedSource.displayPath}: ${entry.readError.message}`;
      sourceReport.warnings.push(warning);
      warnings.push(warning);
      sourceReports.push(sourceReport);
      continue;
    }

    // An invalid tokenPattern on a source used to fall back to the name rule in silence (cq-05).
    let validPattern = Boolean(normalizedSource.tokenPattern);
    if (validPattern) {
      try {
        new RegExp(normalizedSource.tokenPattern);
      } catch (error) {
        validPattern = false;
        const warning = `Token source ${normalizedSource.displayPath}: tokenPattern "${normalizedSource.tokenPattern}" is not a valid regular expression (${error.message}); its tokens are read by name instead.`;
        sourceReport.warnings.push(warning);
        warnings.push(warning);
      }
    }
    const matchesSource = validPattern
      ? createPatternMatcher(normalizedSource.tokenPattern, matchesKind)
      : matchesKind;
    let read;
    try {
      if (entry.parseError) throw entry.parseError;
      const document = normalizedSource.format === 'css' ? null : entry.document;
      if (document !== null) {
        sourceReport.format = normalizedSource.requestedFormat === 'auto'
          ? detectJsonTokenFormat(document)
          : normalizedSource.format;
      }
      const readWith = (selection) => readSourceTokens(normalizedSource, text, document, selection, shared);
      read = readWith({ matchesKind: matchesSource, selectedBy: validPattern ? 'tokenPattern' : 'name' });
      // Names first; a source with no spacing length by name is read again by
      // the wider rule (any case, camelCase, `$type`). See RELAXED_SPACING_NAME.
      if (kind === 'spacing' && !validPattern && !read.tokens.some(isLengthToken)) {
        const relaxed = readWith({ matchesKind: createRelaxedSpacingMatcher(matchesKind), selectByType: true, selectedBy: 'name' });
        if (relaxed.tokens.some(isLengthToken)) {
          read = relaxed;
        }
      }
    } catch (err) {
      const warning = `Unable to parse token source ${normalizedSource.displayPath}: ${err.message}`;
      sourceReport.warnings.push(warning);
      warnings.push(warning);
      sourceReports.push(sourceReport);
      continue;
    }

    const { deprecated, skipped, tokens } = read;
    sourceReport.selectedBy = read.selectedBy;
    if (deprecated.length > 0) {
      // DTCG `$deprecated` tokens: on the scale in 3.x, never written by a fix (tf-11).
      sourceReport.deprecated = deprecated;
    }

    if (skipped.length > 0) {
      const warning = `Token source ${normalizedSource.displayPath}: skipped ${skipped.join(', ')}.`;
      sourceReport.warnings.push(warning);
      warnings.push(warning);
    }

    if (warnWhenEmpty && tokens.length === 0) {
      const warning = emptySourceWarning(normalizedSource, sourceReport.format, kind);
      sourceReport.warnings.push(warning);
      warnings.push(warning);
      emptyWarnings.push({ report: sourceReport, resolvedPath: normalizedSource.resolvedPath, warning });
    }

    // Tokens but no length: always a warning, since the scale falls back (tf-02).
    if (kind === 'spacing' && tokens.length > 0 && !tokens.some(isLengthToken)) {
      const warning = noLengthWarning(normalizedSource, sourceReport.format, tokens, kind);
      sourceReport.warnings.push(warning);
      warnings.push(warning);
    }

    for (const token of tokens) {
      addDefinition(definitions, {
        baseFontSize,
        file: sourceReport.file,
        // `:root` and `@theme` declarations are the scale; a `.chip` variable is a
        // component parameter and stays out of it, as in the linted stylesheet (issue #258).
        scope: token.scope || 'root',
        conditions: token.conditions || [],
        deprecated: token.deprecated === true,
        source: sourceReport.file,
        token: token.token,
        value: token.value,
      });
    }

    sourceReport.tokenCount = tokens.length;
    sourceReports.push(sourceReport);
  }

  // A source with no token of the kind that another source resolves through (a
  // primitives file under a semantic one) is not empty: it is where their values
  // come from. Known only once every source is read.
  for (const { report, resolvedPath, warning } of emptyWarnings) {
    const entry = shared.find((item) => item.resolvedPath === resolvedPath);
    if (entry && entry.referenced) {
      report.referenced = true;
      report.warnings.splice(report.warnings.indexOf(warning), 1);
      warnings.splice(warnings.indexOf(warning), 1);
    }
  }

  return {
    definitions,
    sources: sourceReports,
    warnings,
  };
}

/**
 * Every source read and parsed once, up front, so values resolve across
 * sources: a JSON source's document, a stylesheet's root-scope custom
 * properties. The main pass in parseTokenSources reads the same entries and
 * reports a read or parse error held here. `referenced` turns true when
 * another source resolves a value through this one.
 */
function readSharedSources(sources) {
  const shared = [];
  for (const source of sources) {
    const normalized = normalizeTokenSource(source);
    const entry = { referenced: false, resolvedPath: normalized.resolvedPath };
    shared.push(entry);
    if (!fs.existsSync(normalized.resolvedPath)) continue;
    try {
      entry.text = stripBom(fs.readFileSync(normalized.resolvedPath, 'utf8'));
    } catch (error) {
      entry.readError = error;
      continue;
    }
    if (normalized.format === 'css') {
      entry.variables = rootVariables(entry.text, hasLineComments(normalized.resolvedPath));
      continue;
    }
    try {
      entry.document = JSON.parse(entry.text);
    } catch (error) {
      entry.parseError = error;
    }
  }
  return shared;
}

/**
 * The custom properties a stylesheet declares for the whole page (`:root`,
 * `html`, `@theme`), by name: the declaration outside any condition, else the
 * first. What a `var()` chain in a token source resolves through.
 */
function rootVariables(text, lineComments) {
  const variables = new Map();
  for (const declaration of customPropertyDeclarations(text, { lineComments })) {
    if (declaration.scope !== 'root') continue;
    const unconditioned = declaration.conditions.length === 0;
    if (!variables.has(declaration.token) || (unconditioned && !variables.get(declaration.token).unconditioned)) {
      variables.set(declaration.token, { unconditioned, value: declaration.value });
    }
  }
  return variables;
}

const VAR_CALL = /^var\(\s*(--[\w-]+)\s*(?:,\s*([\s\S]*))?\)$/i;
const MAX_VAR_DEPTH = 32;

/**
 * A value that is one whole `var(--name)` (or `var(--name, fallback)`),
 * followed through `lookup` to the value it ends on. A name nothing declares
 * falls to its fallback; a cycle, a missing name with no fallback, and
 * anything that is not a whole `var()` (a `calc()` over one) keep the text as
 * written, which reads as a non-length.
 */
function resolveVarChain(value, lookup, seen = new Set()) {
  const match = String(value).trim().match(VAR_CALL);
  if (!match || seen.size >= MAX_VAR_DEPTH) {
    return value;
  }
  const [, name, fallback] = match;
  if (seen.has(name)) {
    return value;
  }
  const next = lookup(name);
  if (next === undefined) {
    return fallback === undefined ? value : resolveVarChain(fallback.trim(), lookup, seen);
  }
  seen.add(name);
  const resolved = resolveVarChain(next, lookup, seen);
  seen.delete(name);
  return resolved;
}

/**
 * One reading of a parsed source: the tokens `selection` picks, the tokens it
 * skipped with why, the deprecated tokens it left out, and how the tokens were
 * chosen (`selectedBy`): `tokenPattern`, `name`, or `type` when at least one
 * token was taken for its `$type` alone.
 */
function readSourceTokens(source, text, document, selection, shared = []) {
  const skipped = [];
  const deprecated = [];
  const others = shared.filter((entry) => entry.resolvedPath !== source.resolvedPath);
  const tokens = document === null
    ? collectCssTokens(text, selection.matchesKind, {
      lineComments: hasLineComments(source.resolvedPath),
      otherVariables: others.filter((entry) => entry.variables),
    })
    : collectJsonTokens(document, selection, {
      onDeprecated: (token) => deprecated.push(token),
      onSkip: (token, reason) => skipped.push(`${token} (${reason})`),
      otherDocuments: others.filter((entry) => entry.document),
    });
  return {
    deprecated: Array.from(new Set(deprecated)).sort(),
    selectedBy: tokens.some((token) => token.selectedBy === 'type') ? 'type' : selection.selectedBy,
    skipped,
    tokens,
  };
}

function normalizeTokenSource(source) {
  if (!isPlainObject(source)) {
    throw new Error('Token source entries must be strings or objects with a path.');
  }

  const sourcePath = source.path || source.file;
  if (typeof sourcePath !== 'string' || sourcePath.trim().length === 0) {
    throw new Error('Token source entries must include a non-empty path.');
  }

  const baseDir = source.baseDir || process.cwd();
  const requestedFormat = normalizeTokenSourceFormat(source.format || 'auto');
  const resolvedPath = path.resolve(baseDir, sourcePath);

  return {
    displayPath: sourcePath,
    format: requestedFormat === 'auto' ? detectSourceFormat(resolvedPath) : requestedFormat,
    requestedFormat,
    resolvedPath,
    // Optional per-source override for packages that name spacing tokens differently
    // (Primer's --base-size-*). Falls back to the kind matcher when absent.
    tokenPattern: typeof source.tokenPattern === 'string' && source.tokenPattern ? source.tokenPattern : null,
  };
}

function detectSourceFormat(filePath) {
  // .scss token files are read by the CSS collector too: custom properties plus Sass variables and maps.
  if (['.css', '.scss'].includes(path.extname(filePath).toLowerCase())) {
    return 'css';
  }

  return 'flat-json';
}

function detectJsonTokenFormat(parsed) {
  if (tokensStudioSets(parsed)) {
    return 'tokens-studio';
  }

  let hasDtcg = false;
  let hasStyleDictionary = false;

  function walk(value) {
    if (!isPlainObject(value)) {
      return;
    }

    if (Object.prototype.hasOwnProperty.call(value, '$value')) {
      hasDtcg = true;
    }

    if (Object.prototype.hasOwnProperty.call(value, 'value')) {
      hasStyleDictionary = true;
    }

    for (const child of Object.values(value)) {
      walk(child);
    }
  }

  walk(parsed);

  if (hasDtcg) {
    return 'dtcg';
  }

  if (hasStyleDictionary) {
    return 'style-dictionary';
  }

  return 'flat-json';
}

/**
 * Custom properties and Sass tokens in a stylesheet. `lineComments` says
 * whether `//` starts a comment: true for SCSS and Less, false for a plain
 * `.css` file (see hasLineComments).
 */
function collectCssTokens(source, matchesKind, { lineComments = true, otherVariables = [] } = {}) {
  const tokens = [];
  const own = rootVariables(source, lineComments);
  const lookup = (name) => {
    if (own.has(name)) return own.get(name).value;
    for (const entry of otherVariables) {
      if (entry.variables.has(name)) {
        entry.referenced = true;
        return entry.variables.get(name).value;
      }
    }
    return undefined;
  };
  for (const declaration of customPropertyDeclarations(source, { lineComments })) {
    if (matchesKind(declaration.token)) {
      // `--space-s: var(--size-4)`: the length the chain ends on, as the page computes it.
      tokens.push({ ...declaration, value: resolveVarChain(declaration.value, lookup) });
    }
  }
  for (const sassToken of collectScssTokens(source, matchesKind, { lineComments })) {
    tokens.push({ ...sassToken, scope: 'root' });
  }
  return tokens;
}

/** Plain CSS has no `//` comments; SCSS, Less and the other preprocessor syntaxes do. */
function hasLineComments(filePath) {
  return path.extname(String(filePath || '')).toLowerCase() !== '.css';
}

const ROOT_SELECTOR = /^(?::root|html|:host|:(?:where|is)\(\s*(?::root|html)\s*\))$/i;
// At-rules that only condition their contents; the enclosing selector still decides the scope.
const TRANSPARENT_AT_RULES = new Set(['media', 'supports', 'layer', 'container', 'scope', 'document']);
// Of those, the ones that apply their contents only some of the time. A token
// declared under one is undefined outside it, so a fix may write it only where
// the same condition holds (fix-02). `@layer` applies always.
const CONDITIONAL_AT_RULES = new Set(['media', 'supports', 'container', 'scope', 'document']);

/**
 * A conditional at-rule as a comparable key: `@media (min-width:768px)` and
 * `@media (min-width: 768px)` are one condition.
 */
function conditionKey(name, params) {
  const text = `${String(name).toLowerCase()} ${String(params || '')}`
    .replace(/\s+/g, ' ')
    .replace(/\s*([():,])\s*/g, '$1')
    .trim()
    .toLowerCase();
  return text;
}

/**
 * Whether `//` at `index` starts a line comment. Never in plain CSS, and never
 * right after `:` or `(`, so `https://` and an unquoted `url(//cdn...)` stay
 * values (issue #263).
 */
function startsLineComment(source, index, lineComments) {
  return lineComments
    && source[index] === '/'
    && source[index + 1] === '/'
    && !/[:(]/.test(source[index - 1] || '');
}

/** The index just past the string that opens at `index`, honouring backslash escapes. */
function skipString(source, index) {
  const quote = source[index];
  let end = index + 1;
  while (end < source.length && source[end] !== quote) end += source[end] === '\\' ? 2 : 1;
  return Math.min(end + 1, source.length);
}

/**
 * The text with comments removed and strings kept as written. A block comment
 * becomes a space so the tokens on either side stay apart; a line comment is
 * dropped up to its newline.
 */
function stripComments(text, { lineComments = true } = {}) {
  let output = '';
  let index = 0;
  while (index < text.length) {
    const char = text[index];
    if (char === '"' || char === "'") {
      const end = skipString(text, index);
      output += text.slice(index, end);
      index = end;
      continue;
    }
    if (char === '/' && text[index + 1] === '*') {
      const end = text.indexOf('*/', index + 2);
      output += ' ';
      index = end === -1 ? text.length : end + 2;
      continue;
    }
    if (startsLineComment(text, index, lineComments)) {
      const end = text.indexOf('\n', index);
      index = end === -1 ? text.length : end;
      continue;
    }
    output += char;
    index += 1;
  }
  return output;
}

/**
 * The value of a custom property declaration whose value starts at `start`:
 * the text up to the `;` that ends it (outside strings and parentheses) or up
 * to the brace that closes its block. Comments are dropped and a trailing
 * `!important` is removed, so `4px !important` and `4px` followed by a
 * comment are both `4px` (issue #269). Returns the value and where it ends.
 */
function readCustomPropertyValue(source, start, lineComments) {
  let value = '';
  let depth = 0;
  let index = start;
  while (index < source.length) {
    const char = source[index];
    if (char === '"' || char === "'") {
      const end = skipString(source, index);
      value += source.slice(index, end);
      index = end;
      continue;
    }
    if (char === '/' && source[index + 1] === '*') {
      const end = source.indexOf('*/', index + 2);
      value += ' ';
      index = end === -1 ? source.length : end + 2;
      continue;
    }
    if (startsLineComment(source, index, lineComments)) {
      const end = source.indexOf('\n', index);
      index = end === -1 ? source.length : end;
      continue;
    }
    if (char === '{' || char === '}' || (char === ';' && depth === 0)) {
      break;
    }
    if (char === '(') depth += 1;
    else if (char === ')') depth = Math.max(0, depth - 1);
    value += char;
    index += 1;
  }
  return { end: index, value: value.replace(/\s*!\s*important\s*$/i, '').trim() };
}

/** The scope of a declaration node: the AST-side twin of customPropertyDeclarations. */
function scopeOfNode(decl) {
  for (let node = decl.parent; node; node = node.parent) {
    if (node.type === 'rule') {
      return String(node.selector).split(',').every((selector) => ROOT_SELECTOR.test(selector.trim())) ? 'root' : 'component';
    }
    if (node.type === 'atrule') {
      const name = String(node.name).toLowerCase();
      if (name === 'theme') return 'root';
      if (!TRANSPARENT_AT_RULES.has(name)) return 'component';
    }
  }
  return 'root';
}

/** The conditional at-rules (`@media`, `@supports`, `@container`) a PostCSS node sits under, as condition keys. */
function conditionsOfNode(node) {
  const conditions = [];
  for (let parent = node.parent; parent; parent = parent.parent) {
    if (parent.type === 'atrule' && CONDITIONAL_AT_RULES.has(String(parent.name).toLowerCase())) {
      conditions.push(conditionKey(parent.name, parent.params));
    }
  }
  return conditions;
}

/** The conditional at-rules a declaration sits under, as condition keys. */
function conditionsOfBlockHeaders(headers) {
  const conditions = [];
  for (const header of headers) {
    const match = header.match(/^@([\w-]+)\s*(.*)$/);
    if (match && CONDITIONAL_AT_RULES.has(match[1].toLowerCase())) {
      conditions.push(conditionKey(match[1], match[2]));
    }
  }
  return conditions;
}

function scopeOfBlockHeaders(headers) {
  for (let index = headers.length - 1; index >= 0; index -= 1) {
    const header = headers[index];
    if (header.startsWith('@')) {
      const name = header.slice(1).match(/^[\w-]+/);
      if (name && name[0].toLowerCase() === 'theme') return 'root';
      if (name && TRANSPARENT_AT_RULES.has(name[0].toLowerCase())) continue;
      return 'component';
    }
    return header.split(',').every((selector) => ROOT_SELECTOR.test(selector.trim())) ? 'root' : 'component';
  }
  return 'root';
}

/**
 * Custom property declarations with the scope they are declared in: `root`
 * for `:root`, `html`, `:host` and `@theme` blocks (through conditional
 * at-rules), `component` for anything else. One pass over the source that
 * skips comments and strings, so a brace in a comment cannot shift the
 * scope; this is the text-side twin of scopeOfNode.
 */
function customPropertyDeclarations(source, { lineComments = true } = {}) {
  const declarations = [];
  const headers = [];
  let headerStart = 0;
  let index = 0;
  const length = source.length;

  while (index < length) {
    const char = source[index];
    const next = source[index + 1];

    if (char === '/' && next === '*') {
      const end = source.indexOf('*/', index + 2);
      index = end === -1 ? length : end + 2;
      continue;
    }
    if (startsLineComment(source, index, lineComments)) {
      const end = source.indexOf('\n', index);
      index = end === -1 ? length : end;
      continue;
    }
    if (char === '"' || char === "'") {
      index = skipString(source, index);
      continue;
    }
    if (char === '{') {
      if (source[index - 1] === '#') {
        const end = source.indexOf('}', index);
        index = end === -1 ? length : end + 1;
        continue;
      }
      headers.push(stripComments(source.slice(headerStart, index), { lineComments }).trim().replace(/\s+/g, ' '));
      headerStart = index + 1;
      index += 1;
      continue;
    }
    if (char === '}') {
      headers.pop();
      headerStart = index + 1;
      index += 1;
      continue;
    }
    if (char === ';') {
      headerStart = index + 1;
      index += 1;
      continue;
    }
    if (char === '-' && next === '-' && !/[\w-]/.test(source[index - 1] || '')) {
      const match = /^(--[\w-]+)\s*:/.exec(source.slice(index, index + 256));
      if (match) {
        const { end, value } = readCustomPropertyValue(source, index + match[0].length, lineComments);
        if (value) {
          declarations.push({ conditions: conditionsOfBlockHeaders(headers), scope: scopeOfBlockHeaders(headers), token: match[1], value });
        }
        index = end;
        continue;
      }
    }
    index += 1;
  }

  return declarations;
}

/**
 * Sass variables and maps as token sources. Handles `$spacer: 1rem`, maps such
 * as `$spacers: (1: $spacer * .25, ...)` including nested maps, variable
 * references, `* / + -` arithmetic, `math.div()` and `px-to-rem()`. Anything it cannot
 * evaluate (function calls, strings, keywords, interpolated keys, cycles) is
 * skipped rather than guessed. Token names are `$name` or `$name.key.path`.
 */
function collectScssTokens(source, matchesKind, { lineComments = true } = {}) {
  // Only top-level and `!global` declarations define the project's variables;
  // `$spacer: 2px` inside `.compact` is local to that block (issue #266).
  const declarations = parseScssDeclarations(source, { lineComments, topLevelOnly: true });
  const cache = new Map();

  const resolveVariable = (name, stack) => {
    if (cache.has(name)) {
      return cache.get(name);
    }
    if (stack.has(name) || !declarations.has(name)) {
      return null;
    }
    stack.add(name);
    const raw = declarations.get(name);
    const value = isScssMap(raw) ? null : evaluateScssExpression(raw, resolveVariable, stack);
    stack.delete(name);
    cache.set(name, value);
    return value;
  };

  const tokens = [];
  const push = (tokenName, value, force = false) => {
    if (!value || (!force && !matchesKind(tokenName))) {
      return;
    }
    const formatted = formatScssValue(value);
    // A unitless number is a multiplier or a map index, not a length. Zero is fine.
    if (/^-?\d*\.?\d+$/.test(formatted) && parseFloat(formatted) !== 0) {
      return;
    }
    tokens.push({ token: tokenName, value: formatted });
  };
  // Namespaced maps such as GOV.UK's $govuk-spacing-points are only accepted
  // for the spacing kind, and only when they hold a real ladder (issue #86).
  const spacingKind = matchesKind('$spacing-probe');
  // Scalars such as GitLab's $gl-spacing-scale-1..88 count the same way, per namespace (issue #167).
  const namespacedScales = spacingKind ? collectNamespacedSpacingScales(declarations, resolveVariable) : new Set();

  for (const [name, raw] of declarations) {
    const tokenName = `$${name}`;
    if (isScssMap(raw)) {
      if (!matchesKind(tokenName) && spacingKind && NAMESPACED_SPACING_MAP.test(tokenName)) {
        const entries = [];
        walkScssMap(raw, [tokenName], (pathName, expression) => {
          const value = evaluateScssExpression(expression, resolveVariable, new Set());
          if (value) {
            entries.push([pathName, value]);
          }
        });
        const distinct = new Set(entries.map(([, value]) => formatScssValue(value)).filter((value) => /^-?\d*\.?\d+(?:px|rem|em)$/.test(value) && parseFloat(value) !== 0));
        if (distinct.size >= MIN_NAMESPACED_MAP_LENGTHS) {
          for (const [pathName, value] of entries) {
            push(pathName, value, true);
          }
        }
        continue;
      }
      walkScssMap(raw, [tokenName], (pathName, expression) => {
        push(pathName, evaluateScssExpression(expression, resolveVariable, new Set()));
      });
      continue;
    }
    push(tokenName, resolveVariable(name, new Set()), namespacedScales.has(name));
  }

  return tokens;
}

/** The `<namespace>-spacing-scale-*` scalars whose namespace holds a real ladder. */
function collectNamespacedSpacingScales(declarations, resolveVariable) {
  const byNamespace = new Map();
  for (const [name, raw] of declarations) {
    const match = isScssMap(raw) ? null : name.match(NAMESPACED_SPACING_SCALE);
    const value = match ? resolveVariable(name, new Set()) : null;
    if (!value) continue;
    if (!byNamespace.has(match[1])) byNamespace.set(match[1], { lengths: new Set(), names: [] });
    const entry = byNamespace.get(match[1]);
    entry.names.push(name);
    const formatted = formatScssValue(value);
    if (/^-?\d*\.?\d+(?:px|rem|em)$/.test(formatted) && parseFloat(formatted) !== 0) entry.lengths.add(formatted);
  }
  const accepted = new Set();
  for (const { lengths, names } of byNamespace.values()) {
    if (lengths.size >= MIN_NAMESPACED_MAP_LENGTHS) names.forEach((name) => accepted.add(name));
  }
  return accepted;
}

/**
 * A variable resolver over a Sass source text, for evaluating declaration
 * values: same-file declarations first, then `fallback(name)` for a length
 * declared elsewhere (a scaleSources file, an installed package).
 */
function createScssVariableResolver(source, fallback = () => null) {
  const declarations = parseScssDeclarations(source || '');
  const cache = new Map();
  const resolveVariable = (name, stack) => {
    if (cache.has(name)) {
      return cache.get(name);
    }
    if (stack.has(name)) {
      return null;
    }
    let value;
    if (declarations.has(name)) {
      stack.add(name);
      const raw = declarations.get(name);
      value = isScssMap(raw) ? null : evaluateScssExpression(raw, resolveVariable, stack);
      stack.delete(name);
    } else {
      value = fallback(name);
    }
    cache.set(name, value);
    return value;
  };
  return resolveVariable;
}

/** `$<namespace>-spacing-points`, `$<ns>-space-scale`: one namespace segment before the anchor. */
const NAMESPACED_SPACING_MAP = /^\$[a-z0-9]+-(?:space|spacing|spacer)s?(?:-|$)/i;
const MIN_NAMESPACED_MAP_LENGTHS = 4;
/** `$gl-spacing-scale-1`, `$gl-spacing-scale-11-5`: one namespace segment, then a numbered step. Names here carry no `$`. */
const NAMESPACED_SPACING_SCALE = /^([a-z0-9]+)-spacing-scale-\d/i;

/**
 * The value of a Sass variable declaration starting at `start`: the text up to
 * the `;` outside parentheses and strings. With `stopAtBrace`, a `}` outside
 * parentheses also ends it (a last declaration without `;` in a block), and an
 * interpolation `#{...}` is kept whole.
 */
function readScssValue(text, start, stopAtBrace) {
  let depth = 0;
  let index = start;
  while (index < text.length) {
    const char = text[index];
    if (char === '"' || char === "'") {
      index = skipString(text, index);
      continue;
    }
    if (stopAtBrace && char === '#' && text[index + 1] === '{') {
      const end = text.indexOf('}', index + 2);
      index = end === -1 ? text.length : end + 1;
      continue;
    }
    if (char === '(') depth += 1;
    else if (char === ')') depth -= 1;
    else if (char === ';' && depth <= 0) break;
    else if (stopAtBrace && depth <= 0 && (char === '}' || char === '{')) break;
    index += 1;
  }
  return { end: index, value: text.slice(start, index) };
}

/**
 * The start of every top-level Sass variable declaration, plus those inside a
 * block that carry `!global`. Declarations in style rules, mixins, functions,
 * `@media` and control-flow blocks are local or conditional, and `$name:`
 * inside parentheses is a parameter or a `@use ... with (...)` setting, so
 * none of those count. Several declarations may share a line.
 */
function topLevelScssDeclarations(text) {
  const found = [];
  let braceDepth = 0;
  let parenDepth = 0;
  let statementStart = true;
  let index = 0;
  while (index < text.length) {
    const char = text[index];
    if (char === '"' || char === "'") {
      index = skipString(text, index);
      statementStart = false;
      continue;
    }
    if (char === '#' && text[index + 1] === '{') {
      const end = text.indexOf('}', index + 2);
      index = end === -1 ? text.length : end + 1;
      statementStart = false;
      continue;
    }
    if (char === '{' || char === '}') {
      braceDepth = Math.max(0, braceDepth + (char === '{' ? 1 : -1));
      parenDepth = 0;
      statementStart = true;
      index += 1;
      continue;
    }
    if (char === ';') {
      statementStart = parenDepth === 0;
      index += 1;
      continue;
    }
    if (/\s/.test(char)) {
      index += 1;
      continue;
    }
    if (char === '$' && statementStart && parenDepth === 0) {
      const match = /^\$([\w-]+)\s*:/.exec(text.slice(index, index + 256));
      if (match) {
        const { end, value } = readScssValue(text, index + match[0].length, true);
        if (braceDepth === 0 || /!global\b/.test(value)) {
          found.push({ name: match[1], value });
        }
        index = end;
        statementStart = false;
        continue;
      }
    }
    if (char === '(') parenDepth += 1;
    else if (char === ')') parenDepth = Math.max(0, parenDepth - 1);
    statementStart = false;
    index += 1;
  }
  return found;
}

/**
 * Every Sass variable declaration that starts a line, wherever it is. The
 * resolver for a linted stylesheet's own values reads these; token collection
 * reads topLevelScssDeclarations instead.
 */
function lineStartScssDeclarations(text) {
  const found = [];
  const startPattern = /(?:^|\n)[ \t]*\$([\w-]+)[ \t]*:/g;
  let match;
  while ((match = startPattern.exec(text)) !== null) {
    const { end, value } = readScssValue(text, match.index + match[0].length, false);
    found.push({ name: match[1], value });
    startPattern.lastIndex = end;
  }
  return found;
}

function parseScssDeclarations(source, { lineComments = true, topLevelOnly = false } = {}) {
  const text = stripComments(source, { lineComments });
  const declarations = new Map();

  for (const { name, value } of topLevelOnly ? topLevelScssDeclarations(text) : lineStartScssDeclarations(text)) {
    const isDefault = /!default\b/.test(value);
    const cleaned = value.replace(/!(default|global)\b/g, '').trim();
    // Sass semantics at the top level: `!default` assigns only when the variable is
    // still unset, a plain assignment always wins. Bootstrap v6 declares
    // `$spacers: () !default;` and then `$spacers: defaults((...), $spacers);`.
    if (cleaned && (!declarations.has(name) || !isDefault)) {
      declarations.set(name, cleaned);
    }
  }

  for (const [name, raw] of declarations) {
    const unwrapped = unwrapScssMapCall(raw, declarations);
    if (unwrapped) {
      declarations.set(name, unwrapped);
    }
  }

  return declarations;
}

/**
 * A map declared through a merge helper, read as the map it produces:
 * `defaults((...), $spacers)` (Bootstrap v6), `map.merge($a, (...))`,
 * `map-merge((...), (...))`. Map-literal arguments and variables that hold a
 * map are merged left to right with later keys winning, as Sass does; anything
 * else (an unset `!default` placeholder, an expression) contributes nothing.
 */
const SCSS_MAP_MERGE_CALL = /^(?:defaults|map\.merge|map-merge)\s*\(([\s\S]*)\)$/;

function unwrapScssMapCall(raw, declarations) {
  const match = raw.match(SCSS_MAP_MERGE_CALL);
  if (!match) {
    return null;
  }
  const entries = new Map();
  for (const argument of splitTopLevel(match[1], ',')) {
    const text = argument.trim();
    let mapLiteral = null;
    if (isScssMap(text)) {
      mapLiteral = text;
    } else if (/^\$[\w-]+$/.test(text)) {
      const referenced = declarations.get(text.slice(1));
      if (referenced && isScssMap(referenced)) {
        mapLiteral = referenced;
      }
    }
    if (!mapLiteral) {
      continue;
    }
    for (const entry of splitTopLevel(mapLiteral.slice(1, -1), ',')) {
      const pair = splitTopLevel(entry, ':');
      if (pair.length < 2) continue;
      entries.set(pair[0].trim(), pair.slice(1).join(':').trim());
    }
  }
  if (entries.size === 0) {
    return null;
  }
  return `(${[...entries].map(([key, expression]) => `${key}: ${expression}`).join(', ')})`;
}

function isScssMap(raw) {
  return raw.startsWith('(') && raw.endsWith(')') && /:/.test(raw);
}

function splitTopLevel(text, separator) {
  const parts = [];
  let depth = 0;
  let quote = null;
  let current = '';
  for (const char of text) {
    if (quote) {
      current += char;
      if (char === quote) quote = null;
      continue;
    }
    if (char === '"' || char === "'") quote = char;
    else if (char === '(') depth += 1;
    else if (char === ')') depth -= 1;
    if (char === separator && depth === 0) {
      parts.push(current);
      current = '';
      continue;
    }
    current += char;
  }
  if (current.trim()) parts.push(current);
  return parts;
}

// Real token maps nest two or three levels; generated or adversarial input can
// nest without bound. Past these limits the value is treated like any other
// expression the evaluator cannot handle: skipped, never guessed, never thrown.
const MAX_SCSS_MAP_DEPTH = 16;
const MAX_SCSS_EXPRESSION_DEPTH = 64;

function walkScssMap(raw, pathSegments, visit) {
  if (pathSegments.length > MAX_SCSS_MAP_DEPTH) {
    return;
  }
  const inner = raw.slice(1, -1);
  for (const entry of splitTopLevel(inner, ',')) {
    const pair = splitTopLevel(entry, ':');
    if (pair.length < 2) continue;
    const key = pair[0].trim().replace(/^["']|["']$/g, '');
    const expression = pair.slice(1).join(':').trim();
    if (!key || key.includes('#{')) continue;
    const nextPath = [...pathSegments, key];
    if (isScssMap(expression)) {
      walkScssMap(expression, nextPath, visit);
    } else {
      visit(nextPath.join('.'), expression);
    }
  }
}

const SCSS_TOKEN_PATTERN = /\s*(?:(-?(?:\d+\.?\d*|\.\d+)[a-zA-Z%]*)|(\$[\w-]+)|([a-zA-Z_][\w.-]*)\s*\(|([()*/+,-]))/y;

function tokenizeScssExpression(expression) {
  const tokens = [];
  let index = 0;
  while (index < expression.length) {
    SCSS_TOKEN_PATTERN.lastIndex = index;
    const match = SCSS_TOKEN_PATTERN.exec(expression);
    if (!match) {
      if (/\s/.test(expression[index])) {
        index += 1;
        continue;
      }
      return null;
    }
    const start = index + (match[0].length - match[0].trimStart().length);
    index = SCSS_TOKEN_PATTERN.lastIndex;
    const span = { end: index, start };
    if (match[1] !== undefined) tokens.push({ type: 'number', raw: match[1], ...span });
    else if (match[2] !== undefined) tokens.push({ type: 'var', name: match[2].slice(1), ...span });
    else if (match[3] !== undefined) tokens.push({ type: 'call', name: match[3], ...span });
    else tokens.push({ type: 'op', value: match[4], ...span });
  }
  return tokens;
}

/** A recursive-descent parser over Sass expression tokens; `parseExpression` consumes one arithmetic expression. */
function createScssParser(tokens, resolveVariable, stack) {
  let position = 0;
  const peek = () => tokens[position];
  const next = () => tokens[position++];

  const parseNumber = (raw) => {
    const parsed = parseLengthToken(raw);
    if (parsed) return { number: parsed.number, unit: parsed.unit };
    const numeric = Number(raw);
    return Number.isFinite(numeric) ? { number: numeric, unit: '' } : null;
  };

  const combine = (left, op, right) => {
    if (!left || !right) return null;
    if (op === '*') {
      if (left.unit && right.unit) return null;
      return { number: left.number * right.number, unit: left.unit || right.unit };
    }
    if (op === '/') {
      if (right.number === 0) return null;
      if (right.unit && right.unit !== left.unit) return null;
      return { number: left.number / right.number, unit: right.unit ? '' : left.unit };
    }
    const compatible = left.unit === right.unit || left.number === 0 || right.number === 0;
    if (!compatible) return null;
    return { number: op === '+' ? left.number + right.number : left.number - right.number, unit: left.unit || right.unit };
  };

  let depth = 0;
  const parsePrimary = () => {
    if (depth > MAX_SCSS_EXPRESSION_DEPTH) return null;
    depth += 1;
    try {
      return parsePrimaryInner();
    } finally {
      depth -= 1;
    }
  };

  const parsePrimaryInner = () => {
    const token = next();
    if (!token) return null;
    if (token.type === 'number') return parseNumber(token.raw);
    if (token.type === 'var') return resolveVariable(token.name, stack);
    if (token.type === 'op' && token.value === '-') {
      const value = parsePrimary();
      return value ? { number: -value.number, unit: value.unit } : null;
    }
    if (token.type === 'op' && token.value === '(') {
      const value = parseExpression();
      const closing = next();
      return closing && closing.type === 'op' && closing.value === ')' ? value : null;
    }
    if (token.type === 'call') {
      const args = [];
      let current = parseExpression();
      args.push(current);
      while (peek() && peek().type === 'op' && peek().value === ',') {
        next();
        args.push(parseExpression());
      }
      const closing = next();
      if (!closing || closing.type !== 'op' || closing.value !== ')') return null;
      if (token.name === 'math.div' && args.length === 2) return combine(args[0], '/', args[1]);
      // GitLab's $grid-size: px-to-rem(8px). One px length renders as that length; a second argument changes the base.
      if (token.name === 'px-to-rem' && args.length === 1 && args[0]?.unit === 'px') return args[0];
      return null;
    }
    return null;
  };

  const parseTerm = () => {
    let value = parsePrimary();
    while (peek() && peek().type === 'op' && (peek().value === '*' || peek().value === '/')) {
      const op = next().value;
      value = combine(value, op, parsePrimary());
    }
    return value;
  };

  const parseExpression = () => {
    let value = parseTerm();
    while (peek() && peek().type === 'op' && (peek().value === '+' || peek().value === '-')) {
      const op = next().value;
      value = combine(value, op, parseTerm());
    }
    return value;
  };

  return {
    get position() { return position; },
    parseExpression,
  };
}

function evaluateScssExpression(expression, resolveVariable, stack) {
  const tokens = tokenizeScssExpression(expression.trim());
  if (!tokens || tokens.length === 0) {
    return null;
  }
  const parser = createScssParser(tokens, resolveVariable, stack);
  const result = parser.parseExpression();
  return parser.position === tokens.length ? result : null;
}

/**
 * A space-separated Sass value (`$spacer * .3 $spacer`) as its evaluated terms,
 * each with the source text it came from, or null when any term cannot be
 * evaluated (an unknown variable, a keyword, a function the evaluator does not
 * know). A `-` between terms is read as subtraction, as Sass does.
 */
function evaluateScssValueList(value, resolveVariable, stack) {
  const tokens = tokenizeScssExpression(value);
  if (!tokens || tokens.length === 0) {
    return null;
  }
  const parser = createScssParser(tokens, resolveVariable, stack);
  const terms = [];
  while (parser.position < tokens.length) {
    const startToken = tokens[parser.position];
    const before = parser.position;
    const result = parser.parseExpression();
    if (!result || parser.position === before) {
      return null;
    }
    const endToken = tokens[parser.position - 1];
    terms.push({ ...result, end: endToken.end, start: startToken.start, text: value.slice(startToken.start, endToken.end) });
  }
  return terms;
}

function formatScssValue(value) {
  const rounded = Math.round(value.number * 1000) / 1000;
  if (rounded === 0) return '0';
  return `${rounded}${value.unit}`;
}

/**
 * Tokens in a DTCG, Style Dictionary, Tokens Studio or flat JSON file.
 * References (`{dimension.100}`, `{size.base.value}`) are resolved against the
 * whole file first, so a semantic alias over a primitive of another kind still
 * counts (issue #267). `selection.matchesKind` picks tokens by name and, with
 * `selection.selectByType`, a token typed as a dimension is picked whatever its
 * name (tf-01). `hooks.onSkip(token, reason)` hears about tokens of the
 * requested kind that were left out, such as a dimension in an unsupported
 * unit, and `hooks.onDeprecated(token)` about DTCG `$deprecated` ones (tf-11).
 */
function collectJsonTokens(parsed, selection, hooks = {}) {
  if (!isPlainObject(parsed)) {
    return [];
  }

  const tokens = [];
  const otherDocuments = hooks.otherDocuments || [];
  const context = {
    matchesKind: selection.matchesKind,
    onDeprecated: hooks.onDeprecated || (() => {}),
    onSkip: hooks.onSkip || (() => {}),
    root: withOtherDocuments(parsed, otherDocuments),
    selectByType: Boolean(selection.selectByType),
  };
  const studio = tokensStudioSets(parsed);
  if (!studio) {
    walkJsonTokenGroup(parsed, [], tokens, context);
    return tokens;
  }

  // Tokens Studio (tf-08): each set is read without its set name, as
  // sd-transforms names them, and references resolve across the sets in
  // `tokenSetOrder`, a later set overriding an earlier one.
  const seen = new Set();
  for (const name of studio.sets) {
    const setTokens = [];
    walkJsonTokenGroup(parsed[name], [], setTokens, { ...context, root: withOtherDocuments(studio.root, otherDocuments), setName: name, studio: true });
    for (const token of setTokens) {
      const key = `${token.token}\n${token.value}`;
      if (!seen.has(key)) {
        seen.add(key);
        tokens.push(token);
      }
    }
  }
  return tokens;
}

function walkJsonTokenGroup(group, segments, tokens, context, inherited = { deprecated: undefined, type: null }) {
  for (const [key, value] of Object.entries(group)) {
    // DTCG 2025.10 `$root`: the group's own token, named for the group (`space.$root` is `--space`).
    if (key === '$root' && isPlainObject(value) && segments.length > 0) {
      readJsonToken(value, segments, null, tokens, context, inherited);
      continue;
    }

    if (isMetadataKey(key)) {
      continue;
    }

    if (typeof value === 'string' || typeof value === 'number') {
      const tokenEntry = tokenFromPrimitive(key, value, segments);
      if (tokenEntry && context.matchesKind(tokenEntry.token)) {
        tokens.push(tokenEntry);
      }
      continue;
    }

    if (!isPlainObject(value)) {
      continue;
    }

    if (readJsonToken(value, [...segments, key], key.startsWith('--') ? key : null, tokens, context, inherited)) {
      continue;
    }

    walkJsonTokenGroup(value, [...segments, key], tokens, context, inheritedFrom(value, inherited));
  }
}

/** What a node passes down: DTCG `$type` and `$deprecated` apply to the node and, on a group, to every token below it. */
function inheritedFrom(node, inherited) {
  return {
    deprecated: Object.prototype.hasOwnProperty.call(node, '$deprecated') ? node.$deprecated : inherited.deprecated,
    type: typeof node.$type === 'string' ? node.$type : inherited.type,
  };
}

/** DTCG `$deprecated`: `true` or an explanation string; `false` undoes a group's. */
function isDeprecated(value) {
  return value === true || typeof value === 'string';
}

/**
 * Read `node` as one token named by `segments` (or `explicitName`), when it is
 * a token. Returns false for a group, so the caller walks into it.
 */
function readJsonToken(node, segments, explicitName, tokens, context, inherited) {
  const own = inheritedFrom(node, inherited);
  const leaf = leafTokenValue(node, context.root, own.type);
  if (leaf === null) {
    return false;
  }

  const selection = tokenSelection(explicitName || toCustomProperty(segments), segments, node, own, context);
  if (!selection) {
    return true;
  }
  const { selectedBy, token } = selection;
  // A DTCG `$deprecated` token is named in provenance and never written by a
  // fix; in 3.x its value stays on the scale so no finding is added (tf-11).
  // It leaves the scale in 4.0.
  const deprecated = isDeprecated(own.deprecated);
  if (deprecated) {
    context.onDeprecated(token);
  }

  const value = context.studio && leaf.value !== null
    ? tokensStudioValue(leaf.value, context.root, tokenTypeOf(node, own))
    : leaf.value;
  if (value !== null) {
    tokens.push({ ...(deprecated ? { deprecated } : {}), ...(selectedBy === 'type' ? { selectedBy } : {}), token, value });
  } else if (leaf.skipped) {
    context.onSkip(token, leaf.skipped);
  }
  return true;
}

/** The type a token declares: DTCG `$type` (its own or a group's), else a Tokens Studio or Style Dictionary `type`. */
function tokenTypeOf(node, own) {
  const type = own.type || (typeof node.type === 'string' ? node.type : null);
  return type ? type.trim().toLowerCase() : null;
}

/** Whether a token is read, and why (`name` or `type`), with the name it is read under; null when it is not. */
function tokenSelection(token, segments, node, own, context) {
  if (context.matchesKind(token)) {
    return { selectedBy: 'name', token };
  }
  // Before 3.20 a Tokens Studio token was named with its set; a set called `spacing` still gives `--spacing-*` tokens.
  const legacyName = context.setName ? toCustomProperty([context.setName, ...segments]) : null;
  if (legacyName && context.matchesKind(legacyName)) {
    return { selectedBy: 'name', token: legacyName };
  }
  if (context.selectByType && SPACING_TOKEN_TYPES.has(tokenTypeOf(node, own)) && !isOtherKindName(token)) {
    return { selectedBy: 'type', token };
  }
  return null;
}

/**
 * Tokens Studio's shape: sets at the top level, ordered by
 * `$metadata.tokenSetOrder`, with `$themes` naming which sets a theme enables.
 * Returns the sets to read, in order, and the merged tree references resolve
 * against; null when the file is not a Tokens Studio export.
 *
 * Every set in `tokenSetOrder` is read, as every set was read before, so the
 * scale stays the union of the sets; without an order, the sets the first
 * theme enables are read.
 */
function tokensStudioSets(parsed) {
  if (!isPlainObject(parsed)) {
    return null;
  }
  const order = isPlainObject(parsed.$metadata) && Array.isArray(parsed.$metadata.tokenSetOrder)
    ? parsed.$metadata.tokenSetOrder
    : null;
  const themes = Array.isArray(parsed.$themes) ? parsed.$themes : null;
  if (!order && !themes) {
    return null;
  }

  const isSet = (name) => typeof name === 'string' && !name.startsWith('$') && isPlainObject(parsed[name]);
  const allSets = Object.keys(parsed).filter(isSet);
  let sets;
  if (order) {
    const ordered = Array.from(new Set(order.filter(isSet)));
    sets = [...ordered, ...allSets.filter((name) => !ordered.includes(name))];
  } else {
    const theme = themes.find((entry) => isPlainObject(entry) && isPlainObject(entry.selectedTokenSets));
    const enabled = theme
      ? Object.keys(theme.selectedTokenSets).filter((name) => theme.selectedTokenSets[name] === 'enabled' && isSet(name))
      : [];
    sets = enabled.length > 0 ? enabled : allSets;
  }

  // Sets that are only referenced (a theme's `source` sets) first, then the read sets in order.
  const root = Object.create(null);
  for (const name of [...allSets.filter((item) => !sets.includes(item)), ...sets]) {
    mergeTokenTree(root, parsed[name]);
  }
  return { root, sets };
}

/** Merge a token tree into `target`: groups merge, a token replaces. Null-prototype copies, so no key reaches a prototype. */
function mergeTokenTree(target, source) {
  for (const [key, value] of Object.entries(source)) {
    const isGroup = isPlainObject(value) && rawTokenValue(value) === undefined;
    if (isGroup && isPlainObject(target[key]) && rawTokenValue(target[key]) === undefined) {
      mergeTokenTree(target[key], value);
    } else {
      target[key] = isGroup ? mergeTokenTree(Object.create(null), value) : value;
    }
  }
  return target;
}

const UNITLESS_NUMBER = /^-?(?:\d+\.?\d*|\.\d+)$/;
const STUDIO_REFERENCE = /\{([^{}]+)\}/g;

/**
 * A Tokens Studio value for a spacing, sizing or dimension token: a unitless
 * number is px, as Tokens Studio and sd-transforms read it, and `+ - * /`
 * over numbers and references (`{spacing.sm} * 2`) is evaluated by the Sass
 * evaluator. Other types, and what cannot be evaluated, are left as written.
 */
function tokensStudioValue(value, root, type) {
  if (!SPACING_TOKEN_TYPES.has(type)) {
    return value;
  }
  const text = String(value).trim();
  if (UNITLESS_NUMBER.test(text)) {
    return `${Number(text)}px`;
  }
  if (parseLengthToken(text)) {
    return text;
  }
  return evaluateTokensStudioMath(text, root, new Set()) || value;
}

function evaluateTokensStudioMath(text, root, stack) {
  const references = [];
  // A reference becomes a parenthesised Sass variable; a px literal becomes a plain number, as a resolved reference does.
  const expression = text
    .replace(STUDIO_REFERENCE, (match, reference) => `($r${references.push(reference.trim()) - 1})`)
    .replace(/(\d)px\b/gi, '$1');
  const resolveVariable = (name) => {
    const reference = references[Number(name.slice(1))];
    if (reference === undefined || stack.has(reference) || stack.size >= MAX_JSON_REFERENCE_DEPTH) {
      return null;
    }
    const raw = lookupJsonReference(root, reference);
    if (raw === undefined || raw === null) {
      return null;
    }
    stack.add(reference);
    try {
      const resolved = resolveJsonValue(raw, root);
      if (resolved.value === null) {
        return null;
      }
      const inner = String(resolved.value).trim();
      const length = parseLengthToken(inner) ? inner : evaluateTokensStudioMath(inner, root, stack);
      const parsed = length ? parseLengthToken(length) : null;
      if (!parsed) {
        return null;
      }
      return { number: parsed.number, unit: parsed.unit === 'px' ? '' : parsed.unit };
    } finally {
      stack.delete(reference);
    }
  };
  const result = evaluateScssExpression(expression, resolveVariable, stack);
  if (!result || !Number.isFinite(result.number) || !['', 'rem'].includes(result.unit)) {
    return null;
  }
  const rounded = Math.round(result.number * 1000) / 1000;
  return `${rounded}${result.unit || 'px'}`;
}

function tokenFromPrimitive(key, value, segments) {
  if (key.startsWith('--')) {
    return {
      token: key,
      value: String(value),
    };
  }

  const keyAsLength = parseLengthToken(key);
  const tokenName = typeof value === 'string' ? extractTokenName(value) : null;
  if (keyAsLength && tokenName) {
    return {
      token: tokenName,
      value: key,
    };
  }

  const valueAsLength = typeof value === 'string'
    ? parseLengthToken(value)
    : typeof value === 'number'
      ? parseLengthToken(`${value}px`)
      : null;
  if (valueAsLength) {
    return {
      token: toCustomProperty([...segments, key]),
      value: typeof value === 'number' ? `${value}px` : value,
    };
  }

  return null;
}

// DTCG 2025.10 dimensions are `{ "value": 4, "unit": "px" }`; the format allows px and rem.
const DTCG_DIMENSION_UNITS = new Set(['px', 'rem']);
const JSON_REFERENCE = /^\{([^{}]+)\}$/;
const MAX_JSON_REFERENCE_DEPTH = 32;
// Raw values that are not plain JSON: a `$ref` token and a malformed dimension.
const JSON_POINTER_REF = Symbol('json pointer reference');
const INVALID_DIMENSION = Symbol('invalid dimension');
const OTHER_DOCUMENTS = Symbol('other configured token documents');

function isDimensionObject(value) {
  return isPlainObject(value)
    && typeof value.value === 'number'
    && typeof value.unit === 'string';
}

/** `{ "value": "16", "unit": "px" }` or `{ "unit": "px" }`: shaped like a dimension, not one. */
function isMalformedDimension(value) {
  return isPlainObject(value)
    && !isDimensionObject(value)
    && (Object.prototype.hasOwnProperty.call(value, 'value') || Object.prototype.hasOwnProperty.call(value, 'unit'));
}

/**
 * A DTCG 2025.10 `$ref` token: a JSON Pointer into the same file
 * (`"$ref": "#/base/$value/fontSize"`) in place of `$value`. Only a node with
 * nothing but `$` keys is one, so a group that happens to carry `$ref` is
 * still walked as a group.
 */
function jsonPointerOf(node) {
  if (typeof node.$ref !== 'string' || Object.prototype.hasOwnProperty.call(node, '$value')) {
    return null;
  }
  return Object.keys(node).every((key) => key.startsWith('$')) ? node.$ref : null;
}

/**
 * The raw value a token node holds: `$value` (DTCG, any shape), a `$ref`
 * pointer, or a string or number `value` (Style Dictionary). Undefined when
 * the node is a group or holds something other than a length (a color).
 */
function rawTokenValue(node) {
  if (!isPlainObject(node)) {
    return undefined;
  }
  if (Object.prototype.hasOwnProperty.call(node, '$value')) {
    const raw = node.$value;
    if (typeof raw === 'string' || typeof raw === 'number' || isDimensionObject(raw)) {
      return raw;
    }
    return isMalformedDimension(raw) ? { [INVALID_DIMENSION]: true } : undefined;
  }
  const pointer = jsonPointerOf(node);
  if (pointer !== null) {
    return { [JSON_POINTER_REF]: pointer };
  }
  if (isDimensionObject(node)) {
    // `{ "value": 4, "unit": "rem" }` is one dimension, not a number with metadata.
    return node;
  }
  if (typeof node.value === 'string' || typeof node.value === 'number') {
    return node.value;
  }
  return undefined;
}

/**
 * The node a reference path names: `dimension.100` is a token, and in Style
 * Dictionary's `size.base.value` the last segment is the value itself.
 */
function lookupJsonReference(root, reference) {
  const own = lookupInDocument(root, reference);
  if (own !== undefined) {
    return own;
  }
  // Not in this file: the other configured sources, in the order they were given.
  for (const entry of (root && root[OTHER_DOCUMENTS]) || []) {
    const found = lookupInDocument(entry.document, reference);
    if (found !== undefined) {
      entry.referenced = true;
      return found;
    }
  }
  return undefined;
}

function lookupInDocument(root, reference) {
  let node = root;
  for (const segment of reference.split('.').map((part) => part.trim())) {
    if (!isPlainObject(node) || !Object.prototype.hasOwnProperty.call(node, segment)) {
      return undefined;
    }
    node = node[segment];
  }
  return isPlainObject(node) ? rawTokenValue(node) : node;
}

/**
 * `root` with the other configured documents attached for lookupJsonReference,
 * under a symbol: walks over the tree (Object.entries) never see them.
 */
function withOtherDocuments(root, otherDocuments) {
  if (otherDocuments.length > 0 && isPlainObject(root)) {
    Object.defineProperty(root, OTHER_DOCUMENTS, { configurable: true, value: otherDocuments });
  }
  return root;
}

/** The value a same-file JSON Pointer (`#/a/b/0`, RFC 6901) names, or undefined. */
function lookupJsonPointer(root, pointer) {
  if (pointer === '#') {
    return root;
  }
  if (!pointer.startsWith('#/')) {
    return undefined;
  }
  let node = root;
  for (const encoded of pointer.slice(2).split('/')) {
    let segment;
    try {
      segment = decodeURIComponent(encoded).replace(/~1/g, '/').replace(/~0/g, '~');
    } catch {
      // A malformed escape names no token: the reference is reported as unresolved.
      return undefined;
    }
    if (Array.isArray(node)) {
      if (!/^(?:0|[1-9]\d*)$/.test(segment) || Number(segment) >= node.length) {
        return undefined;
      }
      node = node[Number(segment)];
    } else if (isPlainObject(node) && Object.prototype.hasOwnProperty.call(node, segment)) {
      node = node[segment];
    } else {
      return undefined;
    }
  }
  return node;
}

/**
 * A `$ref` token's value. The pointer names a value inside the file, usually a
 * `$value` or a part of one. A dimension object or a string is read as any
 * `$value` is; a number is read too, except for a `dimension` token, which
 * needs the whole `{ value, unit }` object. A pointer to a color or a
 * composite is not a length and is left out quietly; one that names nothing is
 * skipped with a warning.
 */
function resolveJsonPointer(pointer, root, stack, type) {
  if (stack.has(pointer)) {
    return { skipped: `reference cycle through "${pointer}"`, value: null };
  }
  const target = lookupJsonPointer(root, pointer);
  if (target === undefined) {
    return { skipped: `reference "${pointer}" does not resolve`, value: null };
  }
  if (typeof target === 'number' && type === 'dimension') {
    return { skipped: `reference "${pointer}" is a number, not a dimension`, value: null };
  }
  if (typeof target === 'string' || typeof target === 'number' || isDimensionObject(target) || isMalformedDimension(target)) {
    stack.add(pointer);
    const resolved = resolveJsonValue(isMalformedDimension(target) ? { [INVALID_DIMENSION]: true } : target, root, stack, type);
    stack.delete(pointer);
    return resolved;
  }
  return { value: null };
}

/**
 * A raw token value as a string: a number as written, a dimension object as
 * `4px` or `0.75rem`, a reference (`{spacing.2}` or a `$ref` pointer)
 * followed through the file. A `{}` reference that cannot be followed (a
 * missing target, a cycle) keeps its text, as before, and reads as a
 * non-length; a `$ref` that cannot be followed, a dimension in another unit
 * and a malformed dimension are skipped.
 */
function resolveJsonValue(raw, root, stack = new Set(), type = null) {
  if (typeof raw === 'number') {
    return { value: String(raw) };
  }
  if (isPlainObject(raw) && raw[INVALID_DIMENSION]) {
    return { skipped: 'dimension needs a number "value" and a "unit"', value: null };
  }
  if (isPlainObject(raw) && typeof raw[JSON_POINTER_REF] === 'string') {
    return resolveJsonPointer(raw[JSON_POINTER_REF], root, stack, type);
  }
  if (isDimensionObject(raw)) {
    const unit = raw.unit.trim().toLowerCase();
    if (!Number.isFinite(raw.value) || !DTCG_DIMENSION_UNITS.has(unit)) {
      return { skipped: `dimension unit "${raw.unit}" is not px or rem`, value: null };
    }
    return { value: `${raw.value}${unit}` };
  }
  if (typeof raw !== 'string') {
    return { value: null };
  }
  const reference = raw.trim().match(JSON_REFERENCE);
  if (!reference) {
    return { value: raw };
  }
  const target = reference[1].trim();
  if (stack.has(target) || stack.size >= MAX_JSON_REFERENCE_DEPTH) {
    return { value: raw };
  }
  const next = lookupJsonReference(root, target);
  if (next === undefined || next === null) {
    return { value: raw };
  }
  stack.add(target);
  const resolved = resolveJsonValue(next, root, stack, type);
  stack.delete(target);
  if (resolved.value === null && !resolved.skipped) {
    return { value: raw };
  }
  return resolved;
}

/** The value of a token node, resolved; null when the node is a group, not a token. */
function leafTokenValue(node, root = node, type = null) {
  const raw = rawTokenValue(node);
  if (raw === undefined) {
    return null;
  }
  return resolveJsonValue(raw, root, new Set(), type);
}

function isMetadataKey(key) {
  return key.startsWith('$')
    || key === 'type'
    || key === 'description'
    || key === 'comment'
    || key === 'attributes';
}

function toCustomProperty(segments) {
  return `--${segments
    .map((segment) => String(segment).trim())
    .filter(Boolean)
    .join('-')}`;
}

function extractTokenName(value) {
  const varMatch = value.match(/var\(\s*(--[\w-]+)/);
  if (varMatch) {
    return varMatch[1];
  }

  if (value.startsWith('--')) {
    return value;
  }

  return null;
}

/**
 * Where a fix may write a token from one declaration of it (fix-02):
 * `{ global: true }` for a root declaration outside every conditional at-rule,
 * `{ conditions }` for a root declaration under `@media`, `@supports` or
 * `@container` (the fixed declaration must sit under the same conditions),
 * `{ anchor }` for a declaration in the linted stylesheet's own component
 * block (the fixed declaration must sit inside that block), and null for a
 * component declaration in another file, which no fix may write.
 */
function fixScopeOf(scope, conditions, anchor) {
  if (scope === 'root') {
    return conditions.length === 0 ? { global: true } : { conditions: [...conditions] };
  }
  return anchor ? { anchor } : null;
}

function addDefinition(definitions, {
  anchor = null,
  baseFontSize,
  conditions = [],
  deprecated = false,
  file,
  scope = 'root',
  source,
  token,
  value,
}) {
  const entry = definitions.get(token) || {
    files: new Set(),
    fixScopes: [],
    normalizedValues: new Set(),
    scopes: new Set(),
    sources: new Set(),
    token,
    values: new Set(),
  };

  entry.files.add(file);
  entry.scopes.add(scope);
  // A deprecated token gets no fix scope, so no fix writes it.
  const fixScope = deprecated ? null : fixScopeOf(scope, conditions, anchor);
  if (fixScope) {
    entry.fixScopes.push(fixScope);
  }
  entry.sources.add(source);
  entry.values.add(String(value).trim());

  for (const normalizedValue of getNormalizedValueKeys(value, baseFontSize)) {
    entry.normalizedValues.add(normalizedValue);
  }

  definitions.set(token, entry);
}

// The factor must carry a unit: `calc(4px * var(--scaling))` is a length, `calc(var(--x) * 2)` is a multiplier.
const CALC_LENGTH_TIMES_VAR = /^calc\(\s*(-?[\d.]+(?:px|rem|em))\s*\*\s*var\([^()]*\)\s*\)$/i;
const CALC_VAR_TIMES_LENGTH = /^calc\(\s*var\([^()]*\)\s*\*\s*(-?[\d.]+(?:px|rem|em))\s*\)$/i;

/**
 * Parse the length a token value carries. Accepts plain lengths and the
 * `calc(<length> * var(--factor))` form design systems use for scaling
 * (Radix Themes: `--space-1: calc(4px * var(--scaling))`).
 */
function parseTokenValueLength(value) {
  if (typeof value !== 'string') {
    return null;
  }

  const trimmed = value.trim();
  const direct = parseLengthToken(trimmed);
  if (direct) {
    return direct;
  }

  const match = trimmed.match(CALC_LENGTH_TIMES_VAR) || trimmed.match(CALC_VAR_TIMES_LENGTH);
  if (!match) {
    return null;
  }

  const inner = parseLengthToken(match[1]);
  return inner ? { ...inner, raw: trimmed } : null;
}

function getNormalizedValueKeys(value, baseFontSize = 16) {
  if (value === null || value === undefined) {
    return [];
  }

  const raw = String(value).trim();
  if (!raw) {
    return [];
  }

  const keys = new Set([raw]);
  const parsed = parseTokenValueLength(raw);
  // A non-zero number without a unit (`--space-ratio: 1.5`) is a ratio or a
  // multiplier, not a px length (issue #268). Flat-JSON numbers get their px
  // unit explicitly in tokenFromPrimitive before they reach this point.
  if (!parsed || (parsed.unit === '' && parsed.number !== 0)) {
    return Array.from(keys);
  }

  const absolute = Math.abs(parsed.number);
  keys.add(formatLength(absolute, parsed.unit || 'px'));

  const px = toPx(absolute, parsed.unit, baseFontSize);
  if (px !== null) {
    keys.add(`${px}px`);
  }

  return Array.from(keys);
}

function formatPath(filePath) {
  return path.relative(process.cwd(), filePath).replace(/\\/g, '/');
}

module.exports = {
  createScssVariableResolver,
  evaluateScssValueList,
  VALID_TOKEN_KINDS,
  VALID_TOKEN_SOURCE_FORMATS,
  addDefinition,
  collectCssTokens,
  collectScssTokens,
  conditionsOfNode,
  customPropertyDeclarations,
  scopeOfNode,
  createTokenKindMatcher,
  getNormalizedValueKeys,
  hasLineComments,
  normalizeTokenKind,
  normalizeTokenSourceFormat,
  parseTokenSources,
  parseTokenValueLength,
};
