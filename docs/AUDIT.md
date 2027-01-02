# `rhythmguard audit`

Measure design-system drift across a whole tree before you turn rules into hard gates, then ratchet it down in CI.

```bash
npx rhythmguard audit ./src
```

The report covers authored CSS declarations, Tailwind arbitrary spacing values in template and source files (including class strings nested inside another literal, such as a ternary in a template literal's `${}`, a Vue `:class` object or array, or a Svelte `{expression}` inside `class="..."`), and token-contract drift: spacing tokens used but never defined, tokens defined but never used, repeated raw values that deserve a token, raw values that already match a known token, conflicting token values, and, opt-in, motion rhythm drift.

## Commands

```bash
npx rhythmguard audit ./src --format markdown          # PR-ready report
npx rhythmguard audit ./src --format json              # stable 2.0 contract
npx rhythmguard audit ./src --format html --output rhythmguard-report.html
npx rhythmguard audit ./src --format github            # GitHub Actions annotations
npx rhythmguard audit ./src --format badge             # shields.io endpoint JSON for a README badge
npx rhythmguard audit . --ignore "apps/legacy/**" --ignore "vendor/**"
npx rhythmguard audit ./src --write-baseline
npx rhythmguard audit ./src --since-baseline --fail-on-new-drift
npx rhythmguard audit ./src --since-baseline --fail-on-new-drift --fail-on-new-token-debt
npx rhythmguard audit ./src --report-missing-tokens     # var() of a token nothing defines is a finding
npx rhythmguard audit ./src --staged --max-findings 0
npx rhythmguard audit ./src --since origin/main --min-cleanliness 90
npx rhythmguard audit ./src --scale auto
npx rhythmguard audit ./src --token-source ./tokens.json
npx rhythmguard audit ./src --token-source ./theme.css --token-source-format css
npx rhythmguard audit ./src --include-motion
npx rhythmguard audit ./src --check-math-bounds
npx rhythmguard audit ./src --include-non-authored     # audit vendored and built CSS too
npx rhythmguard audit --schema
npx rhythmguard scale ./src --scale auto --format json  # the scale alone, with its source and tokens
```

`audit.scales` in `.rhythmguardrc.json` checks more property groups, each against its own scale: `{ "typography": [14, 16, 18, 20, 24, 32, 40] }` audits font sizes against the type ladder while spacing keeps `--scale`. Groups are `spacing`, `radius`, `size` and `typography`; a value may be a list, a preset name or `"auto"`. A `spacing` list or preset replaces `--scale`: it is the scale spacing is checked against, so it is the scale the report names (`source: "explicit"`). `--plan` takes each value's nearest steps from the scale it was checked against, so a font size gets type steps; a value found in two groups with different scales gets one entry per scale, and a group set to `"auto"` gets no nearest steps, since the rule infers that scale per stylesheet. See [A scale per property group](./rules/use-scale.md#a-scale-per-property-group).

`--check-math-bounds` checks the static bounds of fluid values, the `clamp()` minimum and maximum and the length arguments of `min()` and `max()`, which are skipped by default in 3.x. See [Fluid values](./rules/use-scale.md#fluid-values).

Scan paths are scoped to the directory argument. Symbolic links to files and directories are followed when they resolve inside that directory; a file reached by more than one path is scanned once, under its own path when the walk reaches it directly, and a link back up the tree is not walked again. A link that resolves outside the directory is never followed, so the audit does not read and `rhythmguard fix` does not rewrite anything outside it; text and Markdown output count such links as `Links not followed`, and the report carries the count in `scanned.linksOutsideRoot`. Common generated directories are skipped by default, and so are vendored and built stylesheets (see [Non-authored stylesheets](#non-authored-stylesheets)). Use `--ignore`, a `.rhythmguardignore` file, or `--ignore-path` for legacy subtrees. `--help` prints every flag.

## Non-authored stylesheets

Vendored, test and compiled CSS is not the project's spacing decisions, and one such file can bury a report: a vendored Cropper.js or jQuery UI theme, a `font-awesome/` copy, a built bundle. The audit leaves these stylesheets out by default:

- a path segment, relative to the audited directory, of `vendor`, `vendors`, `third-party` (`third_party`, `thirdparty`), `jquery-ui`, `font-awesome`, `fontawesome`, `generated`, `test`, `tests`, `__tests__`, `spec`, `specs`, `fixture`, `fixtures`, `__fixtures__`, `__snapshots__`, `e2e`, `storybook-static` or `.storybook` (whole segments only: `src/vendorize.css` is audited);
- any `*.min.css`;
- a built bundle: a stylesheet whose code, comments aside, is a single line over 5 KB (5,120 bytes). A license banner above it or a source map comment below it does not count as another line. No one writes 5 KB of CSS on one line by hand, and app and framework bundles run to tens of KB, so the threshold sits well clear of both.

`lib` and `libs` are deliberately not on the list: Discourse keeps its own Sass library in `stylesheets/lib/`, SvelteKit apps keep components in `src/lib/`, and Nx monorepos keep packages in `libs/`. Add `--ignore` for a vendored `lib/`.

The path is judged relative to the audited directory, so auditing a compiled `dist` folder directly still skips the minified files and one-line bundles in it, and a project that happens to sit under a directory named `vendor` is not skipped as a whole.

A skipped stylesheet is not audited: it adds no findings, it is not counted in `scanned.cssFiles` or in scale cleanliness, and a baseline finding in it is neither resolved nor new. The report counts the files in `scanned.nonAuthoredSkipped` and lists each one in `scanned.nonAuthoredFiles` with its reason, `path`, `minified` or `bundle`; the text and Markdown summaries print the count as `Non-authored skipped`, and the quickstart lists it under `Skipped`. `--include-non-authored` (`includeNonAuthored: true` in the API, `"includeNonAuthored": true` under `audit` in `.rhythmguardrc.json`) audits them again. Either way they never shape a `--scale auto` scale or the token chains, which skipped test, fixture and vendored stylesheets before this check existed. The skip is the audit's only: the Stylelint and ESLint rules lint whatever files they are given, and `rhythmguard fix` skips the same files by default and takes the same `--include-non-authored`.

### Styles the audit does not read

The audit reads `.css` and `.scss` files, and class strings in template files. Styles written in JavaScript (styled-components, Emotion, vanilla-extract and similar) and component `<style>` blocks are not read. Files that hold them are counted in `scanned.unreadStyles`, for example `{ "files": 352, "sources": { "styled-components": 352 } }`, and every format names the count. When the run read no stylesheet and has no finding, the formats for people and the badge say `not measured` instead of a score. `summary.scaleCleanliness` in JSON and `--min-cleanliness` still use the number computed from the files that were read.

## Scale

`--scale 0,4,8,12,16` sets the scale explicitly. `--scale auto` infers one project-level scale and reports where it came from: external `--token-source` files first, then spacing custom properties (`--space-*`, `--spacing-*`) and Sass variables found across the scanned CSS and SCSS, then the `theme.spacing` of a Tailwind v3 config when one is named with `--tailwind-config <file>` (`source: "tailwind"`; the config is loaded with `require()`, so it runs, and only when you pass the flag: `.rhythmguardrc.json` cannot name one, so a file in a repository never makes the audit run code; a path that does not exist exits 2, like a missing token source), then spacing tokens shipped by installed design-token packages (`source: "token-package"`), then a fallback (`source: "fallback"`): the default scale, `0, 4, 8, 12, 16, 24, 32, 40, 48, 64`, or in a Tailwind project (a `tailwindcss` or `@tailwindcss/*` dependency, or a Tailwind config file, found but not loaded) Tailwind's default ladder, the same fallback `configs/tailwind` uses; `contracts.scale.preset` names it. When no px scale is found but the stylesheets write spacing as multiples of a custom property with no fixed length (`--gap: calc(1rlh - 1rex)` with `calc(var(--gap) * 2)`), `contracts.scale.unitLadder` names the unit, its value, the multipliers and the token for each, the text prints a "Unit ladder" line, and a warning says px values were checked against the fallback. `--unit-ladder` (`"unitLadder": true` under `audit`) checks the ladder instead: a multiplier that is not a step, and a literal length, are findings of type `off-ladder`. See [unit ladders](rules/use-scale.md#unit-ladders). The JSON contract carries it under `contracts.scale.values`, `contracts.scale.source` and `contracts.scale.files`; text and Markdown output print the scale and its source. A shared config that enables `scale: "auto"` on the rules and an audit run with `--scale auto` therefore agree on the scale whenever tokens are found, and on a fallback too: since 3.20 the audit, the rule default, `configs/recommended` and the `rhythmic-4` preset are one list. Without `--scale` the audit uses that same default (`source: "default"`); before 3.20 it stopped at 32px, so 40, 48 and 64px were findings here and not in Stylelint.

Class strings follow the ESLint rule. When the stylesheet scale is the default or the fallback, they are checked against Tailwind's default spacing ladder (`0, 2, 4, 6, 8, 10, 12, 14, 16, 20, 24, 28, 32, ... 384` on a 16px root), so `p-[20px]` is the standard `p-5` and not a finding. The report says so: `contracts.scale.classStrings` holds `{ name, source: "tailwind-default", values }`, and text and Markdown print a "Class-string scale" line. With a scale of the project's own, class strings use it too and `classStrings` is `null`.

`npx rhythmguard scale [dir]` prints the scale the audit would use, without scanning for findings: the values, the source and the files it came from, a rejected inference and the class-string scale when there is one, and for each step the tokens that hold it, with their files. It resolves the scale exactly as the audit does, from the same flags (`--scale`, `--token-source`, `--token-source-format`, `--base-font-size`, `--config`, `--no-config`, `--ignore`, `--ignore-path`, `--include-non-authored`) and `.rhythmguardrc.json`. `--format json` prints `{ schemaVersion: "1.0", command, baseFontSize, scale: { source, values, files, tokenCount, rejected, classStrings }, steps: [{ value, px, tokens: [{ token, file, value }] }], warnings }`. Like the audit, it exits 2 when a configured token source does not exist.

Root-level declarations win: when custom properties declared in `:root`, `html` or `@theme` form a scale on their own, component-local variables are left out and `contracts.scale.files` lists only the root files. An inferred scale is only used when it looks like one (at least three steps, mostly whole pixels, a common step, and not mostly from component files). When the scan finds tokens that fail that check, the audit falls back to the default and reports the rejection: `contracts.scale.rejected` carries the source, the values and the reasons (for example `no common step`), and the text and Markdown output print `fallback (scanned-css rejected: no common step)` as the scale source. The fix on the project side is a `tokenSources` entry pointing at the real token file, or a tighter token pattern.

Configured token sources that give no scale are a rejection too: `contracts.scale.rejected.source` is `token-sources`, its `reasons` are the sources' warnings, and the text prints `fallback (token sources gave no scale; see the warnings)`. A source whose tokens parse but none of which is a length (aliases into a file that is not configured, `var()` chains, unitless values) warns with the count, three examples and why each is not a length: `tokens.json (dtcg): 3 spacing tokens found, none carries a length: --space-sm: {base.4} (an alias to a token outside this file); ...`. Every loader warning of a run (a missing or unreadable token source, a source with no length, an invalid `tokenPattern` on a source, a Tailwind config that could not be loaded) is listed in the JSON report's root `warnings` array and printed with `!` in the text report, under the token contract or, when it belongs to no source, under the scale. The rules add the same warnings, and a `.rhythmguardrc.json` that cannot be read or a token map file that cannot be loaded, to their first message in a file, once.

## SCSS

`.scss` files are scanned alongside `.css` when `postcss-scss` can be resolved from the audited project or from the plugin. Install it as a dev dependency to opt in:

```bash
npm install --save-dev postcss-scss
```

Without it, SCSS files are counted under `scanned.scssSkipped` and the text and Markdown output say so, rather than failing. A skipped file was not audited, so it is not counted in `scanned.cssFiles` ("CSS files scanned") or in scale cleanliness; the same holds for stylesheets the project's own `.stylelintignore` excludes, counted under `scanned.stylelintIgnored`, and for [non-authored stylesheets](#non-authored-stylesheets), counted under `scanned.nonAuthoredSkipped`. The quickstart prints all three as `Skipped`.

Literal lengths in SCSS are checked, and so are Sass expressions the evaluator can resolve: `padding: $spacer * .3` is reported as `Unexpected off-scale value "$spacer * .3" ... Evaluates to 4.8px.` when `$spacer` is declared in the same file, a `scaleSources` file, the config's token sources or an installed package, and each term of `padding: $y $x` is checked on its own. Expressions over variables it cannot resolve, and functions other than `math.div()` and one-argument `px-to-rem(<n>px)`, are left alone; an expression is never rewritten by `--fix`. For `--scale auto` the same reader supplies the scale from Sass variables and maps as token sources: `$spacer: 1rem`, `$spacing-01: 0.125rem`, namespaced scalars named `$<namespace>-spacing-scale-<n>` when a namespace holds at least four lengths (`$gl-spacing-scale-1`), and maps such as Bootstrap's `$spacers: (1: $spacer * .25, ...)` including nested maps, variable references, `* / + -` arithmetic, `math.div()` and `px-to-rem()`. A map declared through `defaults(...)`, `map.merge(...)` or `map-merge(...)` is read as the merged map, later keys winning, which is how Bootstrap v6 declares `$spacers`. Assignments follow Sass: a later plain assignment replaces an earlier `!default`, a later `!default` does not. Other function calls, strings, keywords and interpolated keys are skipped. Token names appear as `$spacer` or `$spacers.3` in the scale provenance.

## Markdown output

```md
# Rhythmguard Design-System Audit

| Metric | Value |
| --- | ---: |
| CSS files scanned | 47 |
| Template files scanned | 83 |
| Files with issues | 12 |
| Total findings | 52 |
| Scale cleanliness | 91% |
| New findings | 3 |
```

Followed by histograms of off-scale values, off-scale properties, token opportunities and Tailwind drift, the token contract, top affected files, and the baseline comparison when one is active.

## Drift by property

Every CSS finding carries the `property` of its declaration (`padding`, `margin-bottom`, `gap`, `transform`). Stylelint reports a position, not a node, so the audit reads the declaration back from the source at that position; a finding inside an at-rule such as `@include` gets `property: null`. The report counts off-scale findings by property in `offScaleProperties`, exposed in the JSON contract as `contracts.scale.offScaleProperties`, and prints the table after the value histogram:

```md
## CSS Off-Scale Properties

| Property | Count |
| --- | ---: |
| `margin-bottom` | 112 |
| `padding` | 41 |
| `gap` | 3 |
```

The value histogram tells you which numbers drifted; the property table tells you where the layout decision lives. A table dominated by margins on siblings usually means the parent should own the spacing with `gap`, which removes the drift in one place instead of one declaration at a time. A table dominated by `padding` is component-internal and is fixed per component. Baselines and the quiet benchmark key findings by file, line and value, so the property does not affect either.

## Badge

`--format badge` writes a [shields.io endpoint](https://shields.io/badges/endpoint) document:

```json
{ "schemaVersion": 1, "label": "spacing drift", "message": "3%", "color": "green" }
```

`drift` (the default) is 100 minus scale cleanliness, the share of scanned files with at least one finding; cleanliness is rounded down, so one finding anywhere shows at least 1%. `--badge-metric findings` reports the number of off-scale CSS values plus Tailwind class-string findings instead, labelled `off-scale values`. Colours: drift 0 to 2% brightgreen, to 5% green, to 15% yellow, above orange; findings 0 brightgreen, to 10 green, to 50 yellow, above orange. Publish the file somewhere public and embed `https://img.shields.io/endpoint?url=<file url>` in the README; the workflow is in [`CI_ADOPTION.md`](./CI_ADOPTION.md#5-show-a-badge).

## Token chains

In a token-layered system the stylesheet says `padding: var(--button--padding-x)` and the discipline lives one level up: does every spacing token resolve to the scale? A literal scan finds almost nothing there. The audit therefore follows every spacing-named custom property (`size`, `space`, `spacing`, `spacer`, `padding`, `margin`, `gap`, `inset` in the name; `font-size`, `letter-spacing`, `word-spacing` and any name containing `shadow`, such as Tailwind's `--inset-shadow-sm`, excluded) through `var()` references to its terminal values and reports the result as `contracts.tokens.chains`:

| Outcome | Meaning |
| --- | --- |
| `on-scale` | every terminal is a length on the scale |
| `off-scale` | a terminal is a length off the scale: drift at the token layer |
| `unresolved` | the chain reaches a token nobody declares, or a cycle |
| `ambiguous` | definitions disagree on the length (themes, media queries); the set is reported, never a guess |
| `computed` | `calc()` or another expression the audit does not evaluate |
| `non-length` | a shorthand or keyword |

`var(--x, 8px)` uses the fallback when `--x` is not declared. Declarations come from the scanned stylesheets and from token sources and installed token packages, so a scale that lives in a dependency still resolves. A chain may end in any custom property a token source or package declares, whatever `--token-kind` says (`--card-gap: var(--size-8)` resolves through a `--size-8` in a token source); those tokens are looked up, not counted as chains of their own. The Markdown report prints "6 of 8 spacing tokens resolve to the scale" and lists the tokens that need attention with their chain; the JSON contract carries the counts for every outcome and entries for the attention outcomes only.

## Token ladders

A ladder can have every step on the scale and still not work as a ladder. Fluid type tokens whose `clamp()` minima coincide render three named sizes as one size on every phone; steps 0.8px apart promise a hierarchy no reader can see. The audit groups custom properties into ladders by a shared prefix and a size suffix (`xxs` to `xxl`, `sm`/`md`/`lg`, or `1` to `n`), evaluates each step at its smallest and largest value, and compares neighbours at both ends. It reports the result as `contracts.tokens.ladders`:

| Problem | Meaning |
| --- | --- |
| `collapsed` | two steps are the same size at that end |
| `too-close` | two steps differ by less than `minStepPx` (default 2px) |
| `inverted` | a step is larger than the next one at that end, for example two `clamp()` values that grow at different rates |

A step's value is a static length, the minimum and maximum of a `clamp()`, or the static arguments of `min()` (a maximum) and `max()` (a minimum), followed through `var()`. A step written with `calc()` or a viewport length, or declared with different values in different places, is left out. Each problem names its end: `min`, `max`, or `both`. A ladder whose every step is negative (`--space-negative-1: -4px` to `--space-negative-3: -16px`) is compared by magnitude, so it is not inverted; `min` is then the end with the smaller magnitude. A ladder needs three evaluable steps; colours and other non-lengths never form one. A ladder whose every step is a `var()` alias of a step on one other ladder (Tailwind `@theme` names over a token file, `--text-body-s: var(--font-size-text-s)`) shares that ladder's problems; it is listed under the other ladder's `aliases` and not counted again.

Inversions are the problem that hides longest. On one production site the audit found `--font-size-title-xl` with a smaller `clamp()` minimum than `--font-size-title-l` (32px against 44px): a mobile retune had lowered one floor and not the other, so below about 390px wide every `h1` rendered smaller than every `h2`. Each step was a reasonable value on its own.

The Markdown report shows each ladder with a problem as a table of its steps, smallest and largest value, and the problem next to the step it concerns:

| Token | Min | Max | Problem |
| --- | --- | --- | --- |
| `--font-size-text-xs` | 14px | 16px | |
| `--font-size-text-s` | 14px | 16.8px | collapsed at min with `--font-size-text-xs`; too close at max with `--font-size-text-xs` |

`"ladders": { "minStepPx": 1 }` under `audit` in `.rhythmguardrc.json` sets the threshold. The section only reports; it adds no findings and does not change the exit code.

## Decisions

Real drift is a handful of decisions, not hundreds of mistakes: Mastodon's `10px` appears 165 times and is one missing step or one unnamed token, not 165 slips. The `decisions` section of `.rhythmguardrc.json` records those decisions once, and both the Stylelint rules and the audit honour them.

```bash
npx rhythmguard audit ./src --plan
```

prints a proposed section with one entry per off-scale value: how often it occurs, the properties it sits on, the two nearest steps, and `"decision": "undecided"`. Paste it into `.rhythmguardrc.json` and decide:

```json
{
  "decisions": [
    { "value": "10px", "decision": "adopt", "as": "--space-2xs" },
    { "value": "15px", "decision": "snap" },
    { "value": "2px", "decision": "allow", "reason": "borders and focus rings", "properties": ["outline-offset", "border-*"] },
    { "value": "22px", "decision": "undecided" }
  ]
}
```

| Decision | Meaning | Effect |
| --- | --- | --- |
| `adopt` | The value is part of the scale; `as` names the token it should become | Stops being a finding in the rules and the audit |
| `allow` | Intentional and not rhythm | Stops being a finding, on every property or only those in `properties` (`border-*` matches a prefix) |
| `snap` | A slip to fix; `to` names the replacement | Still a finding; `rhythmguard fix <dir> --decided` writes `to` wherever the value appears |
| `undecided` | Nobody has looked yet | Still a finding; counted so the team sees it |

Values match by px, so `10px` and `0.625rem` are one decision. An `em` value depends on its element's font size, so `--plan` lists `0.625em` as an entry of its own, and `rhythmguard fix --decided` rewrites it only for a snap written in `em`. When the section holds both `10px` and `0.625em`, each value takes the decision in its own unit, whatever the order. When it holds one of them, `adopt` and `allow` cover both.

### Executing a decision

```bash
npx rhythmguard fix ./src --value 10px --to "var(--space-sm)"          # list every change
npx rhythmguard fix ./src --value 10px --to "var(--space-sm)" --write  # apply it
npx rhythmguard fix ./src --decided --write                            # every snap decision with a "to"
```

`rhythmguard fix` replaces one value with one replacement on spacing properties (or the ones you pass with `--properties`), matching by px so `0.625rem` is rewritten when you ask for `10px` (an `em` value, which depends on its element's font size, only when you ask for it in `em`; `0.625em` in turn matches only `em` values, never `10px`), keeping the sign (`-10px` becomes `calc(-1 * var(--space-sm))`), and never touching token definitions, values inside `var()`, `theme()` or `token()`, or other properties. It is a dry run until `--write`, it rewrites only files it changed, and running it twice changes nothing. `--decided` applies every snap in one pass over the original values, so with `10px -> 14px` and `14px -> 16px` a `padding: 10px` ends at `14px`, not `16px`, and the dry run lists exactly what `--write` writes. One value per run is deliberate: each run is one reviewable pull request. It skips the files the audit's walk skips: `.rhythmguardignore` (or the file `--ignore-path` names), `audit.ignore` in `.rhythmguardrc.json`, `--ignore`, and generated directories such as `node_modules` and `dist`. It also skips the stylesheets the audit's [non-authored](#non-authored-stylesheets) check leaves out (vendored, test, minified and built CSS), so a decision taken from `--plan` never rewrites a file the plan did not show; the output counts them as `N non-authored files left alone`, and `--include-non-authored` (or `audit.includeNonAuthored` in `.rhythmguardrc.json`) rewrites them too. The target must be a directory, as for the audit: a missing path or a file exits 1 with `Directory not found: <path>` or `Not a directory: <path>`. Each change is listed at the line and column of the literal itself, also in a value that spans lines. `fix` never writes through a symbolic link: a stylesheet reached only through a link is listed as skipped, so rewrite the file it points to instead. SCSS files are read and written with `postcss-scss`, so `//` comments are left as they are; without it they are skipped and named in the output, never parsed as CSS. The audit reports the counts in `contracts.decisions` (`adopt`, `allow`, `snap`, `undecided`, and `suppressed` findings) and in the summary table; `--plan` keeps decisions already made, with their current counts, and adds `undecided` entries for new values. A rule with `decisions: false` ignores the section; the audit sets that on its own Stylelint run so decisions are applied once, in the audit.

## Config file

Shared settings go in `.rhythmguardrc.json`, loaded automatically when present. `--config <file>` points at another file, `--no-config` skips discovery.

```json
{
  "audit": {
    "ignore": ["legacy/**", "generated/**"],
    "tokenSources": [
      "./tokens.json",
      { "path": "./src/theme.css", "format": "css" }
    ],
    "tokenKind": "spacing",
    "includeMotion": false,
    "includeNonAuthored": false,
    "checkMathBounds": false,
    "ignoreDisables": true,
    "scales": { "typography": [14, 16, 18, 20, 24, 32, 40] },
    "tokenCandidateMinCount": 2,
    "minCleanliness": 90,
    "failOnNewTokenDebt": false,
    "reportMissingTokens": false
  }
}
```

A token source object may also carry `tokenPattern`, a regular expression applied to token names instead of the built-in spacing name matcher, for systems whose scale is not called space or spacing (`{ "path": "./node_modules/@mittwald/flow-design-tokens/dist/css/base.css", "tokenPattern": "^--size-(?:px|rem)--" }`). Token source paths in the config resolve from the config file's directory, or from `baseDir` when an entry sets one (itself relative to the config file's directory); `file` is accepted as another name for `path`. The lint reads `audit.tokenSources` through the same code, so `scale: "auto"` and the audit read the same files. CLI `--token-source` paths resolve from the current working directory. Supported source formats: CSS custom properties and Tailwind v4 `@theme`, flat JSON, Style Dictionary JSON, DTCG JSON, and Tokens Studio JSON exports (detected by `$metadata.tokenSetOrder` or `$themes` and reported as `tokens-studio`). `tokenKind` (`--token-kind`) chooses which tokens the token contract lists; the spacing scale for `--scale auto` always reads the spacing tokens. CLI scalar flags override config values.

In a CSS or SCSS token file, a custom property keeps the scope it is declared in, so `.chip { --chip-spacing: 3px }` stays out of the scale when the `:root` tokens form one; a comment or a trailing `!important` in a value is ignored; a value that is one whole `var(--name)` resolves through the `:root` custom properties of the file, then of the other configured stylesheets; `//` starts a comment only outside plain `.css` files, and never in `https://` or `url(//...)`; Sass variables count only at the top level or with `!global`. In JSON, a reference such as `{dimension.100}` (DTCG) or `{size.base.value}` (Style Dictionary) is resolved within the file, then in the other configured sources, before the name filter, and a DTCG 2025.10 dimension `{ "value": 4, "unit": "px" }` is read as `4px` (px and rem; another unit is skipped with a warning naming the token). A dimension object without a number `value` and a `unit` is skipped with a warning too. A DTCG `$ref` token (`"$ref": "#/base/$value/fontSize"`) is read through its JSON Pointer within the file; a pointer that names nothing, or a `dimension` token that points at a bare number, is skipped with a warning, and one that points at a color or a composite is not a length and is left out. A non-zero value without a unit, such as `--space-ratio: 1.5` or `"$value": 1.5`, is a ratio, not a length; flat JSON numbers (`{ "space-1": 4 }`) are still read as px. A DTCG 2025.10 `$root` token is the group's own token, named for the group (`space.$root` is `--space`). A token marked `$deprecated` (`true` or a reason string, on the token or a group above it; `false` on the token undoes a group's) is listed under `deprecated` in the source entry, is never written by a fix, and using it is not a missing token. In 3.x its value stays on the scale, so marking a token deprecated adds no finding; in 4.0 it leaves the scale.

Which tokens make the spacing scale is decided per source, in two passes. First by name: `space`, `spacing` or `spacer` as a segment, as above. When that gives no token with a length, the source is read again more widely: names in any case and with a camelCase or digit boundary (`--Space-1`, `--spacingXs`, Style Dictionary's `Space1`), and, in JSON, any token typed as a dimension whatever its name, by DTCG `$type: "dimension"` on the token or a group above it, or a Tokens Studio or Style Dictionary `type` of `spacing`, `sizing` or `dimension`. A typed token named for another kind (`radius`, `font`, `line-height`, `border`, `width`, `size`, `breakpoint` and the like) is still left out. A file whose names already gave a scale keeps exactly that scale. Each source entry in `contracts.tokens.sources` says how its tokens were chosen in `selectedBy`: `name`, `type` (at least one token was taken for its type alone) or `tokenPattern`. A Tokens Studio export is read set by set without the set name in token names, as `@tokens-studio/sd-transforms` names them; references resolve across the sets in `tokenSetOrder` (a later set overriding an earlier one), or across the sets the first `$themes` entry enables when there is no order; a unitless `spacing`, `sizing` or `dimension` value is px; and `+ - * /` over numbers and references (`{spacing.sm} * 2`) is evaluated. Functions such as `roundTo()` are not, and leave the value unread.

A configured token source (`--token-source` or `audit.tokenSources`) that parses but yields no spacing tokens is reported, whatever its format: the token source entry in the report carries the warning `Token source tokens.json (dtcg) yielded no spacing tokens; ...` (the JSON contract under `contracts.tokens.sources[].warnings`, the Markdown Token Sources table, and a `!` line under the source in the text output), and `rhythmguard doctor` prints the same line. Spacing tokens are found by name or, in JSON, by a dimension type (see above), so a source needs a `tokenPattern` only when its spacing tokens are neither named nor typed that way, for example a CSS file of `--size-*` steps. With `--token-kind`, the warning names that kind instead. Stylesheets found by the scan are not token sources and never get this warning. A configured token source that does not exist is a configuration error: the audit still prints its report, then says `Token source not found: <path>` on stderr and exits 2, because the scale it used is not the one configured.

## Baselines and gates

1. `--write-baseline` records current findings in `.rhythmguard-baseline.json`.
2. `--since-baseline` reports only findings not in the baseline.
3. `--fail-on-new-drift` exits 1 when new drift exists. `--max-findings` and `--min-cleanliness` are absolute gates.

New drift is every new finding except token debt: off-scale values, class-string drift, motion drift with `--include-motion`, and missing tokens with `--report-missing-tokens`. Token debt is a `token-opportunity` finding from `prefer-token`, a raw value a token could replace. It stays in the report and in the baseline, and fails only with `--fail-on-new-token-debt` (`"failOnNewTokenDebt": true` under `audit` in `.rhythmguardrc.json`). Before 3.20 it counted as drift, so snapping `padding: 13px` to `12px`, the step the finding names, failed the gate: `prefer-token` reported the on-scale `12px` as a new raw value. The off-scale literal itself is still gated, by its `use-scale` finding. `baseline.newDriftCount` and `baseline.newTokenDebtCount` split `newFindingsCount`; when there is token debt, outputs say so (`Since baseline: 2 resolved, 1 new (0 drift, 1 token debt)`), and `--format github` annotates new token debt as warnings and new drift as errors.

In the audit, `prefer-token` knows the tokens the audit knows: the configured token sources and the scanned stylesheets that declare spacing tokens, besides the linted file and installed token packages. Its message names the token and the file it comes from, `Unexpected raw scale value "12px". Use var(--space-3) (tokens/tokens.json).`, where it used to say `No known token holds this value`. A token declared in a component block or under a media query in another stylesheet is never offered outside it.
4. `--staged` and `--since <ref>` scan only changed files for pre-commit and PR jobs. `--staged` audits each file as the index holds it, the content the commit will carry, not the working copy; `--since` audits the working tree.

The step-by-step rollout, including a GitHub Actions job and a PR comment, is in [`CI_ADOPTION.md`](./CI_ADOPTION.md).

`--min-cleanliness` compares the exact share of clean files, and the reported `scaleCleanliness` is rounded down, so a report never shows 100% while a file has a finding: 199 clean files of 200 reads 99% and fails `--min-cleanliness 100`.

A baseline names each finding by what it is, not where it sits: rule, file, property, value, and its occurrence index among identical findings in that file. Moving code, adding a comment above a declaration or reformatting a file does not turn old findings into "new" and "resolved" pairs; a second identical off-scale declaration is still new. Files are named relative to the repository top level when the scanned directory is in a git repository, otherwise relative to the scanned directory, so `audit web/src` from the repository root and `audit ./src` from `web` compare against the same baseline. Every output leads with the change since the baseline (`Since baseline: 12 resolved, 0 new`), so a pull request shows what it improved before what it left.

Baseline files carry `formatVersion: 3`. Files written by 3.x up to 3.11.0 (`formatVersion: 2`) named files relative to the directory the command ran from; they still compare from that directory, and from another one when the recorded `directory` ends the scanned path (`web/src` written from the root, read as `./src` from `web`). Files written by earlier versions (`formatVersion: 1`, keyed by line and column) still compare, with the key they were written with. Either is upgraded the next time you run `--write-baseline`.

A git-scoped run judges only the files it scanned. With `--staged` or `--since`, `--since-baseline` counts a baseline finding as resolved only when its file was scanned, and `--write-baseline` replaces the entries for the scanned files and keeps every other entry, so a scoped run never shrinks the baseline (a `formatVersion: 1` baseline has to be rewritten by a full run first). In any run, a finding in a stylesheet that was skipped, ignored or failed to parse is neither resolved nor new.

## Disable comments

A `stylelint-disable` comment hides its findings from the audit too, so by default a commented line with new drift passes the gate. The reports say how many findings are hidden (`summary.disabledFindings` in JSON), counting each rule that would have reported.

With `"ignoreDisables": true` under `audit` in `.rhythmguardrc.json` (`--ignore-disables`, or `ignoreDisables: true` in the API), those findings are ordinary ones: they count in totals, cleanliness and baselines, and in the gates as any other finding does: off-scale values under `--fail-on-new-drift`, `prefer-token` findings under `--fail-on-new-token-debt`. Then the way to accept a value is a [decision](#decisions) with a reason, or the baseline. Stylelint itself still honours the comments.

Turn it on before you write the baseline. In a project that already has one, run `--write-baseline` again after turning it on, or the values already under comments count as new. Set it in the config file rather than on one command, so the baseline and the gate always agree. The baseline records the setting it was written with (from the release after 3.24.0): a gate that runs with it off against a baseline written with it on fails, since a hidden entry could stand in for a new value, and `--write-baseline` with `--staged` or `--since` refuses to mix the two. A version up to 3.24.0 does not check this, so run the same version locally and in CI. It is off by default in 3.x, so existing gates do not change; 4.0 turns it on.

## Missing tokens

The token contract lists every spacing token a stylesheet uses in `var()` that nothing defines (`contracts.tokens.missingTokens`, `summary.missingTokens`). With `--report-missing-tokens` (`reportMissingTokens: true` in the API, `"reportMissingTokens": true` under `audit` in `.rhythmguardrc.json`), each such `var()` is also a finding: `type: "missing-token"`, `rule: "rhythmguard/missing-token"`, the token as `value`, at the `var()`'s line and column, with its property. Missing-token findings count in `totalFindings`, cleanliness, `--max-findings`, baselines and `--fail-on-new-drift`, and the text report lists them under `MISSING TOKENS IN USE`. A token counts as defined when a scanned stylesheet, a token source (of any kind), an installed token package, or a skipped vendored or built stylesheet defines it; a `var()` inside a comment is not a finding. The flag is off by default in 3.x, so default findings do not grow.

## Unclassified warnings

The audit reads each Stylelint warning's text to tell an off-scale value from token debt or motion drift. A warning none of its patterns reads, such as a root-level configuration report, is a finding of `type: "unclassified"` with `value: null`, listed under `UNCLASSIFIED WARNINGS` in the text report. Before 3.20 it was counted as an off-scale value with no value. With the options the audit passes, no rule emits one.

## Parse errors

A stylesheet Stylelint cannot parse (`Unclosed block`) runs no rule, so it was not audited. The audit reports it as a `parse-error` entry in `findings.parseErrors` and counts it in `summary.parseErrors`; it is not a finding, not counted in off-scale values or `totalFindings`, and left out of scale cleanliness. The text and Markdown output list the file and the error, and `--format github` emits an `::error` annotation on its line.

## JSON 2.0 contract and API

`--format json` emits the stable contract (`schemaVersion: "2.0"`). `--format json-v1` keeps the pre-2.0 shape during migration, see [`MIGRATING_TO_2.md`](./MIGRATING_TO_2.md). `--schema` prints the JSON schema.

```json
{
  "schemaVersion": "2.0",
  "command": { "directory": "./src", "scanScope": "full" },
  "summary": { "totalFindings": 12, "scaleCleanliness": 94 },
  "scanned": { "cssFiles": 10, "templateFiles": 20, "nonAuthoredSkipped": 1, "nonAuthoredFiles": [{ "file": "src/vendor/cropper.css", "reason": "path" }] },
  "contracts": { "scale": {}, "tokens": {}, "motion": {} },
  "findings": { "css": [], "tailwind": [], "motion": [], "parseErrors": [] },
  "baseline": null
}
```

Programmatic use, with TypeScript declarations:

```js
const { createAuditReport, toAuditContractReport } = require('stylelint-plugin-rhythmguard/audit');

const report = await createAuditReport({ dir: './src', noConfig: true });
const contract = toAuditContractReport(report);
```

`createAuditReport` takes the scan and scale options of `rhythmguard audit` (`dir`, `scale`, `scales`, `baseFontSize`, `tokenSources`, `tokenSourceFormat`, `tokenKind`, `tokenCandidateMinCount`, `includeMotion`, `includeNonAuthored`, `ignoreDisables`, `checkMathBounds`, `reportMissingTokens`, `ignorePath`, `ignorePatterns`, `since`, `staged`, `sinceBaseline`, `writeBaseline`, `baselinePath`, `configPath`, `noConfig`), and `.rhythmguardrc.json` fills in the ones you leave out. A key set to `undefined` counts as left out. The output and gate options (`format`, `outputPath`, `maxFindings`, `minCleanliness`, `failOnNewDrift`, `failOnNewTokenDebt`, `badgeMetric`) belong to the CLI and do nothing here: read `report.summary.totalFindings`, `report.summary.scaleCleanliness`, `report.baseline.newDriftCount` and `report.baseline.newTokenDebtCount` and decide in your own code.

Dependency-free dashboard and Figma-friendly export examples: [`AUDIT_API_EXAMPLES.md`](./AUDIT_API_EXAMPLES.md). Validation history and product rationale: [`AUDIT_2_VALIDATION.md`](./internal/AUDIT_2_VALIDATION.md).

## Companion commands

- `npx rhythmguard` with no command runs the zero-config quickstart: stack and token detection, inferred scale with provenance, a findings summary, and a paste-ready config. The audit commands it suggests pass the flags it used, `--scale auto` and a `--token-source` for each token file it read, so they report the same scale and findings.
- Every command takes `--help` (or `-h`) and prints its usage without doing anything else; an unknown option exits 1 with `Unknown option: <option>` and the usage.
- `npx rhythmguard --version` (or `-v`) prints the installed version and exits 0.
- `npx rhythmguard scale [dir]` prints the scale the audit checks against, its source and the tokens per step (`--format json` for agents and scripts); see [Scale](#scale).
- `npx rhythmguard init` detects Tailwind and Next.js and writes a `.stylelintrc.json`, or rewrites the JSON config Stylelint already loads (`.stylelintrc` holding JSON, or `.stylelintrc.json`). When Stylelint loads a `stylelint` key in `package.json`, a YAML file, or a JS or TS config, init writes nothing and prints the lines to add to that file, since a new `.stylelintrc.json` would be ignored or would silently replace it.
- `npx rhythmguard doctor` checks the setup the way the linters will run it. It loads the Stylelint config through the project's own Stylelint (`resolveConfig`), so every `extends` and plugin is resolved as `npx stylelint` resolves it; checks the installed Stylelint against the plugin's peer range (`^16.7.0 || ^17.0.0 || ^18.0.0`); lints one stylesheet with that config; and prints the spacing scale the rules check and where it comes from (the `scale` option, a preset, or for `scale: "auto"` the token files, the rc, the stylesheet, the Tailwind config, a token package or the fallback). When the project has an ESLint config, it loads it through the project's own ESLint, lints one class-string file, prints the scale `tailwind-class-use-scale` checks (Tailwind's default ladder when it sets no `scale`) and warns when that scale is not the stylesheet scale. In an ESLint-only project (no Stylelint installed or configured) it checks the ESLint side and says the Stylelint checks were skipped. A failed check prints the exact `npm install` command, and the command exits 1. It also checks that token patterns compile, token sources exist, and baseline and motion settings are consistent. The same checks are a function: `runDoctor({ cwd })` from `stylelint-plugin-rhythmguard/cli` resolves to `{ ok, setup, issues, warnings, checks, scale, eslintScale }`, where each check is `{ id, status, message, fix? }` with status `pass`, `fail`, `warn` or `skip`; it prints nothing and never exits the process. It reads each configured token source as the audit does and prints what the audit would warn about (a file that does not parse, skipped tokens, no spacing tokens) as `!` warning lines, which do not fail the run. It validates `.rhythmguardrc.json` with the audit's own loader, so it passes exactly the files `rhythmguard audit` accepts: the `audit` section is optional, and `audit` and `decisions` errors are reported with the audit's messages.
