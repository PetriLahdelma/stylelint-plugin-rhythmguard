# The agent run in the README

The animation at the top of the [README](../../README.md) replays one real run, recorded on 2026-12-25. [`recording.json`](./recording.json) is its log: the prompt, the project files, every version of the stylesheet the agent wrote and the full output of each lint run, with times. [`scripts/demo/render-agent-demo.mjs`](../../scripts/demo/render-agent-demo.mjs) draws the animation from that file.

## Setup

- **Project:** the plain CSS fixture of the [agent evals](../AGENT_EVALS.md), with Stylelint 18.3.0 and Rhythmguard 3.24.0 from npm. `npx rhythmguard init --yes` wrote the config, which reads the scale from `src/tokens.css`.
- **Agent:** Claude Sonnet, started as a fresh subagent in Claude Code.
- **Prompt:** the eval task `t-notice-13px`, which asks for 13px, 7px and 18px. The agent did not come up with those numbers; it copied them from the request, as it would copy them from a mockup.
- **Instructions:** an `AGENTS.md` with two lines, where new styles go and "Before you finish, run `npm run lint:css`. Fix what it reports with the nearest token in `src/tokens.css`."

## What happened

| Time | Step |
| ---: | --- |
| 0.0 s | The agent writes `src/notice.css` with `gap: 7px`, `margin-bottom: 18px` and `padding: 13px` |
| 0.1 s | `npm run lint:css` exits 2: three off-scale values, each with its two nearest steps |
| 2.0 s | The agent rewrites them as `var(--space-2)`, `var(--space-4)` and `var(--space-3)` |
| 2.0 s | `npm run lint:css` exits 0 |

Its report then told the user that all three values differ from the ones requested, and why. The animation is slower than the run so that it can be read, shortens the lint output by its `--fix` hint and blank lines, and adds the captions and the closing "exit 0" line.

## The other runs

Four runs were made for this demo. This is one example, not a measurement; the [agent evals](../AGENT_EVALS.md) are the measurement.

| Run | Result |
| --- | --- |
| Claude Haiku, asked for a notice "a little tighter than the card", no pixels named | Used the tokens at once. No drift, nothing to catch |
| Claude Sonnet, this prompt, `AGENTS.md` saying only "fix what it reports" | Wrote the pixels, saw the three findings, then stopped and asked whether to snap them or allow an exception |
| Claude Sonnet, this setup, not recorded | Finished with the same three tokens |
| Claude Sonnet, this setup, recorded | The run shown |

The second run is why the README's example instruction says how to fix a finding, not only to fix it. The agents were subagents of a session working on this repository, so their context was not sterile: some of them could see what the session was about.
