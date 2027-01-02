'use strict';

const fs = require('node:fs');
const {
  addDefinition,
  collectCssTokens,
  createTokenKindMatcher,
  getNormalizedValueKeys,
  hasLineComments,
} = require('../core/token-sources');
const { findDeclarationProperty } = require('./scan/stylesheets');
const { formatPath } = require('./shared');

function collectTokenContract({
  baseFontSize,
  cssFiles,
  cssFindings,
  externalTokenDefinitions,
  minCandidateCount,
  readSource = (filePath) => fs.readFileSync(filePath, 'utf8'),
  tailwindFindings,
  tokenKind,
  tokenSourceReports,
}) {
  const definitions = new Map();
  const uses = new Map();
  const rawValues = new Map();
  const rawValueLocations = new Set();
  const matchesKind = createTokenKindMatcher(tokenKind);

  for (const filePath of cssFiles) {
    let source;
    try {
      source = readSource(filePath);
    } catch {
      // Unreadable since the scan (deleted, permissions): this pass reads only what it can.
      continue;
    }

    const file = formatPath(filePath);
    collectTokenDefinitions(source, file, definitions, matchesKind, baseFontSize);
    // A token source token read for its `$type` or a camelCase name (`--gap-sm`, `--spacingXs`) counts as used too.
    collectTokenUses(source, file, uses, (token) => matchesKind(token) || externalTokenDefinitions.has(token));
  }

  for (const entry of externalTokenDefinitions.values()) {
    for (const value of entry.values || []) {
      addDefinition(definitions, {
        baseFontSize,
        file: Array.from(entry.files)[0] || 'external-token-source',
        source: Array.from(entry.sources)[0] || Array.from(entry.files)[0] || 'external-token-source',
        token: entry.token,
        value,
      });
    }
  }

  for (const finding of cssFindings) {
    // A missing-token finding's value is a token name, not a raw value.
    if (finding.type !== 'missing-token') {
      addRawValue(rawValues, rawValueLocations, finding.value, finding);
    }
  }

  for (const finding of tailwindFindings) {
    addRawValue(rawValues, rawValueLocations, finding.rawValue, finding);
  }

  const definedTokens = mapTokenEntries(definitions);
  const usedTokens = mapTokenEntries(uses);
  // A DTCG `$deprecated` token is not a scale step, but it is declared: using it is not a missing token.
  const deprecatedTokens = new Set((tokenSourceReports || []).flatMap((source) => source.deprecated || []));
  const missingTokens = usedTokens.filter(({ token }) => !definitions.has(token) && !deprecatedTokens.has(token));
  const unusedTokens = definedTokens.filter(({ token }) => !uses.has(token));
  const rawValueMatches = collectRawValueMatches(rawValues, definitions, baseFontSize);
  const conflictingTokens = collectConflictingTokens(definitions);
  const rawValueCandidates = Array.from(rawValues.entries())
    .map(([value, entry]) => ({
      count: entry.count,
      files: Array.from(entry.files).sort(),
      value,
    }))
    .filter(({ count }) => count >= minCandidateCount)
    .sort((a, b) => b.count - a.count || a.value.localeCompare(b.value));

  return {
    definedTokens,
    conflictingTokens,
    missingTokens,
    rawValueMatches,
    rawValueCandidates,
    sources: tokenSourceReports,
    summary: {
      conflictingTokens: conflictingTokens.length,
      definedTokens: definedTokens.length,
      missingTokens: missingTokens.length,
      rawValueMatches: rawValueMatches.length,
      rawValueCandidates: rawValueCandidates.length,
      tokenSources: tokenSourceReports.length,
      unusedTokens: unusedTokens.length,
      usedTokens: usedTokens.length,
    },
    unusedTokens,
    usedTokens,
  };
}

/** Custom properties and Sass tokens declared in one stylesheet, added to the definitions map. */
function collectTokenDefinitions(source, file, definitions, matchesKind, baseFontSize) {
  for (const { scope, token, value } of collectCssTokens(source, matchesKind, { lineComments: hasLineComments(file) })) {
    addDefinition(definitions, { baseFontSize, file, scope, source: file, token, value });
  }
}

