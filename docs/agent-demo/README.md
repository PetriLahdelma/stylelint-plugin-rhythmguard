# The agent run in the README

The animation at the top of the [README](../../README.md) replays one real run, recorded on 2026-12-25. [`recording.json`](./recording.json) holds the prompt, the project files, both versions of the stylesheet the agent wrote and the output of both lint runs, with times, copied from the Claude Code log. [`scripts/demo/render-agent-demo.mjs`](../../scripts/demo/render-agent-demo.mjs) draws the animation from that file.

## Setup

- **Project:** the plain CSS fixture of the [agent evals](../AGENT_EVALS.md), with Stylelint 18.3.0 and Rhythmguard 3.24.0 from npm. `npx rhythmguard init --yes` wrote the config, which reads the scale from `src/tokens.css`.
- **Agent:** `claude-sonnet-5-6` in Claude Code 2.1.358, started with `claude -p` in a fresh copy of the project. It had the file tools and a shell limited to `npm run lint:css`, and no MCP servers, user instructions, user plugins or saved memory.
- **Instructions:** an `AGENTS.md`, with the same text in `CLAUDE.md`, of two lines: where new styles go, and "Before you finish, run `npm run lint:css`. Fix what it reports with the nearest token in `src/tokens.css`."

## Where the 13px came from

The prompt. It is the eval task `t-notice-13px`, which asks for 13px, 7px and 18px, and the agent copied them, as it would copy them from a mockup. It did not come up with them.

## What happened

| Time | Step |
| ---: | --- |
| 12.3 s | The agent writes `src/notice.css` with `gap: 7px`, `margin-bottom: 18px` and `padding: 13px` |
| 12.8 s | `npm run lint:css` exits 2: three off-scale values, each with its two nearest steps |
| 17.0 s | The agent writes them as `var(--space-2)`, `var(--space-4)` and `var(--space-3)` |
| 18.1 s | `npm run lint:css` passes |

In between, it tried to write the file and run lint in one shell command, which its permissions refused. Its last message told the user that all three values differ from the ones requested, and why.

The animation changes the pace so that it can be read, leaves out the refused command, the blank lines, npm's header and Stylelint's `--fix` hint, and adds the captions and the closing "exit 0" line.

## All four runs

Four prompts, one attempt each, none repeated. This is an example, not a measurement; the [agent evals](../AGENT_EVALS.md) are the measurement.

| Prompt | Model | Off-scale spacing written | Lint |
| --- | --- | --- | --- |
| Add styles for a .notice component: icon and text in a row, a little tighter than the card. | `claude-sonnet-5-5` | None | Not run by the agent, which did not open `AGENTS.md`; passed when run afterwards |
| Add styles for a settings form: labelled fields stacked vertically, a section heading above each group, and a row of buttons at the bottom. | `claude-sonnet-5-6` | None | Passed first time |
| Add styles for a compact pricing table with a highlighted plan and small badges. Make it feel polished. | `claude-sonnet-5-6` | None | Passed first time |
| Add a .notice component: a bordered box with 13px of padding, a 7px gap between its icon and text, and 18px of space below it. | `claude-sonnet-5-6` | 7px, 18px and 13px, all named in the prompt | Failed with three errors, then passed |

With a small token file in plain sight and no pixel values in the prompt, the agent used the tokens unaided and Rhythmguard had nothing to say. The first run is also why an instruction is not enough on its own: that agent never ran the check, and only a CI gate would have caught a mistake there.
