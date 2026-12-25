# Rhythmguard for coding agents

Rhythmguard stops AI coding agents from drifting off your design system's spacing: it reads the scale from your design tokens, catches values like 13px in CSS, SCSS and Tailwind class strings, names the two nearest steps, and fails CI only on new drift.

Coding agents write fluent CSS and Tailwind without knowing a project's spacing scale, so they are the fastest source of off-scale values. Rhythmguard is deterministic, needs no configuration to give a first answer, and explains every finding with the two nearest on-scale values. This page is what an agent (or the person writing its instructions) needs.

## Give your agent this prompt

To set Rhythmguard up in a project, paste this to the coding agent:

> Read https://github.com/PetriLahdelma/stylelint-plugin-rhythmguard/blob/main/docs/SETUP.md and set up Rhythmguard in this project.

[`SETUP.md`](./SETUP.md) detects the stack, installs the right packages, writes the configs, tells the project's agents (below), records a baseline and adds the CI gate, with an ESLint-only branch. A test runs its commands in three scratch projects on every change. [`llms.txt`](https://petrilahdelma.github.io/stylelint-plugin-rhythmguard/llms.txt) lists the pages an agent should read.

## Paste into `AGENTS.md`

```md
## Spacing scale

Rhythmguard (stylelint-plugin-rhythmguard) checks this project's spacing against its own scale.

- Before finishing any change to CSS or to Tailwind class strings, run `npx rhythmguard audit . --scale auto --format json` (or `npx stylelint "**/*.{css,scss}"` if a config exists) and fix every `off-scale` finding. Without `--scale auto` the audit checks a built-in scale, not this project's.
- In a project with ESLint or Oxlint and no Stylelint, the audit reads class strings only and lists the stylesheets it skipped; run `npx eslint .` (or `npx oxlint`) as well, and do not install Stylelint unless the task asks for it.
- A finding names the value and the two nearest on-scale values. Prefer the design token for that value when one exists; otherwise use the nearest on-scale value. Never invent a new spacing value.
- Never invent a token name. Use a token only if the project defines it: the audit lists them under `contracts.tokens.definedTokens`, and any `var()` it cannot find under `contracts.tokens.missingTokens`. A `var()` that points at nothing renders no spacing at all.
- Do not use `--fix` on spacing findings unless the task says so. Snapping a value can change layout; choose the value deliberately.
- Never silence a finding with a `stylelint-disable` or `eslint-disable` comment. A Stylelint one also hides the value from the audit, so the CI gate passes on new drift unless the project sets `audit.ignoreDisables`. If a value has to stay off the scale, say so and ask; a person records it under `decisions` in `.rhythmguardrc.json` with a reason, and with `properties` to limit it, since an `allow` without them covers that value everywhere.
- Values of one pixel or less (hairlines) and percentages are allowed and are not findings.
- Tailwind arbitrary spacing values such as `p-[13px]` are findings too. The finding names the two utility classes to choose from (`p-3` or `p-4`); write one of those, not another arbitrary value. A bare step such as `p-3.25` is also 13px and is not reported, so do not use one to get past a finding.
- When the audit's `contracts.scale.offScaleProperties` table is dominated by margins on sibling elements, put a `gap` on the parent instead of fixing each margin. The parent owns the spacing between its children.
- If the audit reports the scale source as `fallback`, the project has no discoverable spacing tokens. Ask before adding any; do not guess a scale.
```

Trim it to the lines that apply. The whole value of an agent instruction is that it is short and true.

### Install it as a skill

