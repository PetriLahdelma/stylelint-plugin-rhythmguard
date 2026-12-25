'use strict';

const stylelint = require('stylelint');
const valueParser = require('postcss-value-parser');
const {
  formatLength,
  isHairlineLength,
  nearestScaleValues,
  nearestText,
  numbersEqual,
  parseLengthToken,
  pxAside,
  pxOnScale,
  toPx,
} = require('../../core/length');
const {
  buildScaleOptions,
  createPropertyScaleResolver,
} = require('../../core/options');
const {
  blankBlockComments,
  collectMathBounds,
  declarationValueSource,
  isBoundFunction,
  isKeyword,
  isMathFunction,
  propertyMatches,
  sassOperandNodes,
  shouldLintMathArgument,
  skipTokenFunction,
  varName,
  walkRootValueNodes,
  walkTransformTranslateNodes,
  writeDeclarationValue,
  writeValueEdits,
} = require('../../core/value-nodes');

const {
  autoScaleFallbackNote,
  detectUnitLadderFor,
  loaderWarningsNote,
  collectTokenDefinitions,
  withResolvedScale,
} = require('../../core/scale-inference');
const { createScssVariableResolver, evaluateScssValueList } = require('../../core/token-sources');

const { createTokenRegex, reportInvalidPreset, reportProblem, reportValueNode } = require('../report');
const { decisionFor, loadRcDecisionWarnings, loadRcDecisions } = require('../../core/decisions');
const { replacementFor, tokenHoldsNote, tokenIndexFromDefinitions } = require('../../core/token-index');
const { validatePrimary, validateUseScaleSecondaryOptions } = require('../validate');
const { formatMultiplier, multiplierInCalc, onLadder } = require('../../core/unit-ladder');

const ruleName = 'rhythmguard/use-scale';

const messages = stylelint.utils.ruleMessages(ruleName, {
  // A multiplier of a unit ladder's base that is not one of its steps (unitLadder).
  rejectedMultiplier: (value, unit, lower, upper, note = '') =>
    `Unexpected multiplier "${value}" of var(${unit}). Use a step of the var(${unit}) ladder (${nearestText(lower, upper)}).${note ? ` ${note}` : ''}`,
  // A literal length where spacing is written as multiples of an unfixed unit (unitLadder).
  rejectedLength: (value, unit, steps, note = '') =>
    `Unexpected length "${value}". Spacing here is a multiple of var(${unit}); write calc(var(${unit}) * N) with N one of ${steps}.${note ? ` ${note}` : ''}`,
  invalidPreset: (presetName, presetNames) =>
    `Unknown scale preset "${presetName}". Available presets: ${presetNames.join(', ')}.`,
  rejected: (value, lower, upper, note = '', position = null, aside = '', group = null) =>
    `Unexpected off-scale ${position ? `${position} "${value}"${aside}` : `value "${value}"`}. Use ${group ? `${group} ` : ''}scale values (${nearestText(lower, upper)}).${note ? ` ${note}` : ''}`,
  // A value the options forbid outright has no nearest scale value to name (issue #274).
  rejectedNegative: (value, note = '', position = null) =>
    `Unexpected ${position || 'value'} "${value}". Negative values are disabled for this rule.${note ? ` ${note}` : ''}`,
  rejectedPercentage: (value, note = '', position = null) =>
    `Unexpected ${position || 'value'} "${value}". Percentages are disabled for this rule.${note ? ` ${note}` : ''}`,
});

// Passed as `nearest` for a value that `allowNegative` or `allowPercentages` forbids.
const FORBIDDEN_NEGATIVE = Object.freeze({ forbidden: 'negative' });
const FORBIDDEN_PERCENTAGE = Object.freeze({ forbidden: 'percentage' });



/** Decisions from .rhythmguardrc.json; an invalid section is reported once and ignored. */
function readDecisions(options, { result, root }) {
  if (!options.readDecisions) {
    return [];
  }
  try {
    return loadRcDecisions(process.cwd(), { baseFontSize: options.baseFontSize });
  } catch (error) {
    reportProblem(error.message, { result, root, ruleName });
    return [];
  }
}

