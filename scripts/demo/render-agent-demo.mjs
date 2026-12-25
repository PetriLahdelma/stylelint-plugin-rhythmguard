#!/usr/bin/env node
/**
 * Renders assets/agent-demo.gif from docs/agent-demo/recording.json, the log of
 * one real agent run. Every line of CSS and every lint message on screen comes
 * from that file; the pauses, the step captions and the closing "exit 0" line
 * (Stylelint prints nothing when it passes) are added here.
 *
 * Needs Playwright with Chromium, and ffmpeg. Neither is a dev dependency.
 *
 *   node scripts/demo/render-agent-demo.mjs
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const { chromium } = createRequire(import.meta.url)('playwright');

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const recording = JSON.parse(fs.readFileSync(path.join(root, 'docs/agent-demo/recording.json'), 'utf8'));
const target = path.join(root, 'assets/agent-demo.gif');

const [draft, caught, fixed, clean] = recording.events;
if (draft.type !== 'write' || caught.exit !== 2 || fixed.type !== 'write' || clean.exit !== 0) {
  throw new Error('expected the recording to be: write, failing lint, write, passing lint');
}

const escape = (text) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const lines = (text) => text.trim().split('\n');
const draftLines = lines(draft.text);
const fixedLines = lines(fixed.text);

/** A CSS line; `mark` colours the declared value. */
function cssLine(line, mark) {
  const match = line.match(/^(\s+[\w-]+: )(.+)(;)$/);
  return match && mark
    ? `${escape(match[1])}<b class="${mark}">${escape(match[2])}</b>;`
    : escape(line);
}

const lintLine = (line) => escape(line)
  .replace(/"(\d+px)"/g, '"<b class="bad">$1</b>"')
  .replace(/✖/g, '<b class="bad">✖</b>')
  .replace(/nearest: (.+?)\)/, 'nearest: <b class="good">$1</b>)');

const tokens = escape(recording.project['src/tokens.css'].trim());
const caughtLines = lines(caught.output).filter((line) => line.trim() && !line.startsWith('>') && !line.includes('--fix'));

const CAPTIONS = [
  'You ask for a component, in pixels',
  'The agent writes the pixels it was given',
  'Rhythmguard checks them against your tokens',
  'The agent switches to your tokens',
  'Back on the design system',
];

/** One frame: how much of each panel is visible, and for how long. */
function frame({ step, css = [], lint = [], seconds }) {
  return { seconds, html: `
    <header><span class="n">${step + 1}/5</span><span>${CAPTIONS[step]}</span></header>
    <section class="prompt"><i>›</i><p>${escape(recording.prompt).replace(/\b\d+px/g, '<b>$&</b>')}</p></section>
    <section class="file"><h2>${escape(draft.file)}</h2><pre>${css.join('\n')}</pre></section>
    <section class="file tokens"><h2>src/tokens.css</h2><pre>${tokens}</pre></section>
    <section class="lint"><h2>${lint.length ? `$ ${escape(caught.command)}` : ''}</h2><pre>${lint.join('\n')}</pre></section>` };
}

const frames = [frame({ step: 0, seconds: 2.6 })];
const plainDraft = draftLines.map((line) => cssLine(line));
plainDraft.forEach((_, i) => frames.push(frame({ step: 1, css: plainDraft.slice(0, i + 1), seconds: i === plainDraft.length - 1 ? 1.6 : 0.14 })));

const changed = draftLines.map((line, i) => line !== fixedLines[i]);
const flagged = draftLines.map((line, i) => cssLine(line, changed[i] && 'bad'));
const report = caughtLines.map(lintLine);
frames.push(frame({ step: 2, css: plainDraft, lint: [''], seconds: 0.5 }));
frames.push(frame({ step: 2, css: flagged, lint: report, seconds: 4.6 }));

draftLines.forEach((_, i) => {
  if (!changed[i]) return;
  const partial = draftLines.map((line, j) => (changed[j] && j <= i ? cssLine(fixedLines[j], 'good') : flagged[j]));
  const last = !changed.slice(i + 1).some(Boolean);
  frames.push(frame({ step: 3, css: partial, lint: report, seconds: last ? 1.6 : 0.7 }));
});
const done = fixedLines.map((line, i) => cssLine(line, changed[i] && 'good'));
frames.push(frame({ step: 4, css: done, lint: [''], seconds: 0.5 }));
frames.push(frame({ step: 4, css: done, lint: [`<b class="good">✓ exit ${clean.exit}, nothing off the scale</b>`], seconds: 4.5 }));

const page = (body) => `<!doctype html><meta charset="utf-8"><style>
  * { box-sizing: border-box; margin: 0; }
  body { width: 860px; height: 556px; padding: 24px; background: #0c1117; color: #d7dce2; font: 14px/1.5 "JetBrains Mono", Menlo, monospace; }
  header { display: flex; gap: 12px; margin-bottom: 16px; color: #fff; font-size: 18px; font-weight: 700; }
  .n { color: #7d8794; font-weight: 400; }
  section { border-top: 1px solid #2f343b; padding: 12px 0; }
  .prompt { display: flex; gap: 12px; height: 76px; }
  .prompt i { color: #6ba4ff; font-style: normal; }
  .file { float: left; width: 50%; height: 246px; }
  .tokens { color: #7d8794; }
  .lint { clear: both; }
  h2 { color: #7d8794; font-size: 12px; font-weight: 400; margin-bottom: 4px; }
  pre { font: inherit; }
  .lint pre { font-size: 12px; line-height: 1.7; }
  b { font-weight: 700; color: #fff; }
  .bad { color: #f47174; }
  .good { color: #55d1a9; }
</style>${body}`;

const work = fs.mkdtempSync(path.join(os.tmpdir(), 'agent-demo-'));
const browser = await chromium.launch();
const tab = await browser.newPage({ viewport: { width: 860, height: 556 }, deviceScaleFactor: 2 });
const list = [];
for (const [i, { html, seconds }] of frames.entries()) {
  const file = path.join(work, `${String(i).padStart(3, '0')}.png`);
  await tab.setContent(page(html));
  await tab.screenshot({ path: file });
  list.push(`file '${file}'`, `duration ${seconds}`);
}
await browser.close();
// The concat demuxer drops the last duration unless its file is repeated.
list.push(list.at(-2));
fs.writeFileSync(path.join(work, 'frames.txt'), `${list.join('\n')}\n`);
execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'concat', '-safe', '0', '-i', path.join(work, 'frames.txt'),
  '-vf', 'split[a][b];[a]palettegen=max_colors=64:stats_mode=full[p];[b][p]paletteuse=dither=none', '-fps_mode', 'vfr', target]);
process.stdout.write(`${path.relative(root, target)}: ${frames.length} frames, ${Math.round(fs.statSync(target).size / 1024)} kB (stills in ${work})\n`);
