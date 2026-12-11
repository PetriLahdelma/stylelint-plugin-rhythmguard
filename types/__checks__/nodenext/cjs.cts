/**
 * The package as a CommonJS project sees it under "module": "nodenext".
 * Nothing here runs; it only has to type-check (tsconfig.consumer.json).
 */
import recommended = require('stylelint-plugin-rhythmguard/configs/recommended');
import strict = require('stylelint-plugin-rhythmguard/configs/strict');
import type { RhythmguardStylelintConfig } from 'stylelint-plugin-rhythmguard';

const configs: RhythmguardStylelintConfig[] = [recommended, strict];
const rules = recommended.rules;

export = { configs, rules };