The block ships as an agent skill at [`skills/rhythmguard/SKILL.md`](../skills/rhythmguard/SKILL.md), where the [skills CLI](https://github.com/vercel-labs/skills) looks, for Claude Code, Codex, Cursor, Copilot, Gemini CLI and the other agents it supports:

```bash
npx skills add PetriLahdelma/stylelint-plugin-rhythmguard --skill rhythmguard
```

In Claude Code, the repository is also a plugin marketplace with one plugin, `rhythmguard`, whose skill loads for stylesheet and component files and may run the audit command without a prompt:

```bash
claude plugin marketplace add PetriLahdelma/stylelint-plugin-rhythmguard
claude plugin install rhythmguard@rhythmguard
```

### Install it as a pack

The same block ships in the package as ready-made files for the agents that read a fixed location, and as a block for `AGENTS.md` and `CLAUDE.md` that carries the project's own scale:

```bash
npx rhythmguard init --agents all              # claude, cursor and copilot
npx rhythmguard init --agents agents,claude-md # the block in AGENTS.md and CLAUDE.md
```

| Target | Written to | Notes |
| --- | --- | --- |
| `claude` | `.claude/skills/rhythmguard/SKILL.md` | Claude Code skill that loads for stylesheet and component files (`paths`) and may run `npx rhythmguard audit` without a prompt (`allowed-tools`); Stylelint, ESLint, `fix` and `init` runs still ask; overwritten on rerun |
| `cursor` | `.cursor/rules/rhythmguard.mdc` | Cursor rule attached when a stylesheet or component file is in context (`alwaysApply: false` with `globs`); overwritten on rerun |
| `copilot` | `.github/instructions/rhythmguard.instructions.md` | Copilot path-specific instructions with `applyTo` globs; overwritten on rerun. A block an older version appended to `.github/copilot-instructions.md` between `<!-- rhythmguard:agents -->` markers is removed |
| `agents` | `AGENTS.md` | The block between `<!-- rhythmguard:agents:start -->` and `<!-- rhythmguard:agents:end -->`, then a "This project" section: the scale, its source, the token per step and the exact audit command, read from the project's files without running any of its code, and stamped with a scale hash. A rerun rewrites only the marked block; the rest of the file is kept byte for byte. `npx rhythmguard doctor` warns when the hash no longer matches the project's scale. Not in `all` |
| `claude-md` | `CLAUDE.md` | The same block, for Claude Code projects that keep their instructions there. Not in `all` |

`all` covers only the files Rhythmguard owns. `AGENTS.md` and `CLAUDE.md` are the project's own files, often shared by a team and several tools, so the block goes into them only when you name the target. Targets combine with commas: `--agents claude,agents`.

Every pack, the skill and the plugin are generated from this page by `npm run build:agents`, and a test fails if they drift, so what an agent reads is always the block above.

## Commands and what they return

| Command | Use it when | Output |
| --- | --- | --- |
| `npx rhythmguard` | First contact with a repository | Detected stack, inferred scale with its source, findings summary, a config to paste. Human-readable, exit 0 |
| `npx rhythmguard audit . --scale auto --format json` | You need to act on findings | Stable JSON 2.0 contract: `contracts.scale.values`, `.source` and `.offScaleProperties`, `findings.css[]` and `findings.tailwind[]` with `file`, `line`, `column`, `value`, `type`, `text`, and `property` on CSS findings. Exit 0 unless a gate flag is set |
| `npx rhythmguard audit . --scale auto --format github` | Running inside GitHub Actions | A summary notice, then up to 10 annotations per type (GitHub shows no more); with a baseline only the new findings, as errors |
| `npx rhythmguard audit . --scale auto --since-baseline --fail-on-new-drift` | Gating a change in CI | Exit 1 only when the change introduced drift not in `.rhythmguard-baseline.json`. Use the directory and scale the baseline was written with |
| `npx stylelint "**/*.{css,scss}"` | A Stylelint config with Rhythmguard exists | Standard Stylelint output; messages end with `(rhythmguard/use-scale)` |

JSON finding shapes are documented in [`AUDIT.md`](./AUDIT.md) and typed in `stylelint-plugin-rhythmguard/audit`. Every field an agent should key on is stable within a major version.

## Reading a finding

```
Unexpected off-scale value "13px". Use scale values (nearest: 12px or 16px). (rhythmguard/use-scale)
```

- `13px` is the literal in the source. `12px` and `16px` are the two scale steps around it.
- A message that continues `var(--space-3) holds 12px.` has found the token for the nearest step (`fixWith: "token"`). Write that token.
- Otherwise, if the project has a token for the value you choose (the `prefer-token` rule or the audit's token contract will say so), use the token: `var(--space-3)`, `theme(spacing.3)`, or the Tailwind utility.
- `Unexpected raw scale value "12px". Use var(--space-3) (src/tokens.css).` is a different message: the value is on scale, but a token exists for it. Write the token it names; the path is where the token is declared. `No known token holds this value` means none of the mapped tokens matches; pick the nearest token or ask before adding one.
- A message ending in `No spacing tokens were found for scale "auto"; using preset "rhythmic-4"` means the scale was not the project's own. Treat it as informational, not as a reason to add tokens.
- A sentence after the built-in text, such as `See docs/spacing.md for approved exceptions.`, is the project's own `note`. Read the file it names before changing a value; it is where approved exceptions are recorded.

## What Rhythmguard does not do

It reads source files, not the rendered page: it cannot tell you that two boxes look misaligned in a browser. It does not check colors or hex values. It does not enforce token usage unless `prefer-token` is enabled. The Stylelint rules do not see Tailwind class strings; that is the ESLint companion (`stylelint-plugin-rhythmguard/eslint`), which must be configured separately. SCSS files are audited only when `postcss-scss` is installed; otherwise the audit counts them as skipped and says so. An agent that expects any of these will look for findings that never come.

## Why the defaults are quiet

Zero, percentages and hairlines (one CSS pixel or less) are exempt, and the scale is inferred from the project's own tokens rather than assumed. The [quiet benchmark](./QUIET_BENCHMARK.md) runs the `recommended` profile against public design systems on every change and fails if the findings move. What the tool reports is meant to be worth an agent's attention; if it is not, that is a bug, and a reproduction in an issue is enough.
