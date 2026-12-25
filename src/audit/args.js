'use strict';

const {
  normalizeTokenKind,
  normalizeTokenSourceFormat,
} = require('../core/token-sources');
const { isScaleEntry } = require('../core/options');
const { BADGE_METRICS } = require('./render-badge');
const {
  VALID_FORMATS,
  createDefaultAuditOptions,
  normalizeIgnorePattern,
} = require('./shared');

/**
 * Every audit flag is one entry here. `kind` says whether the flag takes a
 * value (`value`), may take one (`optional`: the next argument is consumed
 * unless it starts with a dash), or is a switch (`flag`). `apply` writes the
 * parsed result; `cliOptions` records which keys the command line set so the
 * config file loader can tell an explicit value from a default. The help text
 * is rendered from this table, so a flag cannot exist without documentation.
 */
const setFrom = (parsed, key) => parsed.cliOptions.add(key);

const OPTIONS = [
  { flag: '--format', kind: 'value', value: '<text|json|json-v1|markdown|html|github|badge>', help: ['Output format (default: text)', 'github = GitHub Actions workflow-command annotations', 'badge = shields.io endpoint JSON for a README badge'],
    apply: (p, raw) => { p.format = String(raw || '').toLowerCase(); } },
  { flag: '--badge-metric', kind: 'value', value: '<drift|findings>', help: 'Badge value: drift percent or off-scale count (default: drift)',
    apply: (p, raw) => { p.badgeMetric = String(raw || '').toLowerCase(); } },
  { flag: '--json', kind: 'flag', help: 'Alias for --format json', apply: (p) => { p.format = 'json'; } },
  { flag: '--markdown', kind: 'flag', help: 'Alias for --format markdown', apply: (p) => { p.format = 'markdown'; } },
  { flag: '--schema', kind: 'flag', help: 'Print the audit JSON schema and exit', apply: (p) => { p.schema = true; p.format = 'json'; } },
  { flag: '--plan', kind: 'flag', help: 'Print a proposed decisions section for .rhythmguardrc.json: one entry per off-scale value', apply: (p) => { p.plan = true; } },
  { flag: '--output', kind: 'value', value: '<file>', help: 'Write json, markdown, html or badge output to a file',
    apply: (p, raw) => { p.outputPath = parsePathOption(raw, '--output'); setFrom(p, 'outputPath'); } },
  { flag: '--config', kind: 'value', value: '<file>', help: 'Load audit config (default: .rhythmguardrc.json when present)',
    apply: (p, raw) => { p.configPath = parsePathOption(raw, '--config'); p.configExplicit = true; } },
  { flag: '--no-config', kind: 'flag', help: 'Ignore .rhythmguardrc.json discovery', apply: (p) => { p.noConfig = true; } },
  { flag: '--ignore', kind: 'value', value: '<pattern>', help: 'Exclude root-relative path/glob (repeatable, comma-separated)',
    apply: (p, raw) => { p.ignorePatterns.push(...parseIgnorePatterns(raw)); setFrom(p, 'ignore'); } },
  { flag: '--ignore-path', kind: 'value', value: '<file>', help: 'Load ignore patterns from file (default: .rhythmguardignore when present)',
    apply: (p, raw) => { p.ignorePath = parsePathOption(raw, '--ignore-path'); setFrom(p, 'ignorePath'); } },
  { flag: '--baseline', kind: 'value', value: '<file>', help: 'Baseline file path (default: .rhythmguard-baseline.json)',
    apply: (p, raw) => { p.baselinePath = parsePathOption(raw, '--baseline'); setFrom(p, 'baselinePath'); } },
  { flag: '--write-baseline', kind: 'optional', value: '[file]', help: 'Write current findings as a baseline',
    apply: (p, raw) => { p.writeBaseline = true; setFrom(p, 'writeBaseline'); if (raw !== undefined) { p.baselinePath = parsePathOption(raw, '--write-baseline'); setFrom(p, 'baselinePath'); } } },
  { flag: '--since-baseline', kind: 'optional', value: '[file]', help: 'Compare current findings against a baseline',
    apply: (p, raw) => { p.sinceBaseline = true; setFrom(p, 'sinceBaseline'); if (raw !== undefined) { p.baselinePath = parsePathOption(raw, '--since-baseline'); setFrom(p, 'baselinePath'); } } },
  { flag: '--fail-on-new-drift', kind: 'flag', help: ['Exit 1 when --since-baseline finds new drift: off-scale, class-string,', 'motion and missing-token findings, not token debt'],
    apply: (p) => { p.failOnNewDrift = true; setFrom(p, 'failOnNewDrift'); } },
  { flag: '--fail-on-new-token-debt', kind: 'flag', help: ['Exit 1 when --since-baseline finds new token debt: raw values', 'prefer-token says a token could replace'],
    apply: (p) => { p.failOnNewTokenDebt = true; setFrom(p, 'failOnNewTokenDebt'); } },
  { flag: '--max-findings', kind: 'value', value: '<number>', help: 'Exit 1 when total findings exceed this count',
    apply: (p, raw) => { p.maxFindings = parseNonNegativeInteger(raw, '--max-findings'); setFrom(p, 'maxFindings'); } },
  { flag: '--min-cleanliness', kind: 'value', value: '<percent>', help: 'Exit 1 when scale cleanliness is lower than this percent',
    apply: (p, raw) => { p.minCleanliness = parsePercentage(raw, '--min-cleanliness'); setFrom(p, 'minCleanliness'); } },
  { flag: '--since', kind: 'value', value: '<git-ref>', help: 'Scan only changed files since a git ref',
    apply: (p, raw) => { p.since = parsePathOption(raw, '--since'); setFrom(p, 'since'); } },
  { flag: '--staged', kind: 'flag', help: 'Scan only staged files', apply: (p) => { p.staged = true; setFrom(p, 'staged'); } },
  { flag: '--check-math-bounds', kind: 'flag', help: 'Check clamp() minimum and maximum and min()/max() arguments against the scale',
    apply: (p) => { p.checkMathBounds = true; setFrom(p, 'checkMathBounds'); } },
  { flag: '--report-missing-tokens', kind: 'flag', help: ['Report each var() of a token nothing defines as a missing-token', 'finding (counted in totals, baselines and --fail-on-new-drift)'],
    apply: (p) => { p.reportMissingTokens = true; setFrom(p, 'reportMissingTokens'); } },
  { flag: '--ignore-disables', kind: 'flag', help: ['Count findings under stylelint-disable comments, so a comment', 'cannot hide new drift from a baseline or a gate'],
    apply: (p) => { p.ignoreDisables = true; setFrom(p, 'ignoreDisables'); } },
  { flag: '--include-motion', kind: 'flag', help: 'Include opt-in motion duration/easing drift',
    apply: (p) => { p.includeMotion = true; setFrom(p, 'includeMotion'); } },
  { flag: '--include-non-authored', kind: 'flag', help: ['Audit vendored, test, generated, minified and built stylesheets', '(skipped by default: vendor/, tests/, generated/, *.min.css, one-line CSS over 5 KB)'],
    apply: (p) => { p.includeNonAuthored = true; setFrom(p, 'includeNonAuthored'); } },
  { flag: '--token-source', kind: 'value', value: '<file>', help: 'External token source (repeatable, comma-separated)',
    apply: (p, raw) => { p.tokenSources.push(...parseTokenSourcePaths(raw)); setFrom(p, 'tokenSources'); } },
  { flag: '--token-source-format', kind: 'value', value: '<format>', help: 'Token source format: auto, css, flat-json, style-dictionary, dtcg (default: auto)',
    apply: (p, raw) => { p.tokenSourceFormat = normalizeTokenSourceFormat(raw); setFrom(p, 'tokenSourceFormat'); } },
  { flag: '--token-kind', kind: 'value', value: '<kind>', help: 'Token kind: spacing, radius, typography, size, motion, all (default: spacing)',
    apply: (p, raw) => { p.tokenKind = normalizeTokenKind(raw); setFrom(p, 'tokenKind'); } },
  { flag: '--token-candidate-min-count', kind: 'value', value: '<n>', help: 'Minimum repeated raw value count for token candidates (default: 2)',
    apply: (p, raw) => { p.tokenCandidateMinCount = parsePositiveInteger(raw, '--token-candidate-min-count'); setFrom(p, 'tokenCandidateMinCount'); } },
  { flag: '--scale', kind: 'value', value: '<values|auto>', help: ['Comma-separated scale values (default: 0,4,8,12,16,24,32,40,48,64);', 'auto infers the scale from token sources, then --space-*/--spacing-*', 'custom properties and Sass variables in scanned CSS/SCSS, then', '--tailwind-config, then installed design-token packages,', 'and reports where it came from'],
    apply: (p, raw) => { p.scale = parseScale(raw); setFrom(p, 'scale'); } },
  { flag: '--unit-ladder', kind: 'flag', help: ['Check spacing written as multiples of an unfixed unit, such as', '--gap: calc(1rlh - 1rex), against its ladder of multipliers'],
    apply: (p) => { p.unitLadder = true; setFrom(p, 'unitLadder'); } },
  { flag: '--tailwind-config', kind: 'value', value: '<file>', help: ['Tailwind v3 config whose theme.spacing --scale auto reads', '(loaded with require(), so it runs as code; only when given)'],
    apply: (p, raw) => { p.tailwindConfigPath = parsePathOption(raw, '--tailwind-config'); setFrom(p, 'tailwindConfigPath'); } },
  { flag: '--base-font-size', kind: 'value', value: '<number>', help: 'px base for rem/em conversion (default: 16)',
    apply: (p, raw) => { p.baseFontSize = parseBaseFontSize(raw); setFrom(p, 'baseFontSize'); } },
  { flag: '--help', alias: '-h', kind: 'flag', help: 'Show this help message', apply: (p) => { p.help = true; } },
];

