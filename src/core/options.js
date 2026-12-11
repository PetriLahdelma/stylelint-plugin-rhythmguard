'use strict';

const { normalizeScale, normalizeScaleByUnit } = require('./length');

const { all: knownCssProperties = [] } = require('known-css-properties');
const {
  DEFAULT_IGNORE_KEYWORDS,
  DEFAULT_PROPERTY_GROUPS,
  MATH_FUNCTIONS,
  PROPERTY_GROUP_NAMES,
  PROPERTY_GROUP_PATTERNS,
  SPACING_PROPERTY_PATTERNS,
  SUPPORTED_SCALE_UNITS,
  propertyKindOf,
} = require('./css-vocabulary');
const { parseLengthToken } = require('./length');
const { VALID_TOKEN_SOURCE_FORMATS } = require('./token-sources');
const {
  getScalePreset,
  listScalePresetNames,
  resolveScaleSelection,
} = require('../presets/scales');

const { DEFAULT_SCALE } = require('../presets/default-scale');
const VALIDATE_ALWAYS = () => true;
const SUPPORTED_MATH_FUNCTIONS = new Set(Array.from(MATH_FUNCTIONS));

const allPropertyPatterns = Object.values(PROPERTY_GROUP_PATTERNS).flat();

const supportedScaleProperties = new Set(
  knownCssProperties.filter((property) =>
    allPropertyPatterns.some((pattern) => pattern.test(property)),
  ),
);
supportedScaleProperties.add('translate-x');
supportedScaleProperties.add('translate-y');
supportedScaleProperties.add('translate-z');

function isPlainObject(value) {
  return (
    value !== null &&
    typeof value === 'object' &&
    !Array.isArray(value)
  );
}

function isBoolean(value) {
  return typeof value === 'boolean';
}

function isFinitePositiveNumber(value) {
  return typeof value === 'number' && Number.isFinite(value) && value > 0;
}

function isNonEmptyString(value) {
  return typeof value === 'string' && value.trim().length > 0;
}

const MAX_NOTE_LENGTH = 200;

/** A `note` is appended to every finding, so it stays a sentence: non-empty, at most 200 characters. */
function isNote(value) {
  return isNonEmptyString(value) && value.trim().length <= MAX_NOTE_LENGTH;
}

function normalizeNote(value) {
  return isNote(value) ? value.trim() : '';
}

/** The message with the configured note after it, or the message alone. */
function withNote(message, note) {
  return note ? `${message} ${note}` : message;
}

function isSupportedUnit(value) {
  if (!isNonEmptyString(value)) {
    return false;
  }

  return SUPPORTED_SCALE_UNITS.has(value.trim().toLowerCase());
}

function isFixWith(value) {
  return value === 'value' || value === 'token';
}

function isUnitStrategy(value) {
  return value === 'convert' || value === 'exact';
}

function isAutoScaleLiteral(value) {
  return value === 'auto';
}

/** A list of scale values. An empty list checks nothing, so it is not a scale (issue #273). */
function isScaleList(value) {
  return Array.isArray(value) && value.length > 0 && value.every((entry) => isScaleEntry(entry));
}

/** A name `getScalePreset` knows, built-in or community, aliases included. */
function isKnownPresetName(value) {
  return typeof value === 'string' && Boolean(getScalePreset(value));
}

function isScaleSourceEntry(value) {
  if (isNonEmptyString(value)) {
    return true;
  }

  return isPlainObject(value)
    && (isNonEmptyString(value.path) || isNonEmptyString(value.file))
    // An unknown format is an invalid option, not a throw from the parser (issue #265).
    && (value.format === undefined || VALID_TOKEN_SOURCE_FORMATS.has(String(value.format).trim().toLowerCase()));
}

function isScaleEntry(value) {
  if (typeof value === 'number') {
    return Number.isFinite(value) && value >= 0;
  }

  if (!isNonEmptyString(value)) {
    return false;
  }

  const parsed = parseLengthToken(value);
  if (!parsed || parsed.number < 0) {
    return false;
  }

  return parsed.unit === '' || SUPPORTED_SCALE_UNITS.has(parsed.unit);
}

