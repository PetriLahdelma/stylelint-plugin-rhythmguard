# Agent drift

How much of what an AI coding tool writes stays on the design system the project already has?

This is a separate study from two others in this repository. [State of Spacing](../../docs/STATE_OF_SPACING.md) measures code that people have already published. The [agent evals](../../docs/AGENT_EVALS.md) ask whether a linter finding gets an agent back to zero, and most of their tasks ask for an off-scale value on purpose. Here nobody asks for one, so every off-system value is the tool's own choice.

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

## Status

No counted runs yet.

## Change log

- 2026-12-25, before any counted run: one trial run was discarded because it was not isolated. It was started as a subagent of a session that knew about this project, and it had access to that session's instructions and tools. Its output was used only to check the scorer by hand.
- 2026-12-25, before any counted run: the billing brief asked for a card-brand badge. The trial used Visa's own blue there, which is correct for a brand mark but would count as drift, so the brief now asks for a badge that marks the default card.