function checkLengthValue({
  avoidTokens = [],
  decl,
  evaluated = null,
  fixable = true,
  node,
  options,
  report,
  scaleByUnit,
  scalePx,
}) {
  // `evaluated` is a length that came from a Sass expression; the node's text is
  // the expression, which is reported but never rewritten.
  const parsedLength = evaluated || parseLengthToken(node.value);

  if (!parsedLength) {
    return false;
  }

  if (parsedLength.number === 0) {
    return false;
  }

  if (parsedLength.unit === '') {
    return false;
  }

  if (parsedLength.unit === '%') {
    if (options.allowPercentages) {
      return false;
    }

    report(node.value, decl, node, FORBIDDEN_PERCENTAGE);
    return false;
  }

  if (options.allowHairlines && isHairlineLength(parsedLength, options.baseFontSize)) {
    return false;
  }

  if (!options.allowNegative && parsedLength.number < 0) {
    report(node.value, decl, node, FORBIDDEN_NEGATIVE);
    return false;
  }

  if (
    parsedLength.unit &&
    parsedLength.unit !== '%' &&
    !options.units.includes(parsedLength.unit)
  ) {
    return false;
  }

  const decidedPx = toPx(Math.abs(parsedLength.number), parsedLength.unit, options.baseFontSize);
  const decision = decidedPx === null ? null : decisionFor(decidedPx, decl.prop, options.decisions, parsedLength.unit);
  if (decision && (decision.decision === 'adopt' || decision.decision === 'allow')) {
    return false;
  }

  if (options.unitStrategy === 'exact') {
    const unit = parsedLength.unit || 'px';
    const unitScale = scaleByUnit.get(unit);

    if (!unitScale || unitScale.length === 0) {
      return false;
    }

    const absoluteValue = Math.abs(parsedLength.number);
    const isOnScale = unitScale.some((entry) => numbersEqual(entry, absoluteValue));
    if (isOnScale) {
      return false;
    }

    const nearest = nearestScaleValues(absoluteValue, unitScale);
    if (!nearest) {
      return false;
    }

    const fixedValue = options.fixToScale && fixable
      ? replacementFor(parsedLength, nearest.nearest, options, decl.prop, avoidTokens, decl)
      : null;

    report(node.value, decl, node, nearest, fixedValue, unit, evaluated ? evaluatedNote(evaluated, options) : '');
    return true;
  }

  const pxValue = toPx(Math.abs(parsedLength.number), parsedLength.unit, options.baseFontSize);

  if (pxValue === null) {
    return false;
  }

  const isOnScale = pxOnScale(scalePx, pxValue, parsedLength.unit, options.baseFontSize);
  if (isOnScale) {
    return false;
  }

  const nearest = nearestScaleValues(pxValue, scalePx);
  if (!nearest) {
    return false;
  }

  const fixedValue = options.fixToScale && fixable
    ? replacementFor(parsedLength, nearest.nearest, options, decl.prop, avoidTokens, decl)
    : null;

  report(node.value, decl, node, nearest, fixedValue, 'px', evaluated ? evaluatedNote(evaluated, options) : '');
  return true;
}

/** What a Sass expression came to, so the reader sees the number the scale was checked against. */
function evaluatedNote(evaluated, options) {
  const px = toPx(evaluated.number, evaluated.unit, options.baseFontSize);
  return px === null ? '' : `Evaluates to ${formatLength(px, 'px')}.`;
}

/**
 * Sass values (`$spacer * .3`, `math.div($spacer, 2)`, `$y $x`) are evaluated
 * with the file's own variables first and the project's spacing tokens second,
 * and each term is checked like a literal. Terms that do not resolve are left
 * alone, as they always were.
 */
function checkSassValue({ decl, options, report, resolveVariable, scaleByUnit, scalePx }) {
  // Offsets are offsets into the value as written, comments included (issue #233).
  const source = declarationValueSource(decl);
  const terms = evaluateScssValueList(blankBlockComments(source.parseText), resolveVariable, new Set());
  if (!terms) {
    // Not fully evaluable (an unknown variable, interpolation, a keyword): the
    // literal walk below still checks the plain lengths in the value.
    return false;
  }
  // Fixes are collected as spans of the written value and written once at the
  // end. Stylelint orders the warnings by position.
  const edits = [];
  for (const term of [...terms].reverse()) {
    if (!term.unit || term.number === 0) {
      continue;
    }
    const node = {
      sourceIndex: term.start,
      type: 'word',
      get value() { return source.text.slice(term.start, term.end); },
      // The fix writes into the declaration at the term's span.
      set value(replacement) { edits.push({ end: term.end, start: term.start, text: replacement }); },
    };
    checkLengthValue({
      decl,
      evaluated: { number: term.number, unit: term.unit },
      // A term that is a plain literal keeps its autofix; an expression is only reported.
      fixable: parseLengthToken(term.text) !== null,
      node,
      options,
      report,
      scaleByUnit,
      scalePx,
    });
  }
  writeValueEdits(decl, source, edits);
  return true;
}

