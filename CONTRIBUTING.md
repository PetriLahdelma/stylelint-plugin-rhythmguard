# Contributing to Rhythmguard

Thank you for being here. Rhythmguard is a small, opinionated tool with one job: keep spacing on a scale. Most of the useful work on it is small too, and a first contribution can land in an afternoon. This page tells you where the useful work is, how the checks run, and what to expect from review.

## Your first contribution

1. Pick an issue labelled [`good first issue`](https://github.com/PetriLahdelma/stylelint-plugin-rhythmguard/labels/good%20first%20issue) and say in a comment that you are taking it, so nobody duplicates the work. Each one names the files to touch and how to know you are done.
2. Open the repository in a [Codespace](https://codespaces.new/PetriLahdelma/stylelint-plugin-rhythmguard) (dependencies install themselves), or clone it locally as in [Getting set up](#getting-set-up).
3. Write the failing test, make the change, run `npm run check`.
4. Open a pull request. CI runs on it, and the maintainer replies within a week.

Questions, ideas and "is this a bug?" belong in [Discussions](https://github.com/PetriLahdelma/stylelint-plugin-rhythmguard/discussions); issues are for work with a clear "done when".

## Ways to contribute

**Report a false positive.** A finding your team considers wrong is the most valuable report we get. It is how percentages and hairlines stopped being findings. Open a [false-positive report](https://github.com/PetriLahdelma/stylelint-plugin-rhythmguard/issues/new?template=false-positive.yml) with the CSS or class string and your config. No fix required.

**Add a repository to the quiet benchmark.** The benchmark audits public design systems and fails CI when the findings change. Adding a repo is one JSON entry in `benchmarks/quiet/repos.json` plus `npm run bench:quiet -- --only <name>` to create its snapshot. Systems with tokens in unusual places are the most useful additions. When the scale ships in an npm package rather than in the repository, list it under `tokenPackages` with a pinned version (the package must be in `src/core/token-packages.json`); the bench installs it and measures the row against that ladder. The same results feed the dated [State of Spacing](./docs/STATE_OF_SPACING.md) editions, so every repository you add widens that report.

**Review a drift list.** Each benchmark repo has a list of findings that heuristics call real drift. Labelling them as real or as an allowance in `benchmarks/quiet/labels/<repo>.json` with a one-line reason turns a heuristic number into a reviewed one, and any systematic pattern you find becomes a candidate default.

**Teach inference a new token source.** Sass variables and maps, token packages, framework theme files. If your scale lives somewhere the tool cannot see, the fix is a parser in `src/core/token-sources.js` and a test.

**Improve a rule page.** Every rule has a page under `docs/rules/`. A clearer example or a missing edge case is a welcome PR.

**Contribute a community scale.** JSON files in `scales/community/`, scaffolded with `npm run scales:add -- --name my-team-scale --base 8 --steps 0,4,8,12,16,24,32` and checked with `npm run scales:validate`. Spec and policy in [`docs/COMMUNITY_SCALES.md`](./docs/COMMUNITY_SCALES.md).

The plan for the next nine months is in [`ROADMAP.md`](./ROADMAP.md), and every item there is an issue labelled [`roadmap`](https://github.com/PetriLahdelma/stylelint-plugin-rhythmguard/labels/roadmap) with a milestone. Items labelled `decision` are open questions with the evidence that will settle them; a comment with evidence is a contribution.

Issues labelled [`good first issue`](https://github.com/PetriLahdelma/stylelint-plugin-rhythmguard/labels/good%20first%20issue) are scoped for a first PR. [`help wanted`](https://github.com/PetriLahdelma/stylelint-plugin-rhythmguard/labels/help%20wanted) marks work the maintainer would like a second pair of hands on. If you want to work on something larger, open an issue first so we can agree the shape before you write code.

## Getting set up

```bash
git clone https://github.com/PetriLahdelma/stylelint-plugin-rhythmguard.git
cd stylelint-plugin-rhythmguard
npm ci
npm test
```

Node 20.19 or newer; `.nvmrc` pins 24 for development, so `nvm use` picks it up. A [dev container](./.devcontainer/devcontainer.json) gives the same setup in Codespaces or VS Code. No build step; the source runs as is. Tests use `node --test` through `scripts/test.mjs` and take about fifteen seconds. They are grouped by what they prove:

| Folder | Proves | Run one |
| --- | --- | --- |
| `test/unit/` | a core primitive (lengths, options, token sources, inference cache) | `node --test test/unit/length-format.test.js` |
| `test/rules/` | a Stylelint or ESLint rule end to end through the real linter | `node --test test/rules/use-scale.test.js` |
| `test/cli/` | a command as a user runs it, in a temp directory | `node --test test/cli/audit-cli.test.js` |
| `test/api/` | the programmatic audit API | |
| `test/contracts/` | what must stay true for consumers: package exports, CJS/ESM parity, layer rules, rule docs | `node --test test/contracts/architecture.test.js` |
| `test/compat/` | the Stylelint 16.7.0 floor | `npm run test:compat-floor` |
| `test/bench/` | the benchmark and report scripts | |

Put a new test where its subject lives. If it needs the real linter, it is a rule test; if it needs a temp directory and `spawnSync`, it is a CLI test; if it asserts something about the repository itself, it is a contract.

## The local gate

Run these before you push. They are what CI runs, so a green local run means a green PR. `npm run check` runs all three in order.

```bash
npm run lint        # eslint
npm run typecheck   # the published TypeScript declarations against a consumer file and the examples
npm test            # 600+ tests, on the Stylelint in the lockfile (17)
```

Optional, depending on what you touched:

```bash
npm run test:compat-floor      # Stylelint 16.7.0, the oldest supported
npm run test:pack-smoke        # pack all three packages and smoke-test each in a temp project
npm run scales:validate        # community scale JSON
npm run bench:quiet -- --check # findings on the benchmark repos must match snapshots
npm run build:agents           # after editing the block in docs/FOR_AGENTS.md
npm run build:playground       # after changing anything under src/ the rules use
npm run bench:agents -- --dry-run --limit 4   # the agent eval pipeline, no API key needed
```

The local gate runs on whatever Node you have installed; CI runs Node 22 against Stylelint 16.7.0, 16, 17 and 18, Node 24 and 26 against 18, Node 20 against Stylelint 17 (the full suite, since Node 20.19 is still the engines floor), the ESLint companion rules on ESLint 9, a non-blocking Windows job on pushes to `main`, and once a week the newest Stylelint, ESLint and Oxlint. Pull requests from forks get one GitHub-hosted job (lint, typecheck, tests); with the repository variable `HOSTED_GATE` set, same-repo pull requests get the same job as an advisory fast gate and the farm matrix runs after merge. The local gate is the merge gate either way. Node 20.19 is the floor, so avoid features that arrived in Node 21 or later. Glob patterns for `node --test` were one such feature, and they took a release run down.

If your shell's npm registry is overridden by a corporate `.npmrc`, add `--registry https://registry.npmjs.org` to `npm ci` and prefix `test:pack-smoke` with `npm_config_registry=https://registry.npmjs.org`.

### Pull requests from forks

CI for this repository runs on GitHub-hosted runners for pushes and same-repo branches. For pull requests from forks a separate job runs on GitHub-hosted runners with Node 22 and the Stylelint in the lockfile (17), covering lint, typecheck and the test suite. You will see its result on your PR. The full matrix runs after merge, and the quiet benchmark runs only on `main`: it clones 57 repositories, so for any change under `src/` run `npm run bench:quiet -- --check` yourself before asking for review. When a pull request is merged or closed, its queued and running workflow runs are cancelled.

## What is frozen until 4.0

Rhythmguard is in a feature freeze until 4.0 (plan: [`docs/internal/COUNCIL_2027-2028.md`](./docs/internal/COUNCIL_2027-2028.md), with the dates proposed in [`docs/internal/PRODUCT_REVIEW_2026-11.md`](./docs/internal/PRODUCT_REVIEW_2026-11.md)). Stylelint 18 support shipped in 3.18.0 without waiting for it. Please do not start work on these without an issue where the maintainer has agreed to an exception:

- new rule options, property groups, presets, or default scales;
- motion features and Tailwind class-name features beyond bug fixes;
- Less support, an MCP server, or a port to `@eslint/css` (#173, #175, #176 say what would reopen them);
- any change to message text in a patch release.

[Amendment 2](./docs/internal/COUNCIL_2027-2028.md#amendment-2-2026-11-05-fix-what-lies-first-then-40-as-a-tested-contract) sets what 3.x minors may still ship: bug fixes that remove findings, fixes or gate failures, opt-in behaviour for a verified defect or a named user, and defaults of the ESLint rule. Any default that adds findings waits for 4.0.

Always welcome: bug fixes with a failing test, false-positive reports, token-source fixes (Style Dictionary, DTCG, Sass maps, token packages), docs, benchmark rows and drift labels, and compatibility work for new Node, Stylelint and ESLint versions.

## Where things live

[`docs/ARCHITECTURE.md`](./docs/ARCHITECTURE.md) is the map: the layers under `src/`, which may depend on which, the primitives a rule is assembled from, and the invariants with the test that enforces each. Read it before a change that adds a module, and run `node --test test/contracts/architecture.test.js` after; it fails when a dependency crosses a layer line.

## How we write changes

**Tests first.** Every behaviour change starts with a failing test. If you send a fix without one, expect the review to ask for it; the test is what proves the fix is the right one and keeps it that way.

**Rules explain their defaults.** A new default, or a change to one, needs a written reason on the rule's page under `docs/rules/` and, where the benchmark can show it, a number. The hairline section in [`docs/rules/use-scale.md`](./docs/rules/use-scale.md#hairlines) is the model.

**The benchmark is the regression suite for real code.** If your change alters findings on any benchmark repository, `npm run bench:quiet -- --check` fails and prints the diff. Review it. If the new findings are right, run `npm run bench:quiet -- --update-snapshots`, commit `benchmarks/quiet/snapshots/`, and say in the PR why they are right.

**Fixes are deterministic.** Autofix snaps to the nearest scale step, or with `fixWith: "token"` writes the one custom property that holds that value in the same unit. It never guesses a token: two candidates, a unit mismatch or a Sass variable all mean the literal is written instead. `rhythmguard fix` follows the same rule. Keep that property.

**Prose without em dashes.** House style, applied to docs and messages alike.

## Semver

- Patch: bug fixes, docs, internal changes.
- Minor: new options, presets, sources, or behaviour that does not change existing reports.
- Major: any change to default reports for existing configs, to autofix behaviour, or to exported entry points.

Until 4.0 there is one exception, from [Amendment 2](./docs/internal/COUNCIL_2027-2028.md#amendment-2-2026-11-05-fix-what-lies-first-then-40-as-a-tested-contract): a 3.x minor may ship bug fixes that remove findings, fixes or gate failures, and may change defaults of the ESLint rule (3.21.0 turned off its default autofix). A misconfigured token source may start failing, because a silent pass is a bug.

`configs/recommended`, `configs/strict`, `configs/tailwind`, `configs/motion` and `configs/embed` stay stable within a major. The `embed` config's shape is frozen within a major because shared configs depend on it.

## Compatibility

- Stylelint `^16.7.0 || ^17.0.0 || ^18.0.0`. 16.7.0 is the first version that applies a rule's fix callback; CI runs the floor suite, fixes included, against it.
- Node `>=20.19.0` until 4.0, which raises it to 22.22 ([#172](https://github.com/PetriLahdelma/stylelint-plugin-rhythmguard/issues/172)).
- ESLint `>=8.0.0` for the companion rules; tested on 9 and 10.
- Stylelint 18 needs Node ^22.22.2, ^24.15.0 or >=26; CI runs it on Node 22, 24 and 26, and `test/contracts/stylelint-18-pairing.test.js` runs the README's pairing with its new core rule there.
- CommonJS and ESM entry points; every export has a declaration under `types/`.
- Three runtime dependencies: `known-css-properties`, `postcss` and `postcss-value-parser`. `postcss-scss`, `stylelint-config-tailwindcss` and `stylelint-plugin-logical-css` are optional peers and dev dependencies here. `test/contracts/architecture.test.js` fails if a runtime import is not declared.

## Review

The maintainer aims to respond to issues and PRs within a week. Small PRs merge faster than large ones; if a change can be split, split it. Reviews are about the change, never the person, and the [code of conduct](./CODE_OF_CONDUCT.md) applies everywhere in this project.

## Releases

Maintainer-run. Bump `package.json`, the two companion packages under `packages/` and `CHANGELOG.md` to the same version, create a GitHub release, and `release.yml` verifies on the self-hosted matrix and publishes through npm trusted publishing (OIDC) from a GitHub-hosted job. The checklist covers cutting a release while the farm is down. Provenance is automatic. The checklist is in [`docs/RELEASE_CHECKLIST.md`](./docs/RELEASE_CHECKLIST.md).

## Benchmarking performance

```bash
npm run bench:perf
npm run bench:perf:fix
```

Compares runtime against `stylelint-scales` on a deterministic corpus. Method in [`docs/BENCHMARKING.md`](./docs/BENCHMARKING.md).

## The README recording

`assets/quickstart.gif` is recorded with [vhs](https://github.com/charmbracelet/vhs) from `assets/quickstart.tape` on a shallow clone of Bootstrap `v6-dev` at `/tmp/bootstrap`. Re-record when the quickstart output changes: `git clone --depth 1 --branch v6-dev https://github.com/twbs/bootstrap.git /tmp/bootstrap && vhs assets/quickstart.tape`, then bump the `?v=` cache key on the image in `README.md`.

## The browser playground

`docs/index.html` runs the real rules through `docs/playground/rhythmguard.js`, an esbuild bundle of `src/` with a Stylelint shim and no-op Node shims (`scripts/playground/`). Rebuild it after any change under `src/` that the rules use: `npm run build:playground`, and commit the file. `test/contracts/playground.test.js` rebuilds the bundle and fails when the committed one is stale, and checks that the page's sample gets the same warnings from the bundle and from Stylelint.