function parseRegexLikeString(value) {
  if (!isNonEmptyString(value)) {
    return null;
  }

  if (value[0] !== '/' || value.lastIndexOf('/') <= 0) {
    return null;
  }

  const lastSlash = value.lastIndexOf('/');
  const pattern = value.slice(1, lastSlash);
  const flags = value.slice(lastSlash + 1);

  try {
    return new RegExp(pattern, flags);
  } catch {
    // Not a valid regex: validation then rejects the entry as an unknown property.
    return null;
  }
}

function toStableRegex(regex) {
  if (!(regex instanceof RegExp)) {
    return null;
  }

  if (!regex.global && !regex.sticky) {
    return regex;
  }

  const stableFlags = regex.flags.replace(/[gy]/g, '');
  return new RegExp(regex.source, stableFlags);
}

function isPropertyPatternEntry(value) {
  if (value instanceof RegExp) {
    return true;
  }

  if (!isNonEmptyString(value)) {
    return false;
  }

  const regex = parseRegexLikeString(value.trim());
  if (regex) {
    return true;
  }

  const normalized = value.trim().toLowerCase();
  return supportedScaleProperties.has(normalized);
}

function isTokenMap(value) {
  if (!isPlainObject(value)) {
    return false;
  }

  return Object.values(value).every((tokenValue) => isNonEmptyString(tokenValue));
}

function isPropertyGroupName(value) {
  if (!isNonEmptyString(value)) {
    return false;
  }

  return PROPERTY_GROUP_NAMES.includes(value.trim().toLowerCase());
}

function isMathFunctionArgumentList(value) {
  return Array.isArray(value) && value.every((item) => Number.isInteger(item) && item > 0);
}

function isMathFunctionArgumentMap(value) {
  if (!isPlainObject(value)) {
    return false;
  }

  return Object.entries(value).every(([fn, args]) => {
    if (!isNonEmptyString(fn)) {
      return false;
    }

    if (!SUPPORTED_MATH_FUNCTIONS.has(fn.trim().toLowerCase())) {
      return false;
    }

    return isMathFunctionArgumentList(args);
  });
}

/**
 * A scale given as values, a preset name, or a { preset | scale | customScale }
 * object. An empty list or an unknown preset would leave the scale empty or
 * fall back to the default without a word, so neither is valid (issue #273).
 */
function isScaleOverrideEntry(value) {
  if (Array.isArray(value)) {
    return isScaleList(value);
  }

  if (typeof value === 'string') {
    return isKnownPresetName(value);
  }

  if (!isPlainObject(value)) {
    return false;
  }

  const hasPreset = value.preset !== undefined;
  const hasScale = value.scale !== undefined;
  const hasCustomScale = value.customScale !== undefined;

  if (!hasPreset && !hasScale && !hasCustomScale) {
    return false;
  }

  if (hasPreset && !isKnownPresetName(value.preset)) {
    return false;
  }

  if (hasScale && !isScaleList(value.scale)) {
    return false;
  }

  if (hasCustomScale && !isScaleList(value.customScale)) {
    return false;
  }

  return true;
}

function isPropertyScaleMap(value) {
  if (!isPlainObject(value)) {
    return false;
  }

  return Object.entries(value).every(([property, scaleOverride]) => {
    if (!isPropertyPatternEntry(property)) {
      return false;
    }

    return isScaleOverrideEntry(scaleOverride);
  });
}

// Groups that take a length scale of their own; motion has use-motion-scale.
const SCALED_GROUPS = Object.freeze(['spacing', 'radius', 'size', 'typography']);

/** One group's scale: values, a preset name, "auto", or a { preset | scale | customScale } object. */
function isGroupScaleEntry(value) {
  return isAutoScaleLiteral(value) || isScaleOverrideEntry(value);
}

function isGroupScalesMap(value) {
  return isPlainObject(value)
    && Object.entries(value).every(([group, scale]) => SCALED_GROUPS.includes(group) && isGroupScaleEntry(scale));
}

/**
 * `scales` normalised to { group: { auto, scale } }. A group set to "auto"
 * has no scale until the rule infers one from that group's tokens.
 */
