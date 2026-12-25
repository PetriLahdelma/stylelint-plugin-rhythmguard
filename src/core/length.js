'use strict';

const LENGTH_RE = /^(-?(?:\d+|\d*\.\d+))(?:([a-zA-Z%]+))?$/i;
const EPSILON = 0.0001;

function parseLengthToken(rawValue) {
  if (typeof rawValue !== 'string') {
    return null;
  }

  const value = rawValue.trim();
  const match = value.match(LENGTH_RE);

  if (!match) {
    return null;
  }

  const number = Number(match[1]);
  const unit = (match[2] || '').toLowerCase();

  if (!Number.isFinite(number)) {
    return null;
  }

  return { number, raw: value, unit };
}

/**
 * A hairline is a non-zero length that resolves to one CSS pixel or less:
 * 1px, -1px, 0.5px, 0.0625rem. Such values compensate for a border width or a
 * rendering quirk; they are not spacing decisions, so the scale rules exempt
 * them by default (`allowHairlines`).
 */
function isHairlineLength(parsedLength, baseFontSize) {
  if (!parsedLength || parsedLength.number === 0 || parsedLength.unit === '%') {
    return false;
  }

  const px = toPx(Math.abs(parsedLength.number), parsedLength.unit || 'px', baseFontSize);
  return px !== null && px > 0 && px <= 1;
}

/**
 * Whether a length follows the font size of the element it is set on. toPx()
 * reads em through the root size, which is right only where the two match:
 * good enough to report a value, never to rewrite it (fix-04).
 */
function followsElementFontSize(unit) {
  return unit === 'em';
}

/** The number of a value written in em, without its sign; null for any other value. */
function emNumber(value) {
  const parsed = parseLengthToken(value);
  return parsed && followsElementFontSize(parsed.unit) ? Math.abs(parsed.number) : null;
}

function toPx(number, unit, baseFontSize) {
  if (unit === '' || unit === 'px') {
    return number;
  }

  if (unit === 'rem' || unit === 'em') {
    return number * baseFontSize;
  }

  return null;
}

function fromPx(pxValue, unit, baseFontSize) {
  if (unit === '' || unit === 'px') {
    return pxValue;
  }

  if (unit === 'rem' || unit === 'em') {
    return pxValue / baseFontSize;
  }

  return null;
}

function formatNumber(value) {
  if (Math.abs(value) < EPSILON) {
    return '0';
  }

  // String() already prints the shortest form (1.5, not 1.50). The old
  // trailing-zero strip also turned 30 into 3 and 100 into 1.
  const rounded = Math.round(value * 10000) / 10000;
  return String(rounded);
}

function formatLength(number, unit) {
  if (number === 0) {
    if (unit === 'px') {
      return '0px';
    }

    if (unit === 'rem' || unit === 'em' || unit === '') {
      return '0';
    }
  }

  return `${formatNumber(number)}${unit}`;
}

function numbersEqual(a, b) {
  return Math.abs(a - b) < EPSILON;
}

/**
 * Whether a px value is one of the scale steps. A fix writes rem and em with
 * four decimals, so at a base font size other than 16 the written value can
 * sit up to half a unit in the fourth decimal off the step: 0.6667rem at an
 * 18px base is 12.0006px. For those units the comparison allows exactly that
 * much, so a value a fix wrote is on the scale on the next run (issue #224).
 */
function pxOnScale(scalePx, px, unit, baseFontSize) {
  const tolerance = unit === 'rem' || unit === 'em'
    ? EPSILON + 0.00005 * Math.abs(baseFontSize)
    : EPSILON;
  return scalePx.some((entry) => Math.abs(entry - px) < tolerance);
}

function normalizeScale(scale, baseFontSize) {
  const normalized = [];

  for (const entry of scale) {
    if (typeof entry === 'number') {
      normalized.push(entry);
      continue;
    }

    const parsed = parseLengthToken(String(entry));
    if (!parsed) {
      continue;
    }

    const px = toPx(parsed.number, parsed.unit, baseFontSize);
    if (px !== null) {
      normalized.push(px);
    }
  }

  return [...new Set(normalized)].sort((a, b) => a - b);
}

function normalizeScaleByUnit(scale) {
  const byUnit = new Map();

  for (const entry of scale) {
    if (typeof entry === 'number') {
      const key = 'px';
      if (!byUnit.has(key)) {
        byUnit.set(key, []);
      }

      byUnit.get(key).push(entry);
      continue;
    }

    const parsed = parseLengthToken(String(entry));
    if (!parsed) {
      continue;
    }

    const unit = parsed.unit || 'px';
    if (!byUnit.has(unit)) {
      byUnit.set(unit, []);
    }

    byUnit.get(unit).push(parsed.number);
  }

  for (const [unit, values] of byUnit.entries()) {
    byUnit.set(
      unit,
      [...new Set(values)].sort((a, b) => a - b),
    );
  }

  return byUnit;
}

function nearestScaleValues(target, scale) {
  if (scale.length === 0) {
    return null;
  }

  let lower = scale[0];
  let upper = scale[scale.length - 1];

  for (const value of scale) {
    if (value <= target) {
      lower = value;
    }

    if (value >= target) {
      upper = value;
      break;
    }
  }

  const nearest =
    Math.abs(target - lower) <= Math.abs(upper - target) ? lower : upper;

  return {
    lower,
    nearest,
    upper,
  };
}

/**
 * "nearest: 12px or 16px" for a value between two steps, "nearest: 14px" for a
 * value below the smallest step or above the largest, where both are the same.
 */
function nearestText(lower, upper) {
  return lower === upper ? `nearest: ${lower}` : `nearest: ${lower} or ${upper}`;
}

/**
 * The replacement text for an off-scale length, or null when the value's unit
 * is not one the rule may rewrite. Keeps the sign, and with the `exact` unit
 * strategy keeps the unit as written instead of converting through px.
 */
function fixedLengthValue(parsedLength, nearestPx, { baseFontSize, unitStrategy, units }) {
  const unit = parsedLength.unit || 'px';
  if (unit === '%' || !units.includes(unit)) {
    return null;
  }

  const signedNearest = parsedLength.number < 0 ? -Math.abs(nearestPx) : nearestPx;
  if (unitStrategy === 'exact') {
    return formatLength(signedNearest, unit);
  }

  const converted = fromPx(signedNearest, unit, baseFontSize);
  return converted === null ? null : formatLength(converted, unit);
}

/** " (16.8px)" after a bound written in rem or em, so the reader sees what was compared. */
function pxAside(value, baseFontSize) {
  const parsed = parseLengthToken(value);
  if (!parsed || !parsed.unit || parsed.unit === 'px' || parsed.unit === '%') {
    return '';
  }
  const px = toPx(Math.abs(parsed.number), parsed.unit, baseFontSize);
  return px === null ? '' : ` (${formatLength(parsed.number < 0 ? -px : px, 'px')})`;
}

module.exports = {
  emNumber,
  nearestText,
  fixedLengthValue,
  followsElementFontSize,
  formatLength,
  formatNumber,
  fromPx,
  isHairlineLength,
  nearestScaleValues,
  normalizeScale,
  normalizeScaleByUnit,
  numbersEqual,
  parseLengthToken,
  pxAside,
  pxOnScale,
  toPx,
};
