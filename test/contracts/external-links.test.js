'use strict';

/**
 * Files that pages outside this repository load by their path on main. Moving
 * one breaks a page nobody here can see: #429 moved docs/outreach/ and the
 * screenshots in a merged pull request of another project went blank.
 */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const root = path.join(__dirname, '..', '..');

const LINKED_FROM_OUTSIDE = [
  // https://github.com/materializecss/materialize/pull/670
  'docs/outreach/materialize-665/compare-light.png',
  'docs/outreach/materialize-665/compare-dark.png',
];

test('files that outside pages embed stay at their path', () => {
  for (const file of LINKED_FROM_OUTSIDE) {
    assert.ok(fs.existsSync(path.join(root, file)), `${file} is embedded by a page outside this repository`);
  }
});