function buildGroupScales(scales) {
  if (!isGroupScalesMap(scales)) {
    return {};
  }
  return Object.fromEntries(Object.entries(scales).map(([group, entry]) => {
    if (isAutoScaleLiteral(entry)) {
      return [group, { auto: true, scale: null }];
    }
    const scale = resolveScaleOverride(entry);
    return [group, { auto: false, scale: Array.isArray(scale) ? [...scale] : null }];
  }));
}

function buildPossibleOptionMap(schema) {
  return Object.fromEntries(
    Object.entries(schema).map(([optionName, descriptor]) => [
      optionName,
      // A literal such as "auto" stands for the whole option; validateSecondaryOptionShapes
      // rejects it inside an array (issue #273).
      [...(descriptor.allowLiterals || []), descriptor.entryValidator || VALIDATE_ALWAYS],
    ]),
  );
}

function normalizePropertyGroups(rawGroups) {
  const source = Array.isArray(rawGroups) && rawGroups.length > 0
    ? rawGroups
    : DEFAULT_PROPERTY_GROUPS;

  const normalized = source
    .map((group) => String(group).trim().toLowerCase())
    .filter((group) => PROPERTY_GROUP_NAMES.includes(group));

  return normalized.length > 0 ? [...new Set(normalized)] : [...DEFAULT_PROPERTY_GROUPS];
}

function resolvePropertyPatterns(options) {
  if (Array.isArray(options.properties)) {
    return options.properties
      .map((entry) => compilePropertyMatcher(entry))
      .filter((entry) => entry !== null);
  }

  const groups = normalizePropertyGroups(options.propertyGroups);
  const patterns = [];

  for (const group of groups) {
    patterns.push(...PROPERTY_GROUP_PATTERNS[group]);
  }

  return patterns.length > 0 ? patterns : SPACING_PROPERTY_PATTERNS;
}

function compilePropertyMatcher(entry) {
  if (entry instanceof RegExp) {
    return toStableRegex(entry);
  }

  if (!isNonEmptyString(entry)) {
    return null;
  }

  const trimmed = entry.trim();
  const parsedRegex = parseRegexLikeString(trimmed);
  if (parsedRegex) {
    return toStableRegex(parsedRegex);
  }

  return trimmed.toLowerCase();
}

function resolveScaleOverride(override) {
  if (Array.isArray(override)) {
    return override;
  }

  // A preset name, as `propertyScales: { padding: "rhythmic-8" }` (issue #273).
  if (typeof override === 'string') {
    const preset = getScalePreset(override);
    return preset ? [...preset] : null;
  }

  if (!isPlainObject(override)) {
    return null;
  }

  return resolveScaleSelection(override, DEFAULT_SCALE).scale;
}

function buildPropertyScaleOverrides(propertyScales) {
  if (!isPlainObject(propertyScales)) {
    return [];
  }

  const overrides = [];

  for (const [entry, scaleOverride] of Object.entries(propertyScales)) {
    const matcher = compilePropertyMatcher(entry);
    const scale = resolveScaleOverride(scaleOverride);
    if (!matcher || !Array.isArray(scale)) {
      continue;
    }

    overrides.push({
      matcher,
      scale,
    });
  }

  return overrides;
}

function normalizeMathFunctionArgumentMap(value) {
  if (!isPlainObject(value)) {
    return {};
  }

  return Object.fromEntries(
    Object.entries(value).flatMap(([fn, args]) => {
      const normalizedFn = String(fn).trim().toLowerCase();
      if (!SUPPORTED_MATH_FUNCTIONS.has(normalizedFn) || !isMathFunctionArgumentList(args)) {
        return [];
      }

      return [
        [
          normalizedFn,
          [...new Set(args)].sort((a, b) => a - b),
        ],
      ];
    }),
  );
}

function resolveUnits(options) {
  if (Array.isArray(options.units)) {
    return options.units.map((unit) => String(unit).toLowerCase());
  }

  return ['px', 'rem', 'em'];
}

