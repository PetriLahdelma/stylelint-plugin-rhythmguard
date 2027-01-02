'use strict';

/**
 * Whether a project has a Next.js app, and where. One answer for the
 * quickstart and `init`, which ignore the app's build output. At a monorepo
 * root the workspace packages count too: the config sits next to the app.
 */
const fs = require('node:fs');
const path = require('node:path');

const { workspaceDirs } = require('./workspaces');

const NEXT_CONFIG_FILES = ['next.config.js', 'next.config.mjs', 'next.config.ts'];

/**
 * `{ nextjs, packages }` for the project in `root`. `packages` are the
 * workspace packages with a Next.js config, empty when the root has one.
 */
function detectNextjs(root) {
  const uses = (dir) => NEXT_CONFIG_FILES.some((file) => fs.existsSync(path.join(root, dir, file)));
  if (uses('')) {
    return { nextjs: true, packages: [] };
  }
  const packages = workspaceDirs(root).filter(uses);
  return { nextjs: packages.length > 0, packages };
}

module.exports = { detectNextjs };
