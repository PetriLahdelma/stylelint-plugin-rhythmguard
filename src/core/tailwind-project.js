'use strict';

/**
 * Whether a project uses Tailwind, which major, and where its config is. One
 * answer for the quickstart, `init`, the agent block and the audit's fallback
 * scale. At a monorepo root the workspace packages count too: the root
 * package.json of most monorepos does not name Tailwind.
 */
const fs = require('node:fs');
const path = require('node:path');

const { readPackageJson, readPnpmWorkspace, workspaceDirs } = require('./workspaces');

const TAILWIND_CONFIG_FILES = ['tailwind.config.js', 'tailwind.config.cjs', 'tailwind.config.mjs', 'tailwind.config.ts'];

/** The Tailwind config in `dir` itself, or null. Found, never loaded. */
function findTailwindConfig(dir) {
  return TAILWIND_CONFIG_FILES.find((file) => fs.existsSync(path.join(dir, file))) || null;
}

function dependencies(pkg) {
  return { ...pkg.peerDependencies, ...pkg.devDependencies, ...pkg.dependencies };
}

function isTailwindDependency(name) {
  return name === 'tailwindcss' || name.startsWith('@tailwindcss/');
}

/** The major a package.json asks for, or null when it names none. `catalogs` resolves pnpm's `catalog:`. */
function tailwindMajor(pkg, catalogs = {}) {
  const deps = dependencies(pkg);
  if (deps['@tailwindcss/postcss'] || deps['@tailwindcss/vite']) {
    return 4;
  }
  let spec = deps.tailwindcss;
  if (!spec) {
    return null;
  }
  if (String(spec).startsWith('catalog:')) {
    const catalog = catalogs[String(spec).slice('catalog:'.length).trim() || 'default'];
    spec = catalog && catalog.tailwindcss;
  }
  const match = String(spec || '').match(/(\d+)/);
  return match ? Number(match[1]) : null;
}

/**
 * `{ tailwind, major, majors, packages, config, configs }` for the project in
 * `root`. `packages` are the workspace packages that use Tailwind, empty when
 * the root itself does. `major` is null when it is unknown or the packages
 * disagree; `config` is set only when there is exactly one to choose.
 */
function detectTailwind(root) {
  const { catalogs } = readPnpmWorkspace(root);
  const inspect = (dir) => {
    const pkg = readPackageJson(path.join(root, dir)) || {};
    const file = findTailwindConfig(path.join(root, dir));
    const major = tailwindMajor(pkg, catalogs);
    return {
      config: file && (dir === '' ? file : `${dir}/${file}`),
      dir,
      major,
      // `latest`, or a catalog that is not there: some version, not known which.
      unknown: major === null && Boolean(dependencies(pkg).tailwindcss),
      uses: file !== null || Object.keys(dependencies(pkg)).some(isTailwindDependency),
    };
  };

  const own = inspect('');
  const using = own.uses ? [own] : workspaceDirs(root).map(inspect).filter((entry) => entry.uses);
  const majors = [...new Set(using.map((entry) => entry.major).filter((major) => major !== null))].sort((a, b) => a - b);
  const major = majors.length === 1 && !using.some((entry) => entry.unknown) ? majors[0] : null;
  // Tailwind v4 reads its theme from CSS; a config file matters up to v3.
  const configs = major !== null && major < 4 ? using.map((entry) => entry.config).filter(Boolean) : [];
  return {
    config: configs.length === 1 ? configs[0] : null,
    configs,
    major,
    majors,
    packages: using.map((entry) => entry.dir).filter(Boolean),
    tailwind: using.length > 0,
  };
}

module.exports = { detectTailwind, findTailwindConfig, tailwindMajor };