const SCALE_VALIDATION_SCHEMA = Object.freeze({
  decisions: Object.freeze({
    entryValidator: isBoolean,
  }),
  allowHairlines: Object.freeze({
    entryValidator: isBoolean,
  }),
  allowNegative: Object.freeze({
    entryValidator: isBoolean,
  }),
  allowPercentages: Object.freeze({
    entryValidator: isBoolean,
  }),
  baseFontSize: Object.freeze({
    entryValidator: isFinitePositiveNumber,
  }),
  customScale: Object.freeze({
    entryValidator: isScaleEntry,
    expectsArray: true,
    nonEmpty: true,
  }),
  checkMathBounds: Object.freeze({
    entryValidator: isBoolean,
  }),
  enforceInsideMathFunctions: Object.freeze({
    entryValidator: isBoolean,
  }),
  fixWith: Object.freeze({
    entryValidator: isFixWith,
  }),
  fixToScale: Object.freeze({
    entryValidator: isBoolean,
  }),
  ignoreMathFunctionArguments: Object.freeze({
    entryValidator: isMathFunctionArgumentMap,
    expectsObject: true,
  }),
  mathFunctionArguments: Object.freeze({
    entryValidator: isMathFunctionArgumentMap,
    expectsObject: true,
  }),
  note: Object.freeze({
    entryValidator: isNote,
  }),
  preset: Object.freeze({
    entryValidator: isNonEmptyString,
  }),
  scale: Object.freeze({
    allowLiterals: ['auto'],
    entryValidator: isScaleEntry,
    expectsArray: true,
    nonEmpty: true,
  }),
  scaleSources: Object.freeze({
    entryValidator: isScaleSourceEntry,
    expectsArray: true,
  }),
  tailwindConfigPath: Object.freeze({
    entryValidator: isNonEmptyString,
  }),
  unitStrategy: Object.freeze({
    entryValidator: isUnitStrategy,
  }),
  units: Object.freeze({
    entryValidator: isSupportedUnit,
    expectsArray: true,
  }),
});

/** `unitLadder`: "auto", or { unit: "--gap", multipliers: [0.5, 1, 2], lengths?: boolean }. */
function isUnitLadderEntry(value) {
  return isPlainObject(value)
    && typeof value.unit === 'string' && /^--[\w-]+$/.test(value.unit)
    && Array.isArray(value.multipliers) && value.multipliers.length > 0
    && value.multipliers.every((step) => typeof step === 'number' && Number.isFinite(step) && step > 0)
    && (value.lengths === undefined || typeof value.lengths === 'boolean')
    && Object.keys(value).every((key) => ['lengths', 'multipliers', 'unit'].includes(key));
}

/** The unit ladder a rule checks: { auto: true }, the configured one, or null. */
function normalizeUnitLadder(value) {
  if (value === 'auto') return { auto: true };
  if (isUnitLadderEntry(value)) {
    return { auto: false, lengths: value.lengths === true, multipliers: [...value.multipliers].sort((a, b) => a - b), unit: value.unit };
  }
  return null;
}

const USE_SCALE_VALIDATION_SCHEMA = Object.freeze({
  ...SCALE_VALIDATION_SCHEMA,
  checkCustomProperties: Object.freeze({
    entryValidator: isBoolean,
  }),
  unitLadder: Object.freeze({
    allowLiterals: ['auto'],
    entryValidator: isUnitLadderEntry,
  }),
  ignoreValues: Object.freeze({
    entryValidator: isNonEmptyString,
    expectsArray: true,
  }),
  properties: Object.freeze({
    entryValidator: isPropertyPatternEntry,
    expectsArray: true,
  }),
  propertyGroups: Object.freeze({
    entryValidator: isPropertyGroupName,
    expectsArray: true,
  }),
  propertyScales: Object.freeze({
    entryValidator: isPropertyScaleMap,
    expectsObject: true,
  }),
  scales: Object.freeze({
    entryValidator: isGroupScalesMap,
    expectsObject: true,
  }),
  tokenFunctions: Object.freeze({
    entryValidator: isNonEmptyString,
    expectsArray: true,
  }),
  tokenPattern: Object.freeze({
    entryValidator: isNonEmptyString,
  }),
});