const ruleFunction = (primary, secondaryOptions) => {
  return (root, result) => {
    const valid = validatePrimary(result, ruleName, primary);

    if (!valid) {
      return;
    }

    const validSecondaryOptions = validateUseScaleSecondaryOptions(
      result,
      ruleName,
      secondaryOptions,
    );
    if (!validSecondaryOptions) {
      return;
    }

    const options = buildScaleOptions(secondaryOptions);
    reportInvalidPreset(options, { message: messages.invalidPreset, result, root, ruleName });
    options.decisions = readDecisions(options, { result, root });
    withResolvedScale(options, root);

    const tokenRegex = createTokenRegex(options.tokenPattern, { result, root, ruleName });
    if (options.fixWith === 'token') {
      options.tokenIndex = tokenIndexFromDefinitions(
        collectTokenDefinitions({
          baseFontSize: options.baseFontSize,
          root,
          scaleSources: options.scaleSources,
          tokenPattern: options.tokenPatternExplicit ? options.tokenPattern : null,
          tokenRegex,
        }),
        options.baseFontSize,
      );
    }

    // The scale as multiples of an unfixed unit, such as --gap: calc(1rlh - 1rex).
    // With "auto" a fallback px scale is not the project's, so literal lengths
    // are reported against the ladder instead of the fallback.
    const ladder = resolveUnitLadder(options, root);

    // The fallback note and any loader warning ride on the first message in the file (cq-05).
    const rcWarnings = options.readDecisions ? loadRcDecisionWarnings(process.cwd(), { baseFontSize: options.baseFontSize }) : [];
    let fallbackNote = ladder && ladder.lengths
      ? loaderWarningsNote(rcWarnings, null)
      : [autoScaleFallbackNote(options.scaleInference), loaderWarningsNote(rcWarnings, options.scaleInference)].filter(Boolean).join(' ');
    const takeNote = () => {
      const note = [fallbackNote, options.note].filter(Boolean).join(' ');
      fallbackNote = '';
      return note;
    };
    const getScaleStateForProperty = createPropertyScaleResolver(options);

    const report = (value, decl, node, nearest, fixedValue = null, nearestUnit = 'px', extraNote = '', position = null) => {
      let message;
      if (nearest.forbidden) {
        const note = [fallbackNote, extraNote, options.note].filter(Boolean).join(' ');
        message = nearest.forbidden === 'negative'
          ? messages.rejectedNegative(value, note, position)
          : messages.rejectedPercentage(value, note, position);
      } else {
        const tokenNote = tokenHoldsNote(fixedValue, formatLength(nearest.nearest, nearestUnit), String(value).trim().startsWith('-'));
        message = messages.rejected(value, formatLength(nearest.lower, nearestUnit), formatLength(nearest.upper, nearestUnit), [fallbackNote, tokenNote, extraNote, options.note].filter(Boolean).join(' '), position, position ? pxAside(value, options.baseFontSize) : '', getScaleStateForProperty(decl.prop.toLowerCase()).group);
      }
      reportValueNode({
        decl,
        message,
        node,
        replacement: fixedValue,
        result,
        ruleName,
      });
      fallbackNote = '';
    };

    // Built on the first Sass value seen, so plain CSS pays nothing.
    let resolveSassVariable = null;
    const sassResolver = () => {
      if (!resolveSassVariable) {
        const definitions = collectTokenDefinitions({ baseFontSize: options.baseFontSize, root, scaleSources: options.scaleSources, tokenRegex });
        resolveSassVariable = createScssVariableResolver(root.source && root.source.input ? root.source.input.css : '', (name) => {
          const definition = definitions.get(`$${name}`);
          const first = definition ? [...definition.values][0] : null;
          const parsed = first ? parseLengthToken(String(first).trim()) : null;
          return parsed && parsed.unit ? { number: parsed.number, unit: parsed.unit } : null;
        });
      }
      return resolveSassVariable;
    };

    // Built on the first var() that checkCustomProperties follows.
    let customProperties = null;
    const declarationsOf = (name, anchor) => {
      if (!customProperties) {
        customProperties = customPropertyIndex(root);
      }
      return reachingDeclarations(name, anchor, customProperties);
    };

    root.walkDecls((decl) => {
      const prop = decl.prop.toLowerCase();
      if (prop.startsWith('--') || prop.startsWith('$')) {
        return;
      }

      if (!propertyMatches(prop, options.properties)) {
        return;
      }

      const { scaleByUnit, scalePx } = getScaleStateForProperty(prop);

      if (decl.value.includes('$') && checkSassValue({ decl, options, report, resolveVariable: sassResolver(), scaleByUnit, scalePx })) {
        return;
      }

      const source = declarationValueSource(decl);
      const parsed = valueParser(source.parseText);
      // Operands of a Sass expression that did not resolve are reported, never rewritten (issue #234).
      const sassOperands = sassOperandNodes(parsed, decl.value);

      /**
       * Walks the written value, or with `at` the value of a custom property the
       * declaration reads: its findings then sit on the var() at `at`, carry
       * `note` and are never fixed, since the length lives in another declaration.
       */
      const walkValue = (value, { anchor = decl, at = null, chain = [], note = '', translate = false } = {}) => {
        const place = (node) => at || node;
        const fixable = (node) => !at && !sassOperands.has(node);
        const withNote = (text) => [text, note].filter(Boolean).join(' ');
        const reportHere = (text, d, node, nearest, fixedValue, unit, extraNote, position) =>
          report(text, decl, place(node), nearest, at ? null : fixedValue, unit, withNote(extraNote), position);

        // The bounds of clamp(), min() and max() are checked in translate
        // functions as anywhere else (issue #272).
        const checkedBounds = new Set();
        const visit = (node, context) => {
          if (node.type === 'function' && ladder) {
            const found = multiplierInCalc(node, ladder.unit);
            if (found) {
              if (!onLadder(found.multiplier, ladder.multipliers)) {
                const nearest = nearestScaleValues(Math.abs(found.multiplier), ladder.multipliers);
                reportValueNode({
                  decl,
                  message: messages.rejectedMultiplier(found.label, ladder.unit, formatMultiplier(nearest.lower), formatMultiplier(nearest.upper), withNote(takeNote())),
                  node: place(found.numberNode),
                  // A snapped multiplier moves layout like a snapped length; division is reported, not rewritten.
                  replacement: options.fixToScale && found.fixable && fixable(found.numberNode) ? formatMultiplier(nearest.nearest) : null,
                  result,
                  ruleName,
                });
              }
              return true;
            }
          }

          if (node.type === 'word' && ladder && ladder.lengths && !(context.tokenFallbackOf && context.tokenFallbackOf.length > 0)) {
            const length = parseLengthToken(node.value);
            if (length && length.number !== 0 && length.unit && length.unit !== '%' && options.units.includes(length.unit)
              && !(options.allowHairlines && isHairlineLength(length, options.baseFontSize))
              && !isKeyword(node.value, options.ignoreValues)) {
              reportValueNode({
                decl,
                message: messages.rejectedLength(node.value, ladder.unit, ladder.multipliers.map(formatMultiplier).join(', '), withNote(takeNote())),
                node: place(node),
                result,
                ruleName,
              });
            }
            return false;
          }

          if (node.type === 'function') {
            const skipToken = skipTokenFunction(node, options.tokenFunctions, tokenRegex);
            if (skipToken) {
              return skipToken;
            }

            // A custom property declared in this file is checked through the
            // var() that reads it; the fallback is still walked as before.
            if (options.checkCustomProperties && node.value.toLowerCase() === 'var' && shouldLintMathArgument(context, options)) {
              const name = varName(node);
              if (name.startsWith('--') && !chain.includes(name)) {
                const target = at || { sourceIndex: node.sourceIndex, value: source.text.slice(node.sourceIndex, node.sourceEndIndex) };
                const nextChain = [...chain, name];
                for (const custom of declarationsOf(name, anchor)) {
                  walkValue(valueParser(custom.value), { anchor: custom, at: target, chain: nextChain, note: customPropertyNote(nextChain, custom) });
                }
              }
              return false;
            }

            if (options.checkMathBounds && isBoundFunction(node)) {
              for (const bound of collectMathBounds(node)) {
                if (checkedBounds.has(bound.node)) {
                  continue;
                }
                checkedBounds.add(bound.node);
                if (isKeyword(bound.node.value, options.ignoreValues)) {
                  continue;
                }
                const boundReport = (text, d, n, nearest, fixed, unit, extra) => reportHere(text, d, n, nearest, fixed, unit, extra, bound.position);
                checkLengthValue({ avoidTokens: context.tokenFallbackOf, decl, fixable: fixable(bound.node), node: bound.node, options, report: boundReport, scaleByUnit, scalePx });
              }
            }

            if (
              isMathFunction(node.value) &&
              !options.enforceInsideMathFunctions
            ) {
              return true;
            }

            return false;
          }

          if (node.type !== 'word' || checkedBounds.has(node)) {
            return false;
          }

          if (isKeyword(node.value, options.ignoreValues)) {
            return false;
          }

          if (!shouldLintMathArgument(context, options)) {
            return false;
          }

          checkLengthValue({
            avoidTokens: context.tokenFallbackOf,
            decl,
            fixable: fixable(node),
            node,
            options,
            report: reportHere,
            scaleByUnit,
            scalePx,
          });

          return false;
        };

        if (translate) {
          walkTransformTranslateNodes(value, visit);
        } else {
          walkRootValueNodes(value, visit);
        }
      };

      walkValue(parsed, { translate: prop === 'transform' });

      writeDeclarationValue(decl, source, parsed);
    });
  };
};