const HELP_COLUMN = 33;

function renderOptionLines(options) {
  const lines = [];
  for (const option of options) {
    const label = `  ${option.flag}${option.value ? ` ${option.value}` : ''}`;
    const help = Array.isArray(option.help) ? option.help : [option.help];
    lines.push(`${label.padEnd(HELP_COLUMN)}${label.length >= HELP_COLUMN ? ' ' : ''}${help[0]}`);
    for (const extra of help.slice(1)) {
      lines.push(`${''.padEnd(HELP_COLUMN)}${extra}`);
    }
  }
  return lines;
}

function renderHelp() {
  const lines = ['Usage: rhythmguard audit <dir> [options]', '', 'Options:', ...renderOptionLines(OPTIONS)];
  lines.push(
    '',
    'Scans .css files, and .scss files when postcss-scss is installed. Reports drift by',
    'value, by property and by file; text output prints histograms, markdown is PR-ready,',
    'json is the stable 2.0 contract.',
    '',
  );
  return lines.join('\n');
}

const HELP = renderHelp();

function findOptionIn(arg, options = OPTIONS) {
  return options.find((option) => option.flag === arg || option.alias === arg) || null;
}

/**
 * Parse audit arguments. `options` narrows the accepted flags to a subset of
 * OPTIONS, for a command such as `rhythmguard scale` that resolves the scale
 * the way the audit does and takes the audit's flags for it.
 */