const NO_OFFSCALE_TRANSFORM_VALIDATION_SCHEMA = Object.freeze({
  ...SCALE_VALIDATION_SCHEMA,
  tokenFunctions: USE_SCALE_VALIDATION_SCHEMA.tokenFunctions,
  tokenPattern: USE_SCALE_VALIDATION_SCHEMA.tokenPattern,
});

const PREFER_TOKEN_VALIDATION_SCHEMA = Object.freeze({
  allowHairlines: Object.freeze({
    entryValidator: isBoolean,
  }),
  allowNumericScale: Object.freeze({
    entryValidator: isBoolean,
  }),
  baseFontSize: Object.freeze({
    entryValidator: isFinitePositiveNumber,
  }),
  customScale: Object.freeze({
    entryValidator: isScaleEntry,
    expectsArray: true,
    nonEmpty: true,
  }),
  checkMathBounds: Object.freeze({
    entryValidator: isBoolean,
  }),
  enforceInsideMathFunctions: Object.freeze({
    entryValidator: isBoolean,
  }),
  ignoreMathFunctionArguments: Object.freeze({
    entryValidator: isMathFunctionArgumentMap,
    expectsObject: true,
  }),
  ignoreValues: Object.freeze({
    entryValidator: isNonEmptyString,
    expectsArray: true,
  }),
  mathFunctionArguments: Object.freeze({
    entryValidator: isMathFunctionArgumentMap,
    expectsObject: true,
  }),
  note: Object.freeze({
    entryValidator: isNote,
  }),
  preset: Object.freeze({
    entryValidator: isNonEmptyString,
  }),
  properties: Object.freeze({
    entryValidator: isPropertyPatternEntry,
    expectsArray: true,
  }),
  propertyGroups: Object.freeze({
    entryValidator: isPropertyGroupName,
    expectsArray: true,
  }),
  propertyScales: Object.freeze({
    entryValidator: isPropertyScaleMap,
    expectsObject: true,
  }),
  scales: Object.freeze({
    entryValidator: isGroupScalesMap,
    expectsObject: true,
  }),
  scale: Object.freeze({
    allowLiterals: ['auto'],
    entryValidator: isScaleEntry,
    expectsArray: true,
    nonEmpty: true,
  }),
  scaleSources: Object.freeze({
    entryValidator: isScaleSourceEntry,
    expectsArray: true,
  }),
  tailwindConfigPath: Object.freeze({
    entryValidator: isNonEmptyString,
  }),
  tokenFunctions: Object.freeze({
    entryValidator: isNonEmptyString,
    expectsArray: true,
  }),
  tokenMap: Object.freeze({
    entryValidator: isTokenMap,
    expectsObject: true,
  }),
  tokenMapFile: Object.freeze({
    entryValidator: isNonEmptyString,
  }),
  tokenMapFromCssCustomProperties: Object.freeze({
    entryValidator: isBoolean,
  }),
  tokenMapFromTailwindSpacing: Object.freeze({
    entryValidator: isBoolean,
  }),
  tokenPattern: Object.freeze({
    entryValidator: isNonEmptyString,
  }),
  unitStrategy: Object.freeze({
    entryValidator: isUnitStrategy,
  }),
  units: Object.freeze({
    entryValidator: isSupportedUnit,
    expectsArray: true,
  }),
});

const USE_SCALE_POSSIBLE_OPTIONS = Object.freeze(
  buildPossibleOptionMap(USE_SCALE_VALIDATION_SCHEMA),
);
const NO_OFFSCALE_TRANSFORM_POSSIBLE_OPTIONS = Object.freeze(
  buildPossibleOptionMap(NO_OFFSCALE_TRANSFORM_VALIDATION_SCHEMA),
);
const PREFER_TOKEN_POSSIBLE_OPTIONS = Object.freeze(
  buildPossibleOptionMap(PREFER_TOKEN_VALIDATION_SCHEMA),
);