/** The custom properties declared in the linted file, by name, in source order. */
function customPropertyIndex(root) {
  const index = new Map();
  root.walkDecls((decl) => {
    if (!decl.prop.startsWith('--')) {
      return;
    }
    const declarations = index.get(decl.prop);
    if (declarations) {
      declarations.push(decl);
    } else {
      index.set(decl.prop, [decl]);
    }
  });
  return index;
}

/**
 * The declarations of `name` a var() in `anchor` can read: the last one in the
 * nearest rule or at-rule around `anchor` that declares it, or else one per
 * distinct value declared anywhere in the file, since any of them may reach
 * the element.
 */
function reachingDeclarations(name, anchor, index) {
  const declarations = index.get(name);
  if (!declarations) {
    return [];
  }
  for (let container = anchor.parent; container; container = container.parent) {
    const own = declarations.filter((declaration) => declaration.parent === container);
    if (own.length > 0) {
      return [own[own.length - 1]];
    }
  }
  const values = new Set();
  return declarations.filter((declaration) => {
    const value = declaration.value.trim();
    if (values.has(value)) {
      return false;
    }
    values.add(value);
    return true;
  });
}

/** Where a length read through var() was declared: "From --base on line 2, through --gap." */
function customPropertyNote(chain, declaration) {
  const line = declaration.source && declaration.source.start ? declaration.source.start.line : null;
  const through = chain.length > 1 ? `, through ${chain.slice(0, -1).join(', ')}` : '';
  return `From ${chain[chain.length - 1]}${line ? ` on line ${line}` : ''}${through}.`;
}

/**
 * The unit ladder the rule checks, or null. "auto" reads it from the linted
 * stylesheet, `scaleSources` and the rc's token sources; with `scale: "auto"`
 * falling back (no px scale found), literal lengths are checked against it too.
 */
function resolveUnitLadder(options, root) {
  if (!options.unitLadder) {
    return null;
  }
  if (!options.unitLadder.auto) {
    return options.unitLadder;
  }
  const inference = options.scaleInference || null;
  const detected = (inference && inference.unitLadder) || detectUnitLadderFor({ root, scaleSources: options.scaleSources });
  if (!detected) {
    return null;
  }
  return {
    lengths: Boolean(options.scaleAuto && inference && inference.source === 'fallback'),
    multipliers: detected.multipliers,
    unit: detected.unit,
  };
}

ruleFunction.ruleName = ruleName;
ruleFunction.messages = messages;
ruleFunction.meta = {
  fixable: true,
  url: 'https://github.com/PetriLahdelma/stylelint-plugin-rhythmguard/blob/main/docs/rules/use-scale.md',
};

module.exports = stylelint.createPlugin(ruleName, ruleFunction);
module.exports.ruleName = ruleName;
module.exports.messages = messages;
module.exports.meta = ruleFunction.meta;
