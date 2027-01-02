'use strict';

function histBar(count, maxCount) {
  const width = 30;
  const filled = Math.round((count / maxCount) * width);
  return '█'.repeat(filled) + '░'.repeat(width - filled);
}

function scoreBar(pct) {
  const width = 20;
  const filled = Math.round((pct / 100) * width);
  return '█'.repeat(filled) + '░'.repeat(width - filled);
}

function truncate(value, maxLength) {
  if (value.length <= maxLength) {
    return value;
  }

  return `…${value.slice(value.length - maxLength + 1)}`;
}

/** Plain Markdown text, safe in a table cell: pipes and backticks escaped, one line. */
function escapeMarkdown(value) {
  return String(value).replace(/\r?\n/g, ' ').replace(/\|/g, '\\|').replace(/`/g, '\\`');
}

/**
 * A Markdown code span holding `value` verbatim. A backslash does not escape
 * anything inside a code span, so a backtick in the value is kept by a fence
 * one backtick longer than the longest run in it, padded with a space when the
 * value starts or ends with a backtick (CommonMark strips one space from each
 * side). In a table cell a pipe is still escaped, as GFM reads `\|` before it
 * finds code spans (#285).
 */
function markdownCode(value, { table = false } = {}) {
  let text = String(value).replace(/\r?\n/g, ' ');
  if (table) {
    text = text.replace(/\|/g, '\\|');
  }
  const longestRun = Math.max(0, ...(text.match(/`+/g) || []).map((run) => run.length));
  const fence = '`'.repeat(longestRun + 1);
  const pad = /^`|`$/.test(text) || (/^ /.test(text) && / $/.test(text) && text.trim() !== '') ? ' ' : '';
  return `${fence}${pad}${text}${pad}${fence}`;
}

/** markdownCode for a table cell. */
function tableCode(value) {
  return markdownCode(value, { table: true });
}

function escapeHtml(value) {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/**
 * "N new", and when some of them are token debt, how many are drift and how
 * many token debt: --fail-on-new-drift counts only the drift (dx-08).
 */
function newFindingsPhrase(baseline) {
  const total = baseline.newFindingsCount;
  const debt = Number.isInteger(baseline.newTokenDebtCount) ? baseline.newTokenDebtCount : 0;
  if (debt === 0) {
    return `${total} new`;
  }
  return `${total} new (${total - debt} drift, ${debt} token debt)`;
}

/** "312 (styled-components 300, Emotion 12)", or null when every style was where the audit reads. */
function unreadStylesPhrase(report) {
  const unread = report.scanned && report.scanned.unreadStyles;
  if (!unread || unread.files === 0) {
    return null;
  }
  const sources = Object.entries(unread.sources);
  return `${unread.files} (${sources.map(([name, count]) => (sources.length > 1 ? `${name} ${count}` : name)).join(', ')})`;
}

/**
 * True when the run read no stylesheet, found nothing in class strings, and
 * the project keeps its styles where the audit does not look. The 100% the
 * score then computes says nothing about those styles, so no output shows it.
 */
function cleanlinessNotMeasured(report) {
  return unreadStylesPhrase(report) !== null && (report.cssFilesScanned || 0) === 0 && (report.totalWarnings || 0) === 0;
}

module.exports = {
  cleanlinessNotMeasured,
  escapeHtml,
  escapeMarkdown,
  histBar,
  markdownCode,
  newFindingsPhrase,
  tableCode,
  scoreBar,
  truncate,
  unreadStylesPhrase,
};