function buildScaleOptions(rawOptions) {
  const options = rawOptions || {};
  const scaleSelection = resolveScaleSelection(options, DEFAULT_SCALE);

  return {
    allowHairlines: options.allowHairlines !== false,
    readDecisions: options.decisions !== false,
    allowNegative: options.allowNegative !== false,
    allowPercentages: options.allowPercentages !== false,
    baseFontSize:
      typeof options.baseFontSize === 'number' &&
      Number.isFinite(options.baseFontSize) &&
      options.baseFontSize > 0
        ? options.baseFontSize
        : 16,
    checkCustomProperties: options.checkCustomProperties === true,
    checkMathBounds: options.checkMathBounds === true,
    enforceInsideMathFunctions: options.enforceInsideMathFunctions === true,
    fixToScale: options.fixToScale !== false,
    fixWith: options.fixWith === 'token' ? 'token' : 'value',
    ignoreMathFunctionArguments: normalizeMathFunctionArgumentMap(options.ignoreMathFunctionArguments),
    ignoreValues: Array.isArray(options.ignoreValues)
      ? options.ignoreValues.map((value) => String(value).toLowerCase())
      : DEFAULT_IGNORE_KEYWORDS,
    invalidPreset: scaleSelection.invalidPreset,
    mathFunctionArguments: normalizeMathFunctionArgumentMap(options.mathFunctionArguments),
    note: normalizeNote(options.note),
    preset: scaleSelection.selectedPreset,
    presetNames: listScalePresetNames(),
    properties: resolvePropertyPatterns(options),
    propertyGroups: normalizePropertyGroups(options.propertyGroups),
    propertyScaleOverrides: buildPropertyScaleOverrides(options.propertyScales),
    groupScales: buildGroupScales(options.scales),
    scale: scaleSelection.scale,
    scaleAuto: isAutoScaleLiteral(options.scale),
    scaleSources: Array.isArray(options.scaleSources) ? options.scaleSources : [],
    tailwindConfigPath:
      typeof options.tailwindConfigPath === 'string' && options.tailwindConfigPath.length > 0
        ? options.tailwindConfigPath
        : null,
    tokenPatternExplicit: typeof options.tokenPattern === 'string' && options.tokenPattern.length > 0,
    unitLadder: normalizeUnitLadder(options.unitLadder),
    tokenFunctions: Array.isArray(options.tokenFunctions)
      ? options.tokenFunctions.map((value) => String(value).toLowerCase())
      : ['var', 'theme', 'token'],
    tokenPattern:
      typeof options.tokenPattern === 'string' && options.tokenPattern.length > 0
        ? options.tokenPattern
        : '^--space-',
    unitStrategy: options.unitStrategy === 'exact' ? 'exact' : 'convert',
    units: resolveUnits(options),
  };
}