function parseArgs(argv, options = OPTIONS) {
  const parsed = createDefaultAuditOptions();
  const findOption = (arg) => findOptionIn(arg, options);

  for (let index = 0; index < argv.length; index++) {
    const arg = argv[index];
    const equals = arg.indexOf('=');
    const inline = arg.startsWith('--') && equals !== -1 ? findOption(arg.slice(0, equals)) : null;

    if (inline && inline.kind !== 'flag') {
      inline.apply(parsed, arg.slice(equals + 1));
      continue;
    }

    const option = findOption(arg);
    if (option) {
      if (option.kind === 'flag') {
        option.apply(parsed);
      } else if (option.kind === 'value') {
        option.apply(parsed, argv[++index]);
      } else if (argv[index + 1] !== undefined && !argv[index + 1].startsWith('-')) {
        option.apply(parsed, argv[++index]);
      } else {
        option.apply(parsed, undefined);
      }
      continue;
    }

    if (!arg.startsWith('-') && !parsed.dir) {
      parsed.dir = arg;
      continue;
    }

    throw new Error(`Unknown option: ${arg}`);
  }

  if (!VALID_FORMATS.has(parsed.format)) {
    throw new Error(`Invalid format "${parsed.format}". Expected ${Array.from(VALID_FORMATS).join(', ')}.`);
  }

  if (!BADGE_METRICS.has(parsed.badgeMetric)) {
    throw new Error(`Invalid badge metric "${parsed.badgeMetric}". Expected drift or findings.`);
  }

  if (parsed.since && parsed.staged) {
    throw new Error('Use either --since or --staged, not both.');
  }

  if (parsed.failOnNewDrift && !parsed.sinceBaseline) {
    throw new Error('--fail-on-new-drift requires --since-baseline.');
  }

  if (parsed.failOnNewTokenDebt && !parsed.sinceBaseline) {
    throw new Error('--fail-on-new-token-debt requires --since-baseline.');
  }

  return parsed;
}