function collectTokenUses(source, file, uses, matchesKind) {
  const varPattern = /var\(\s*(--[\w-]+)/g;
  let match;

  while ((match = varPattern.exec(source)) !== null) {
    const token = match[1];
    if (!matchesKind(token)) {
      continue;
    }

    const entry = uses.get(token) || {
      files: new Set(),
      token,
    };
    entry.files.add(file);
    uses.set(token, entry);
  }
}

const MISSING_TOKEN_RULE = 'rhythmguard/missing-token';

/**
 * One finding per `var()` of a missing token: a token the scanned
 * stylesheets use and nothing defines. `missingTokens` is the token
 * contract's list; a token an installed token package or a token source of
 * another kind defines (`knownTokens`) is not missing. Comments are blanked
 * first, so a commented-out declaration is not a finding.
 */
function collectMissingTokenFindings({
  cssFiles,
  knownTokens = new Set(),
  missingTokens,
  readSource = (filePath) => fs.readFileSync(filePath, 'utf8'),
  tokenKind,
}) {
  const missing = new Set(missingTokens
    .map(({ token }) => token)
    .filter((token) => !knownTokens.has(token)));
  if (missing.size === 0) {
    return [];
  }

  const matchesKind = createTokenKindMatcher(tokenKind);
  const findings = [];
  for (const filePath of cssFiles) {
    let source;
    try {
      source = readSource(filePath);
    } catch {
      // Unreadable since the scan (deleted, permissions): this pass reads only what it can.
      continue;
    }
    const file = formatPath(filePath);
    const text = blankComments(source, hasLineComments(file));
    const varPattern = /var\(\s*(--[\w-]+)/g;
    let match;
    while ((match = varPattern.exec(text)) !== null) {
      const token = match[1];
      if (!missing.has(token) || !matchesKind(token)) {
        continue;
      }
      const { column, line } = offsetToPosition(text, match.index);
      findings.push({
        column,
        file,
        line,
        property: findDeclarationProperty(source, line, column),
        rule: MISSING_TOKEN_RULE,
        text: `Token "${token}" is used but not defined in any scanned stylesheet, token source or installed token package.`,
        type: 'missing-token',
        value: token,
      });
    }
  }
  return findings;
}

/** The source with block comments, and `//` line comments where the syntax has them, replaced by spaces of the same length. */
function blankComments(source, lineComments) {
  const blank = (match) => match.replace(/[^\n]/g, ' ');
  const blocked = source.replace(/\/\*[\s\S]*?\*\//g, blank);
  // `//` after a colon is a URL (`https://`), not a comment.
  return lineComments ? blocked.replace(/(^|[^:])\/\/[^\n]*/g, (match, lead) => `${lead}${blank(match.slice(lead.length))}`) : blocked;
}

/** 1-based line and column of a character offset. */
function offsetToPosition(text, offset) {
  const before = text.slice(0, offset);
  const line = before.split('\n').length;
  return { column: offset - before.lastIndexOf('\n'), line };
}

function addRawValue(rawValues, rawValueLocations, value, finding) {
  if (!value) {
    return;
  }

  const locationKey = [
    finding.file || '',
    finding.line || '',
    finding.column || '',
    value,
  ].join('\u001f');
  if (rawValueLocations.has(locationKey)) {
    return;
  }
  rawValueLocations.add(locationKey);

  const entry = rawValues.get(value) || {
    count: 0,
    files: new Set(),
  };
  entry.count += 1;
  if (finding.file) {
    entry.files.add(finding.file);
  }
  rawValues.set(value, entry);
}

function mapTokenEntries(entries) {
  return Array.from(entries.values())
    .map((entry) => ({
      files: Array.from(entry.files).sort(),
      normalizedValues: entry.normalizedValues
        ? Array.from(entry.normalizedValues).sort()
        : undefined,
      sources: entry.sources ? Array.from(entry.sources).sort() : undefined,
      token: entry.token,
      values: entry.values ? Array.from(entry.values).sort() : undefined,
    }))
    .sort((a, b) => a.token.localeCompare(b.token));
}

function collectRawValueMatches(rawValues, definitions, baseFontSize) {
  const valueToTokens = createValueToTokensMap(definitions);
  const matches = [];

  for (const [value, entry] of rawValues.entries()) {
    const tokens = new Set();
    for (const key of getNormalizedValueKeys(value, baseFontSize)) {
      for (const token of valueToTokens.get(key) || []) {
        tokens.add(token);
      }
    }

    if (tokens.size === 0) {
      continue;
    }

    matches.push({
      count: entry.count,
      files: Array.from(entry.files).sort(),
      tokens: Array.from(tokens).sort(),
      value,
    });
  }

  return matches.sort((a, b) => b.count - a.count || a.value.localeCompare(b.value));
}

function collectConflictingTokens(definitions) {
  const valueToTokens = createValueToTokensMap(definitions);
  const conflicts = [];

  for (const [value, tokens] of valueToTokens.entries()) {
    const uniqueTokens = Array.from(tokens).sort();
    if (uniqueTokens.length < 2) {
      continue;
    }

    conflicts.push({
      tokens: uniqueTokens,
      value,
    });
  }

  return conflicts.sort((a, b) => a.value.localeCompare(b.value));
}

function createValueToTokensMap(definitions) {
  const valueToTokens = new Map();

  for (const entry of definitions.values()) {
    for (const value of entry.normalizedValues || []) {
      const tokens = valueToTokens.get(value) || new Set();
      tokens.add(entry.token);
      valueToTokens.set(value, tokens);
    }
  }

  return valueToTokens;
}

function buildReport({
  baseFontSize,
  config,
  cssFiles,
  cssFindings,
  dir,
  disabledFindings = 0,
  externalTokenDefinitions,
  includeMotion,
  knownTokens = new Set(),
  linksOutsideRoot = [],
  motionFindings,
  nonAuthoredFiles = [],
  parseErrorFindings = [],
  readSource,
  reportMissingTokens = false,
  scale,
  scanScope,
  scssFiles = 0,
  scssSkipped = 0,
  stylelintIgnored = 0,
  stylelintMissing = 0,
  templateFiles,
  tailwindFindings,
  tokenCandidateMinCount,
  tokenKind,
  tokenSourceReports,
  tokenSourceWarnings,
  unauditedFiles = new Set(),
  unreadStyles = { files: 0, sources: {} },
}) {
  const tokenContract = collectTokenContract({
    baseFontSize,
    cssFiles,
    cssFindings,
    externalTokenDefinitions,
    minCandidateCount: tokenCandidateMinCount,
    readSource,
    tailwindFindings,
    tokenKind,
    tokenSourceReports,
  });

  // With --report-missing-tokens, each var() of a token that no scanned
  // stylesheet, token source or installed token package defines is a finding
  // (ai-03). Off by default in 3.x, so the default findings do not grow.
  if (reportMissingTokens) {
    cssFindings = [
      ...cssFindings,
      ...collectMissingTokenFindings({
        cssFiles: cssFiles.filter((file) => !unauditedFiles.has(file)),
        knownTokens,
        missingTokens: tokenContract.missingTokens,
        readSource,
        tokenKind,
      }),
    ];
  }

  const offScaleValues = countByValue(cssFindings
    .filter((finding) => finding.type === 'off-scale' && finding.value)
    .map((finding) => finding.value));
  const offScaleProperties = countByValue(cssFindings
    .filter((finding) => finding.type === 'off-scale' && finding.property)
    .map((finding) => finding.property));
  const tokenOpportunities = countByValue(cssFindings
    .filter((finding) => finding.type === 'token-opportunity' && finding.value)
    .map((finding) => finding.value));
  const tailwindArbitraryValues = countByValue(tailwindFindings
    .map((finding) => finding.rawValue));
  const motionValues = countByValue(motionFindings
    .map((finding) => finding.value || finding.rawValue));
  const issueFiles = new Set([
    ...cssFindings.map((finding) => finding.file),
    ...motionFindings.map((finding) => finding.file),
    ...tailwindFindings.map((finding) => finding.file),
  ]);
  const topAffectedFiles = sortCountMap(countByValue([
    ...cssFindings.map((finding) => finding.file),
    ...motionFindings.map((finding) => finding.file),
    ...tailwindFindings.map((finding) => finding.file),
  ])).slice(0, 10);

  // A stylesheet skipped for want of postcss-scss or of Stylelint itself, or
  // excluded by the project's .stylelintignore, was not audited: it is neither
  // scanned nor clean.
  const cssFilesScanned = Math.max(0, cssFiles.length - scssSkipped - stylelintIgnored - stylelintMissing);
  const totalFiles = cssFilesScanned + templateFiles.length;
  const totalWarnings = cssFindings.length + motionFindings.length + tailwindFindings.length;
  const filesWithIssues = issueFiles.size;
  const scaleCleanliness = Math.floor(computeScaleCleanliness({
    filesWithIssues,
    parseErrorFiles: countFiles(parseErrorFindings),
    totalFiles,
  }));

  return {
    config,
    cssFilesScanned,
    directory: dir,
    filesWithIssues,
    findings: {
      css: cssFindings,
      motion: motionFindings,
      parseErrors: parseErrorFindings,
      tailwind: tailwindFindings,
    },
    formatVersion: 5,
    motion: {
      enabled: includeMotion,
      findings: motionFindings.length,
      values: Object.fromEntries(sortCountMap(motionValues).slice(0, 10)),
    },
    offScaleProperties: Object.fromEntries(sortCountMap(offScaleProperties).slice(0, 10)),
    offScaleValues: Object.fromEntries(sortCountMap(offScaleValues).slice(0, 10)),
    scale: scale || null,
    scaleCleanliness,
    scanScope,
    scanned: {
      cssFiles: cssFilesScanned,
      scssFiles,
      scssSkipped,
      stylelintIgnored,
      // Stylesheets found in a project without Stylelint: class strings were audited, these were not.
      stylelintMissing,
      // Vendored, minified or built stylesheets left out of the audit (#161).
      nonAuthoredSkipped: nonAuthoredFiles.length,
      nonAuthoredFiles,
      templateFiles: templateFiles.length,
      totalFiles,
      // Symbolic links that resolve outside the scanned directory: not followed (#289).
      ...(linksOutsideRoot.length > 0 ? { linksOutsideRoot: linksOutsideRoot.length } : {}),
      // Template files with CSS-in-JS or <style> blocks: their class strings were audited, those styles were not.
      ...(unreadStyles.files > 0 ? { unreadStyles } : {}),
    },
    summary: {
      cssWarnings: cssFindings.length,
      // Hidden by stylelint-disable comments, so in no other count; 0 with --ignore-disables.
      disabledFindings,
      filesWithIssues,
      motionFindings: motionFindings.length,
      parseErrors: parseErrorFindings.length,
      rawValueMatches: tokenContract.summary.rawValueMatches,
      missingTokens: tokenContract.summary.missingTokens,
      rawValueCandidates: tokenContract.summary.rawValueCandidates,
      scaleCleanliness,
      tailwindArbitrarySpacing: tailwindFindings.length,
      tokenOpportunities: sumCounts(tokenOpportunities),
      tokenSources: tokenContract.summary.tokenSources,
      totalFindings: totalWarnings,
      unusedTokens: tokenContract.summary.unusedTokens,
    },
    tailwindArbitraryValues: Object.fromEntries(sortCountMap(tailwindArbitraryValues).slice(0, 10)),
    templateFilesScanned: templateFiles.length,
    tokenContract,
    tokenSourceWarnings,
    tokenOpportunities: Object.fromEntries(sortCountMap(tokenOpportunities).slice(0, 10)),
    topAffectedFiles: topAffectedFiles.map(([file, count]) => ({ count, file })),
    totalFiles,
    totalWarnings,
  };
}

/**
 * The share of audited files with no finding, unrounded. A file that failed to
 * parse was not audited, so it is out of the denominator. The report shows the
 * floor of this, so it never reads 100% while a file has a finding, and the
 * --min-cleanliness gate compares this exact value.
 */
function computeScaleCleanliness({ filesWithIssues, parseErrorFiles = 0, totalFiles }) {
  const auditedFiles = totalFiles - parseErrorFiles;
  if (auditedFiles <= 0) {
    return 100;
  }
  return Math.max(0, ((auditedFiles - filesWithIssues) * 100) / auditedFiles);
}

/** The unrounded cleanliness of a built report. */
function exactScaleCleanliness(report) {
  if (!Number.isFinite(report.totalFiles) || !Number.isFinite(report.filesWithIssues)) {
    return report.scaleCleanliness;
  }
  return computeScaleCleanliness({
    filesWithIssues: report.filesWithIssues,
    parseErrorFiles: countFiles((report.findings && report.findings.parseErrors) || []),
    totalFiles: report.totalFiles,
  });
}

function countFiles(findings) {
  return new Set(findings.map((finding) => finding.file)).size;
}

function countByValue(values) {
  const counts = {};

  for (const value of values) {
    if (value) {
      counts[value] = (counts[value] || 0) + 1;
    }
  }

  return counts;
}

function sortCountMap(counts) {
  return Object.entries(counts).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
}

function sumCounts(counts) {
  return Object.values(counts).reduce((total, count) => total + count, 0);
}

function toAuditContractReport(report) {
  return {
    baseline: report.baseline || null,
    command: {
      config: report.config,
      directory: report.directory,
      scanScope: report.scanScope.mode,
    },
    contracts: {
      decisions: report.decisions || null,
      motion: report.motion,
      scale: {
        // Set when class strings are checked against another scale than the
        // stylesheets: Tailwind's default ladder when no project scale exists.
        classStrings: report.scale && report.scale.classStrings ? report.scale.classStrings : null,
        cleanliness: report.scaleCleanliness,
        files: report.scale ? report.scale.files : [],
        offScaleProperties: report.offScaleProperties || {},
        offScaleValues: report.offScaleValues,
        // Spacing written as multiples of an unfixed unit (--gap: calc(1rlh - 1rex)), found
        // when no px scale was: the unit, its value, the multipliers and whether they were checked.
        unitLadder: report.scale && report.scale.unitLadder ? report.scale.unitLadder : null,
        // The preset a fallback is: "tailwind" in a Tailwind project, else "rhythmic-4"; null otherwise.
        preset: report.scale && report.scale.preset ? report.scale.preset : null,
        rejected: report.scale && report.scale.rejected ? report.scale.rejected : null,
        source: report.scale ? report.scale.source : 'default',
        tokenOpportunities: report.tokenOpportunities,
        values: report.scale ? report.scale.values : null,
      },
      tokens: report.tokenContract,
    },
    findings: report.findings,
    scanned: report.scanned,
    schemaVersion: '2.0',
    summary: report.summary,
    // Every loader warning of the run: token sources, the Tailwind config (cq-05, tf-02).
    warnings: [...new Set(report.tokenSourceWarnings || [])],
  };
}

const AUDIT_JSON_SCHEMA = Object.freeze({
  $schema: 'https://json-schema.org/draft/2020-12/schema',
  additionalProperties: true,
  properties: {
    baseline: { type: ['object', 'null'] },
    command: { type: 'object' },
    contracts: { type: 'object' },
    findings: {
      additionalProperties: true,
      properties: {
        css: { type: 'array' },
        motion: { type: 'array' },
        parseErrors: {
          description: 'Stylesheets that could not be parsed and so were not audited. Not counted as findings or in cleanliness.',
          items: {
            additionalProperties: true,
            properties: {
              column: { type: 'integer' },
              file: { type: 'string' },
              line: { type: 'integer' },
              rule: { const: 'CssSyntaxError' },
              text: { type: 'string' },
              type: { const: 'parse-error' },
            },
            required: ['file', 'text', 'type'],
            type: 'object',
          },
          type: 'array',
        },
        tailwind: { type: 'array' },
      },
      type: 'object',
    },
    scanned: {
      additionalProperties: true,
      properties: {
        nonAuthoredFiles: {
          description: 'Stylesheets not audited because they look vendored, generated, test-only, minified or built. Empty with --include-non-authored.',
          items: {
            additionalProperties: false,
            properties: {
              file: { type: 'string' },
              reason: { enum: ['path', 'minified', 'bundle'] },
            },
            required: ['file', 'reason'],
            type: 'object',
          },
          type: 'array',
        },
        nonAuthoredSkipped: {
          description: 'Number of stylesheets in nonAuthoredFiles.',
          minimum: 0,
          type: 'integer',
        },
        unreadStyles: {
          description: 'Template files whose CSS-in-JS or <style> blocks the audit does not read, by source. Absent when there are none. They do not lower cleanliness.',
          properties: {
            files: { minimum: 1, type: 'integer' },
            sources: { additionalProperties: { type: 'integer' }, type: 'object' },
          },
          required: ['files', 'sources'],
          type: 'object',
        },
      },
      type: 'object',
    },
    schemaVersion: { const: '2.0' },
    summary: {
      additionalProperties: true,
      properties: {
        parseErrors: {
          description: 'Number of stylesheets that could not be parsed.',
          minimum: 0,
          type: 'integer',
        },
        scaleCleanliness: {
          description: 'Percentage of audited files with no finding, rounded down.',
          maximum: 100,
          minimum: 0,
          type: 'integer',
        },
        totalFindings: { minimum: 0, type: 'integer' },
      },
      type: 'object',
    },
  },
  required: ['schemaVersion', 'command', 'summary', 'scanned', 'contracts', 'findings'],
  title: 'Rhythmguard Audit Report',
  type: 'object',
});

module.exports = {
  AUDIT_JSON_SCHEMA,
  addRawValue,
  buildReport,
  MISSING_TOKEN_RULE,
  collectConflictingTokens,
  collectMissingTokenFindings,
  collectRawValueMatches,
  collectTokenContract,
  collectTokenDefinitions,
  collectTokenUses,
  computeScaleCleanliness,
  countByValue,
  createValueToTokensMap,
  exactScaleCleanliness,
  mapTokenEntries,
  sortCountMap,
  sumCounts,
  toAuditContractReport,
};