function buildTokenOptions(rawOptions) {
  const options = rawOptions || {};
  const scaleSelection = resolveScaleSelection(options, DEFAULT_SCALE);

  return {
    allowHairlines: options.allowHairlines !== false,
    allowNumericScale: options.allowNumericScale === true,
    baseFontSize:
      typeof options.baseFontSize === 'number' &&
      Number.isFinite(options.baseFontSize) &&
      options.baseFontSize > 0
        ? options.baseFontSize
        : 16,
    checkMathBounds: options.checkMathBounds === true,
    enforceInsideMathFunctions: options.enforceInsideMathFunctions === true,
    ignoreMathFunctionArguments: normalizeMathFunctionArgumentMap(options.ignoreMathFunctionArguments),
    ignoreValues: Array.isArray(options.ignoreValues)
      ? options.ignoreValues.map((value) => String(value).toLowerCase())
      : DEFAULT_IGNORE_KEYWORDS,
    invalidPreset: scaleSelection.invalidPreset,
    mathFunctionArguments: normalizeMathFunctionArgumentMap(options.mathFunctionArguments),
    note: normalizeNote(options.note),
    preset: scaleSelection.selectedPreset,
    presetNames: listScalePresetNames(),
    properties: resolvePropertyPatterns(options),
    propertyGroups: normalizePropertyGroups(options.propertyGroups),
    propertyScaleOverrides: buildPropertyScaleOverrides(options.propertyScales),
    groupScales: buildGroupScales(options.scales),
    scale: scaleSelection.scale,
    scaleAuto: isAutoScaleLiteral(options.scale),
    scaleSources: Array.isArray(options.scaleSources) ? options.scaleSources : [],
    tokenPatternExplicit: typeof options.tokenPattern === 'string' && options.tokenPattern.length > 0,
    tailwindConfigPath:
      typeof options.tailwindConfigPath === 'string' && options.tailwindConfigPath.length > 0
        ? options.tailwindConfigPath
        : null,
    tokenFunctions: Array.isArray(options.tokenFunctions)
      ? options.tokenFunctions.map((value) => String(value).toLowerCase())
      : ['var', 'theme', 'token'],
    tokenMap:
      options.tokenMap && typeof options.tokenMap === 'object'
        ? options.tokenMap
        : {},
    tokenMapFile:
      typeof options.tokenMapFile === 'string' && options.tokenMapFile.length > 0
        ? options.tokenMapFile
        : null,
    tokenMapFromCssCustomProperties: options.tokenMapFromCssCustomProperties === true,
    tokenMapFromTailwindSpacing: options.tokenMapFromTailwindSpacing === true,
    tokenPattern:
      typeof options.tokenPattern === 'string' && options.tokenPattern.length > 0
        ? options.tokenPattern
        : '^--space-',
    unitStrategy: options.unitStrategy === 'exact' ? 'exact' : 'convert',
    units: resolveUnits(options),
  };
}

/**
 * Per-property scale lookup with a cache, because a stylesheet repeats the
 * same few properties thousands of times and normalising a scale is not free.
 */
function createPropertyScaleResolver(options) {
  const cache = new Map();
  return (prop) => {
    const cached = cache.get(prop);
    if (cached) {
      return cached;
    }
    const { group, scale: selectedScale } = resolvePropertyScaleEntry(prop, options);
    const state = {
      group,
      scaleByUnit: normalizeScaleByUnit(selectedScale),
      scalePx: normalizeScale(selectedScale, options.baseFontSize),
    };
    cache.set(prop, state);
    return state;
  };
}

function resolvePropertyScale(prop, options) {
  return resolvePropertyScaleEntry(prop, options).scale;
}

/**
 * The scale a property is checked against, most specific first: a
 * `propertyScales` entry for the property, then the `scales` entry for its
 * group, then `scale`. `group` is set only when `scales` supplied it, so a
 * message can say which scale it means.
 */
function resolvePropertyScaleEntry(prop, options) {
  for (const override of options.propertyScaleOverrides || []) {
    if (override.matcher instanceof RegExp) {
      if (override.matcher.global || override.matcher.sticky) {
        override.matcher.lastIndex = 0;
      }

      if (override.matcher.test(prop)) {
        return { group: null, scale: override.scale };
      }

      continue;
    }

    if (String(override.matcher).toLowerCase() === prop.toLowerCase()) {
      return { group: null, scale: override.scale };
    }
  }

  const group = propertyKindOf(prop);
  const groupScale = group && options.groupScales ? options.groupScales[group] : null;
  if (groupScale && Array.isArray(groupScale.scale)) {
    return { group, scale: groupScale.scale };
  }

  return { group: null, scale: options.scale };
}

module.exports = {
  MAX_NOTE_LENGTH,
  isNote,
  normalizeNote,
  withNote,
  NO_OFFSCALE_TRANSFORM_POSSIBLE_OPTIONS,
  NO_OFFSCALE_TRANSFORM_VALIDATION_SCHEMA,
  PREFER_TOKEN_POSSIBLE_OPTIONS,
  PREFER_TOKEN_VALIDATION_SCHEMA,
  USE_SCALE_POSSIBLE_OPTIONS,
  USE_SCALE_VALIDATION_SCHEMA,
  buildGroupScales,
  buildScaleOptions,
  buildTokenOptions,
  SCALED_GROUPS,
  createPropertyScaleResolver,
  isGroupScalesMap,
  isPlainObject,
  isScaleEntry,
  resolvePropertyScale,
};