function parsePathOption(raw, optionName) {
  if (!raw) {
    throw new Error(`Missing value for ${optionName}.`);
  }

  return String(raw);
}

/**
 * A number typed on the command line or written in .rhythmguardrc.json. A
 * JSON number is taken as is; a string must be plain decimal digits, with a
 * fraction only where one is allowed. `Number()` alone would read an empty
 * value (an unset `$THRESHOLD` in CI) as 0 and `0x10` as 16 (#282).
 */
const DECIMAL_INTEGER = /^\d+$/;
const DECIMAL_NUMBER = /^(?:\d+(?:\.\d*)?|\.\d+)$/;

function parseDecimal(raw, pattern) {
  if (typeof raw === 'number') {
    return raw;
  }
  if (typeof raw === 'string' && pattern.test(raw)) {
    return Number(raw);
  }
  return Number.NaN;
}

function parseNonNegativeInteger(raw, optionName) {
  const value = parseDecimal(raw, DECIMAL_INTEGER);
  if (!Number.isInteger(value) || value < 0) {
    throw new Error(`${optionName} must be a non-negative integer.`);
  }

  return value;
}

function parsePositiveInteger(raw, optionName) {
  const value = parseDecimal(raw, DECIMAL_INTEGER);
  if (!Number.isInteger(value) || value <= 0) {
    throw new Error(`${optionName} must be a positive integer.`);
  }

  return value;
}

function parsePercentage(raw, optionName) {
  const value = parseDecimal(raw, DECIMAL_NUMBER);
  if (!Number.isFinite(value) || value < 0 || value > 100) {
    throw new Error(`${optionName} must be a number between 0 and 100.`);
  }

  return value;
}

function parseIgnorePatterns(raw) {
  if (!raw) {
    throw new Error('Missing value for --ignore.');
  }

  const patterns = String(raw).split(',')
    .map((pattern) => normalizeIgnorePattern(pattern))
    .filter(Boolean);

  if (patterns.length === 0) {
    throw new Error('--ignore must include at least one pattern.');
  }

  return patterns;
}

function parseTokenSourcePaths(raw) {
  if (!raw) {
    throw new Error('Missing value for --token-source.');
  }

  const sources = String(raw).split(',')
    .map((sourcePath) => sourcePath.trim())
    .filter(Boolean);

  if (sources.length === 0) {
    throw new Error('--token-source must include at least one file.');
  }

  return sources;
}


function parseScale(raw, optionName = '--scale') {
  if (!raw) {
    throw new Error(`Missing value for ${optionName}.`);
  }

  if (raw.trim().toLowerCase() === 'auto') {
    return 'auto';
  }

  const scale = raw.split(',')
    .map((part) => part.trim())
    .filter(Boolean)
    .map((part) => {
      const numeric = Number(part);
      return Number.isFinite(numeric) && !/[a-z%]/i.test(part) ? numeric : part;
    });

  return validateScale(scale, optionName, raw);
}

/**
 * A scale reaches Stylelint as the use-scale `scale` option, and Stylelint
 * answers an invalid entry with an option warning and no findings at all. Check
 * every entry the way the rule does, so a typo fails here, by name.
 */
function validateScale(scale, optionName = '--scale', raw = scale) {
  if (scale.length === 0) {
    throw new Error('Scale must include at least one value.');
  }

  const invalid = scale.find((entry) => !isScaleEntry(entry));
  if (invalid !== undefined) {
    const shown = Array.isArray(raw) ? JSON.stringify(raw) : `"${raw}"`;
    throw new Error(
      `Invalid ${optionName} value ${shown}: "${invalid}" is not a non-negative number or length. `
      + 'Use comma-separated values such as 0,4,8,12,16, or auto.',
    );
  }

  return scale;
}

function parseBaseFontSize(raw) {
  const value = parseDecimal(raw, DECIMAL_NUMBER);
  if (!Number.isFinite(value) || value <= 0) {
    throw new Error('--base-font-size must be a positive number.');
  }

  return value;
}

module.exports = {
  OPTIONS,
  HELP,
  renderOptionLines,
  parseArgs,
  parseBaseFontSize,
  parseIgnorePatterns,
  parseNonNegativeInteger,
  parsePathOption,
  parsePercentage,
  parsePositiveInteger,
  parseScale,
  parseTokenSourcePaths,
  validateScale,
};
