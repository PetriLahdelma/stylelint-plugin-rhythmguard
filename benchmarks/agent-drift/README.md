# Agent drift

How much of what an AI coding tool writes stays on the design system the project already has?

This is a separate study from two others in this repository. [State of Spacing](../../docs/STATE_OF_SPACING.md) measures code that people have already published. The [agent evals](../../docs/AGENT_EVALS.md) ask whether a linter finding gets an agent back to zero, and most of their tasks ask for an off-scale value on purpose. Here nobody asks for one, so every off-system value is the tool's own choice.

A second study asks the same in a [large, half-migrated codebase](./HALF_MIGRATED.md). Drift was low there too.

The method below was committed before the first run. Later changes are listed in the change log at the end.

## Method

**The project.** Each run starts from a fresh copy of a small HTML and CSS project ([`project/`](../../scripts/bench/agent-drift/project/)): a token file, a button, a card and one page, all of them built from tokens.

**Two systems, same token names.** The `conventional` system uses the values most projects use (4, 8, 12, 16px spacing). The `unusual` system uses 5, 10, 15, 25, 35, 50 and 70px. They share no spacing step. A tool that writes `padding: 12px` out of habit looks right in the first and is caught in the second.

**Two levels of guidance.** In `files-only` the prompt says nothing about a design system; the tool has to notice the tokens. In `design-md` the project also holds a [`DESIGN.md`](../../scripts/bench/agent-drift/systems/unusual/DESIGN.md) that lists every token and forbids other values, and the prompt says to follow it.

**Two briefs.** A billing page and a notifications page ([`briefs.json`](../../scripts/bench/agent-drift/briefs.json)). They describe content and feel ("compact", "room to breathe") and contain no numbers.

**No linter and no second attempt.** The first finished answer is scored.

**A clean context.** The tool starts in the project directory with the user's own instructions, memory, plugins and MCP servers switched off, so it sees the project and the prompt and nothing about this study. A run that cannot be isolated is not counted.

## What is counted

Every spacing (`margin`, `padding`, `gap`), `border-radius`, font-size and colour value in the CSS, `<style>` blocks and `style` attributes the tool added. The scorer is [`lib.mjs`](../../scripts/bench/agent-drift/lib.mjs) and does not use Rhythmguard's rules.

| Kind | Meaning |
| --- | --- |
| Token | `var(--space-3)`, or `calc()` of tokens that lands on a step |
| Hard-coded, right value | `15px` where the system has a 15px step |
| Off-system | A value the system does not have, or a token name that does not exist |

- **Drift** is the off-system share: off-system / (token + hard-coded + off-system). The second number is how many runs had no off-system value at all.
- A custom property the tool defines is followed to the value it holds.
- Left out: zero, spacing of 1px or less, percentages, viewport units, keywords, `transparent` and `currentColor`. Values in `em` are listed apart and not judged. Widths, heights, borders, offsets (`top`, `inset`), transforms and line heights are not scored, because the systems define no tokens for them.
- A literal shadow counts through its colour. A shadow token is not counted.
- The Rhythmguard audit runs on the same files, and its spacing count is printed beside the scorer's.

Values in one run are not independent, so the number of runs, not the number of values, is the sample size.

## Run it

```bash
node scripts/bench/agent-drift/run.mjs exec --edition my-run --tool claude-code --model sonnet --repeats 3
node scripts/bench/agent-drift/run.mjs score --edition my-run
```

`exec` uses the tool's own sign-in and spends its quota: 8 runs per model and repeat. Another tool needs one entry in [`tools.json`](../../scripts/bench/agent-drift/tools.json) with the command that starts it without a person. `score` costs nothing and rebuilds the numbers from the kept files.

## Results

### 2026-12 pilot: little drift, and almost none with a DESIGN.md

24 runs on 2026-12-25 with Claude Code 2.1.358: `claude-haiku-5-5`, `claude-sonnet-5-6` and `claude-opus-5-6`, 8 each. No run failed, and none was repeated or removed. [All numbers](./2026-12-pilot/RESULTS.md), [every file the tools wrote](./2026-12-pilot/runs/).

| | Runs | Values judged | Off-system | Share | Runs with none |
| --- | ---: | ---: | ---: | ---: | ---: |
| All | 24 | 2,304 | 51 | 2.2% | 13 |
| Tokens in the project, nothing said (`files-only`) | 12 | 1,163 | 47 | 4.0% | 4 |
| With `DESIGN.md` (`design-md`) | 12 | 1,141 | 4 | 0.4% | 9 |

| Off-system share | `files-only` | `design-md` |
| --- | ---: | ---: |
| Haiku 5.5 | 7.7% | 0.0% |
| Opus 5.6 | 2.8% | 0.8% |
| Sonnet 5.6 | 0.8% | 0.3% |

What it shows:

- **The tools noticed the tokens without being told.** In the `files-only` runs, 95% of the values were tokens.
- **With `DESIGN.md`, no run invented a literal value.** The 4 values counted there are bottom paddings such as `calc(var(--space-7) * 2)`: larger than the largest step, but built from tokens.
- **We found no sign that the tools fall back on familiar values.** We expected more drift in the `unusual` system. There was less: 12 off-system values against 35 in the `conventional` one, without `DESIGN.md`.
- **Spacing drift was small in-between values.** Across all runs there were 12 invented spacing literals: `2px` and `6px`, and one `7px`. The Rhythmguard audit found the same number.
- **Colour drifted more than spacing,** with 29 values against 20. They were mostly extra tints, hover shades and translucent whites. Rhythmguard does not check colour.
- **One run holds much of the total.** A single Haiku run has 22 of the 51 values. Without it, the `files-only` share is 2.4%.

What it does not show:

- There are 4 runs per model and guidance level, one per cell, so the differences between models are not reliable.
- The project is tiny, tidy and fully tokenised, and each run writes one new page. Large codebases, mixed old and new styles, and long sessions are not tested, and may drift more.
- It covers one vendor. Codex 0.155.1 still loaded the user's personal `AGENTS.md` with every official switch we found, so it has no counted runs. Cursor 2026.12.10 loaded personal skills and plugins that could not be switched off without signing it out, so it has no counted runs.
- The scorer follows a redefined custom property to its last definition only. In this edition that misses one value, `#eff6ff`, in the Haiku run with 22.
- Nobody judged how the pages look.

At list prices the 24 runs come to about $4.30, as Claude Code reports it. They ran on a subscription.

## Change log

- 2026-12-25, before any counted run: one trial run was discarded because it was not isolated. It was started as a subagent of a session that knew about this project, and it had access to that session's instructions and tools. Its output was used only to check the scorer by hand.
- 2026-12-25, before any counted run: the billing brief asked for a card-brand badge. The trial used Visa's own blue there, which is correct for a brand mark but would count as drift, so the brief now asks for a badge that marks the default card.
- 2026-12-25, before the counted runs: a check showed that `--safe-mode` still loaded one personal setting, an "advisor" that lets the tested model ask a stronger one. The runs were made with `CLAUDE_CODE_DISABLE_ADVISOR_TOOL=1`, which removed it. The variable was added to `tools.json` after the runs, so the documented command now does the same. The prompts, systems and scorer did not change.
- 2026-12-27: this page first said that Codex had no runs because of its usage limit. The limit has reset, and the isolation test failed instead. Blocking the file with a macOS sandbox kept it out, but then Codex's own sandbox could not start. No Codex run was made.
