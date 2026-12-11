/**
 * The package as an ES module project sees it under "module": "nodenext",
 * resolved through package.json `exports` with no path aliases.
 * Nothing here runs; it only has to type-check (tsconfig.consumer.json).
 */
import type { RhythmguardStylelintConfig } from 'stylelint-plugin-rhythmguard';
import plugin from 'stylelint-plugin-rhythmguard';
import embed from 'stylelint-plugin-rhythmguard/configs/embed';
import motion from 'stylelint-plugin-rhythmguard/configs/motion';
import recommended from 'stylelint-plugin-rhythmguard/configs/recommended';
import strict from 'stylelint-plugin-rhythmguard/configs/strict';
import tailwind from 'stylelint-plugin-rhythmguard/configs/tailwind';
import useScale from 'stylelint-plugin-rhythmguard/rules/use-scale';
import eslintPlugin from 'stylelint-plugin-rhythmguard/eslint';

const configs: RhythmguardStylelintConfig[] = [embed, motion, recommended, strict, tailwind];

// The shape a stylelint.config.mjs/.mts writes.
const stylelintConfig: RhythmguardStylelintConfig = {
  extends: ['stylelint-plugin-rhythmguard/configs/recommended'],
  plugins: recommended.plugins,
  rules: { ...recommended.rules },
};

const ruleName: string = useScale.ruleName;
const fromIndex: RhythmguardStylelintConfig = plugin.configs.recommended;
const eslintConfigs = eslintPlugin.configs;

export { configs, eslintConfigs, fromIndex, ruleName, stylelintConfig };
