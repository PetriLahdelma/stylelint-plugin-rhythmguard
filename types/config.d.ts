import type { RhythmguardStylelintConfig } from "./shared";

declare const config: RhythmguardStylelintConfig;

// The CommonJS entry sets `module.exports` to the config itself and the ES module
// entry default-exports it, so `export =` is the shape both see. `export default`
// typed it as `{ default: config }` under "module": "nodenext" (ESM and CJS).
export = config;
