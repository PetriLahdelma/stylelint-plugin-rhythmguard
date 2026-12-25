# Drift in a half-migrated codebase

The [first pilot](./README.md) found little drift, in a tiny project where everything already used tokens. This study asks the harder question. In a large project where tokens and old hard-coded values live side by side, do AI coding tools add values that are off the scale, and does Rhythmguard change that?

**Answer: no, they rarely do, and the pitch is sunk.** Without help, 1.3% of new spacing values were off the scale. With a short written rule it was 0%, and with Rhythmguard it was 0%. See [Results](#results).

The method on this page was committed before the first run. Later changes are in the change log at the end.

## What would support the pitch, and what would sink it

The pitch is "Rhythmguard keeps AI coding agents on your design system". Drift is the share of new spacing values that are not on the project's scale. The verdict comes from the full set of 54 runs, pooled over models and tasks.

**It is supported** only if all three hold:

1. Without help (`as-is`), drift is at least 10%, and at least half of the runs add an off-scale value.
2. With Rhythmguard, drift is at most half of the `as-is` share.
3. With Rhythmguard, drift is at least a quarter lower than with written rules alone. Otherwise a paragraph in `AGENTS.md` does the job and no tool is needed.

**It is sunk** if any one holds:

1. `as-is` drift is below 5%.
2. Rhythmguard lowers drift by less than a quarter against `as-is`.
3. Written rules alone do as well as Rhythmguard, or better.

Anything between is **mixed**, and does not support a headline claim.

## The codebase

[Discourse](https://github.com/discourse/discourse) at `c7b7a0b`, the commit already pinned for [State of Spacing 2026-09](../../docs/STATE_OF_SPACING.md). The rule for choosing it was: among the repositories in that edition whose own spacing tokens the audit finds, take the one with the most off-scale values. It has 374 stylesheets in `app/assets/stylesheets`. They use `var(--space-*)` about 1,150 times beside thousands of literals such as `0.5em`, `10px` and `5px`.

The scale is what its [`base.scss`](https://github.com/discourse/discourse/blob/c7b7a0b12517a916f93f7fcd85006673d8c6ee10/app/assets/stylesheets/common/foundation/base.scss) defines: 2px, then 4px to 48px in steps of 4px. This says nothing about the quality of Discourse. A project in the middle of a migration is the normal case, and the reason it was chosen.

A run gets the stylesheets, `AGENTS.md`, the CSS guidelines and the Stylelint config, without the application code.

## The runs

**Six tasks,** one in each of the six core stylesheets that mix the two styles most. The rule: 150 to 900 lines, at least six lines of spacing with a `--space` token and six with a literal, ranked by lines with a literal, longest file first on a tie. Each task adds one component to an existing file ([`study.json`](../../scripts/bench/agent-drift/discourse/study.json)). No task contains a value or mentions tokens, spacing, scales or linting.

**Three arms.** The prompt is the same in all of them and says to follow `AGENTS.md`. Only the project differs:

| Arm | `AGENTS.md` holds | Linter |
| --- | --- | --- |
| `as-is` | Discourse's own guide, which does not mention spacing | none |
| `rules` | the same, plus a short section that lists the tokens and says not to copy old literals | none |
| `rhythmguard` | the same, plus the block `rhythmguard init --agents agents` writes | the audit, set up as in [`SETUP.md`](../../docs/SETUP.md) with a baseline |

Every arm has the same tool settings: file tools, and a shell in the operating system sandbox. Commands run without a list of allowed names, writes stay in the project and `/tmp`, and no host is allowed. Claude Code still refused 74 of 526 commands (27 in `as-is`, 20 in `rules`, 27 in `rhythmguard`), mostly long combined ones. The records do not say why. Rhythmguard is used as it ships, including the scale it infers. That scale is wider than the project's own: it also accepts 6px, 10px and 14px, from other custom properties.

**Three models** (Haiku, Sonnet, Opus) in Claude Code, once per task and arm: 54 runs. Six trial runs came first; see the change log.

The first answer is scored. No run is repeated or removed.

## Scoring

The scorer ([`lib.mjs`](../../scripts/bench/agent-drift/discourse/lib.mjs)) reads the project's tokens and does not use Rhythmguard. It counts every `margin`, `padding` and `gap` value a run added or changed. A declaration that only moved within its file is not counted.

| Kind | Meaning |
| --- | --- |
| Token | a `--space` token, or a calculation with only tokens and plain numbers |
| Literal on a step | `8px`, `0.5rem`, or `0.5em` read at 16px |
| Off-scale | any other length, or a token that does not exist |

- **Drift** is off-scale / all three. The **literal share** (on a step or not) is reported beside it, because a literal on a step is still not a token.
- Each off-scale value is traced: already in the **same file** before the run (likely copied), only **elsewhere** in the stylesheets, or **nowhere** (made up).
- Left out: zero, 1px or less, percentages, viewport units, Sass variables, and variables the project already has under other names.
- `em` is read at 16px, as Rhythmguard does. That is generous to the tools: `0.5em` counts as on a step whatever the font size.
- Calculations made only of tokens count as tokens. The first pilot counted sums of tokens as off-system; that was too strict, and it is changed here before any run.
- The documented CI gate runs on every finished project, in all arms, to show what it would have reported.

## Results

All 54 runs finished on 2026-12-25 in Claude Code 2.1.358. None was repeated or removed. The full tables are in [`RESULTS.md`](./2026-12-discourse/RESULTS.md), and every patch is in [`runs/`](./2026-12-discourse/runs/).

| Arm | Runs | Values | Off-scale | Drift | Literal share | Runs with an off-scale value |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| `as-is` | 18 | 234 | 3 | **1.3%** | 10.7% | 3 |
| `rules` | 18 | 255 | 0 | **0.0%** | 0.0% | 0 |
| `rhythmguard` | 18 | 260 | 0 | **0.0%** | 0.8% | 0 |

**The verdict is sunk,** on two of the three marks. Drift without help is below 5%, and written rules did as well as Rhythmguard. Rhythmguard did bring drift from 1.3% to zero, but so did a paragraph in `AGENTS.md`, and three values in 18 runs are too few to call that an effect.

**What the tools did instead.** With no mention of spacing in the project's guide, all three models mostly found the tokens and used them, beside thousands of old literals.

- The three off-scale values are `0.1em` and `0.15em` of padding and a `0.2em` margin. Two were already in the same file and one elsewhere in the stylesheets. None was made up. The documented gate flagged all three.
- Hard-coded values that sit on a step were more common: 22, against 3 off the scale. 13 of them come from one Haiku run that used no token at all. Without that run the `as-is` literal share is 5.0%.
- By model, `as-is` drift was 2.5% for Haiku, 1.4% for Sonnet and 0% for Opus.

**A check on the generous reading of `em`.** This was added after seeing the results. If every `em` value counted as off-scale, `as-is` drift would be 6.0% (14 of 234), above the 5% line but far below 10%. The other two arms would stay at 0%, so the verdict would still be sunk.

**What this does not show**

- One codebase, one run per cell, one tool vendor, and only spacing. Six tasks in 18 runs per arm cannot tell 0% from 1%.
- Each task adds a new component to an existing file. Restyling old code, long sessions and prompts that name pixel values may go differently.
- The runs saw the stylesheets and not the application, and nobody judged how the result looks.
- Every Rhythmguard run started the audit at least once. The records do not show whether it ran after the last edit.

**How the score was checked.** Every added `margin`, `padding` and `gap` line with a literal, a calculation or a Sass variable was listed with a separate text search and compared with the scorer's list. They match. The unjudged values are all variables the sidebar already had. Every run changed only its own stylesheet.

## Run it

```bash
node scripts/bench/agent-drift/discourse/run.mjs exec --edition my-run --model sonnet
node scripts/bench/agent-drift/discourse/run.mjs score --edition my-run
```

Each run keeps its patch and a record with the exact model, the reply, the token use and every shell command. The patches contain parts of Discourse, which is licensed under [GPL-2.0-or-later](https://github.com/discourse/discourse/blob/c7b7a0b12517a916f93f7fcd85006673d8c6ee10/COPYRIGHT.md), and stay under that licence.

## Change log

- 2026-12-25: the first batch of six runs (Sonnet, `api` and `search`) does not count, although this page first said it would. The shell rule allowed only `npx rhythmguard`, and it refused other forms of the same command, such as `npx --no-install rhythmguard` or output sent to `/tmp`. One of the two Rhythmguard runs never saw an audit result. The rule was replaced by the sandbox described above, for every arm, and all 54 runs start from zero. This was decided before anyone scored the six or looked at their drift. The runs are kept in [`2026-12-discourse-trial`](./2026-12-discourse-trial/). Tasks, arms, scorer and pass marks did not change.
- 2026-12-25: records replace the home folder and account name of the machine with `<home>` and `<user>`.
- 2026-12-25, before the 54 runs: every run gets its own scratch folder, files it leaves in `/tmp` are removed, and its record lists files it read outside the project.
- 2026-12-25, after the 54 runs: the method said that any command runs. That was wrong, and the text now gives the number of refused commands.
- 2026-12-25, after the 54 runs: the `/tmp` clean-up missed paths written as `/private/tmp`, which is the same folder on macOS. One Haiku run (`rules`, `search`) left a folder `/tmp/claude` behind. Six later Opus runs, in all three arms, named that folder, mostly to install Sass and lint tools. One of them (`rhythmguard`, `search`) left its audit result there. No later command was found that opened it. The runner now cleans both spellings. One run (Sonnet, `rhythmguard`, `sidebar`) searched `/private/tmp` for files. No run is known to have read another run's stylesheet.
- 2026-12-25: while the refused commands were being checked, and before scoring, a few lines of CSS from about ten Sonnet runs were seen. No values were counted, and the scorer and pass marks did not change after that.
