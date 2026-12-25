# `rhythmguard/prefer-token`

Reports raw length literals where a design token should be used, and autofixes to the token when a mapping is known.

Use it once your token system is stable. Until then, the `migration` config runs it with `allowNumericScale: true` so on-scale literals pass while you build the token map.

```json
{
  "rules": {
    "rhythmguard/prefer-token": [
      true,
      { "tokenPattern": "^--spacing-", "tokenMapFromCssCustomProperties": true }
    ]
  }
}
```

## Examples

```css
/* ❌ Raw literals */
.stack {
  gap: 12px;
  padding: 16px;
}

/* ✅ Tokenized */
.stack {
  gap: var(--space-3);
  padding: var(--space-4);
}
```

Percentages are never reported: `translate(-50%, -50%)` and `inset: 100%` are relative to a box, not spacing decisions.

Message for the failing case, when a mapping holds the value:

```
Unexpected raw scale value "12px". Use var(--space-3) (src/tokens.css). (rhythmguard/prefer-token)
```

The message names the token the fix would write and where that token was read from: the linted stylesheet, a token source, the `tokenMapFile`, or the Tailwind config. An inline `tokenMap` entry has no file and is named on its own. A negative literal is named the way it is written: `Use calc(-1 * var(--space-3)).` When several tokens hold the value, the message names them all and the fix writes none, because picking one would be a guess:

```
Unexpected raw scale value "1.5rem". Use one of the tokens that hold it: var(--space-gutter-24) or var(--space-layout-24). (rhythmguard/prefer-token)
```

When no token holds the value:

```
Unexpected raw scale value "13px". No known token holds this value; use the nearest token or add one. (rhythmguard/prefer-token)
```

## Autofix

Only from an explicit mapping. The rule never guesses a token. Mappings come from, in precedence order:

1. `tokenMap`, inline in the config
2. `tokenMapFile`, a JSON file (see formats below)
3. `tokenMapFromCssCustomProperties`, custom properties in the linted stylesheet whose names match `tokenPattern`, including Tailwind v4 `@theme` blocks
4. `tokenMapFromTailwindSpacing`, `theme.spacing` and `theme.extend.spacing` from a Tailwind v3 JS config

5. the token sources `use-scale` reads for `fixWith: "token"`: custom properties in the linted stylesheet, `scaleSources`, the `audit.tokenSources` files in `.rhythmguardrc.json`, and installed token packages. Names must match the spacing names or `tokenPattern`. The two rules share this resolver, so a token is known to both or to neither.

Fix output is source-aware: a token found in `@theme` or CSS becomes `var(--spacing-4)`, one found in a Tailwind JS config becomes `theme(spacing.4)`.

From the token sources (5), the fix writes a token only when exactly one holds the value in the literal's unit: `1rem` becomes `var(--space-4)` when `--space-4: 1rem`, but `16px` is only told about it. That is the same rule `fixWith: "token"` follows.

### Fixes never guess and never leave a token's scope

Every source follows the same four rules:

- **Two tokens, one value: no fix.** When `--space-gutter: 24px` and `--space-layout: 24px` both hold `24px`, `margin: 24px` is reported with `Use one of the tokens that hold it: var(--space-gutter) or var(--space-layout).` and left as it is. This holds for `tokenMapFile`, `tokenMapFromCssCustomProperties`, `tokenMapFromTailwindSpacing` (`theme(spacing.gutter) or theme(spacing.layout)`) and the token sources alike. A token written in the literal's own unit is preferred over one that only converts to it, so `--space-md: 16px` is written for `16px` even when `--space-4: 1rem` exists. An inline `tokenMap` entry is an explicit choice and settles a value a file left open.
- **A token is written only where it is defined.** A custom property declared at the root (`:root`, `html`, `@theme`) outside `@media`, `@supports` and `@container` is defined everywhere. One declared only under `@media (min-width: 768px)` is written only into declarations under the same condition, and one declared in a component block (`.card { --space-card: 12px; }`) only inside that block. Anywhere else the property would compute to nothing, so the token is not named there either. `@layer` does not limit a token. Token files read through `scaleSources` and `.rhythmguardrc.json` keep their scopes the same way; a component token from another file is never written.
- **No px or rem token for an `em` value, and no `em` token for a px or rem value.** `0.25em` is 4px only where the element's font size is 16px, so a token that holds 4px is named in the message and never written. A token mapped to the `em` value itself (`"0.25em": "--space-inset"`) is written. The other way round, `--space-inset: 0.25em` is named for `padding: 4px` and never written, unless an inline `tokenMap` or a `tokenMapFile` maps the key `4px` to it. A px or rem token for the same value in an earlier source is written instead.
- **No token in a `var()` fallback.** A fallback is what renders when the tokens are missing, so `margin: var(--brand-gap, 8px)` is reported with the token that holds `8px`, and the fix leaves it alone.

### Token kinds

A token is offered only for properties of its kind. With `tokenPattern: "^--space-|^--radius-"` and both `--space-4: 1rem` and `--radius-xl: 1rem`, `padding: 1rem` is pointed at `--space-4` and `border-radius: 1rem` at `--radius-xl`, never the other way round. Radius (`--radius-*`), typography (`--font-*`, `--font-size-*`, `--text-*`, `--fs-*`, `--line-height-*`, `--leading-*`, `--tracking-*`, `--letter-spacing-*`, `--word-spacing-*`) and motion tokens serve only their own properties; spacing and size tokens (`--space-*`, `--size-*`) serve spacing and size properties alike, since many systems space with `--size-*`. A token whose name declares no kind (`--gap-md`) is offered anywhere. `outline-offset` is checked with the `radius` group but takes spacing tokens: it is the gap between the border edge and the outline, and a radius token there would move every focus ring when the corner radius changes. `use-scale` with `fixWith: "token"` applies the same matching.

## Token file formats

`tokenMapFile` accepts three JSON shapes.

Flat token-to-value:

```json
{ "--spacing-4": "16px", "--spacing-3": "12px" }
```

Style Dictionary:

```json
{ "--spacing-4": { "value": "16px" } }
```

W3C DTCG:

```json
{
  "spacing": {
    "4": { "$value": "16px", "$type": "dimension" },
    "2": { "$value": "8px", "$type": "dimension" }
  }
}
```

Nested DTCG groups are walked recursively and the key path becomes the variable name, so `spacing.4` maps to `var(--spacing-4)`. Non-length values such as colors and fonts are ignored.

Negative literals are replaced with `calc(-1 * var(--token))`, which is valid CSS; `-var()` is not.

The fallback of a token `var()` is a raw value like any other: `padding: var(--brand-gap, 8px)` asks for `var(--space-2)` and the fix writes `var(--brand-gap, var(--space-2))`. A fallback that the token it falls back from already holds (`var(--space-2, 8px)` with `--space-2: 8px`) restates that token and passes. In a Sass expression, a literal next to an operator (`$gap * 12px`) or inside a Sass module function is reported but never fixed.

## Options

| Option | Type | Default | Description |
| --- | --- | --- | --- |
| `tokenPattern` | `string` | `^--space-` | Regex for accepted token variable names |
| `tokenFunctions` | `string[]` | `['var','theme','token']` | Functions treated as tokenized values |
| `allowNumericScale` | `boolean` | `false` | Migration mode: on-scale literals pass |
| `preset` | `string` | `rhythmic-4` | Scale used in migration mode |
| `customScale` | `Array<number\|string>` | `undefined` | Highest-priority custom scale override |
| `scale` | `Array<number\|string> \| "auto"` | `[0,4,8,12,16,24,32,40,48,64]` | Used when `allowNumericScale` is on. `"auto"` infers it from tokens, see [use-scale](./use-scale.md#automatic-scale) |
| `scaleSources` | `Array<string \| { path, format? }>` | `[]` | Token files consulted first when `scale` is `"auto"` |
| `baseFontSize` | `number` | `16` | Used for `rem` and `em` scale checks |
| `unitStrategy` | `'convert' \| 'exact'` | `'convert'` | Matching strategy in migration mode |
| `units` | `string[]` | `['px','rem','em']` | Units considered for numeric scale checks |
| `checkMathBounds` | `boolean` | `false` | Asks for a token for the `clamp()` minimum and maximum and each length argument of `min()` and `max()`: `Unexpected raw clamp() minimum "1rem". Use var(--space-4).` Bounds inside a translate function of `transform` are checked too. See [Fluid values](./use-scale.md#fluid-values) |
| `enforceInsideMathFunctions` | `boolean` | `false` | Lints inside `calc()`, `clamp()`, `min()`, `max()` |
| `mathFunctionArguments` | `Record<mathFn, number[]>` | `{}` | Restricts linting to specific 1-based argument indexes per math function |
| `ignoreMathFunctionArguments` | `Record<mathFn, number[]>` | `{}` | Excludes specific 1-based argument indexes per math function |
| `tokenMap` | `Record<string,string>` | `{}` | Raw value to token replacement map |
| `tokenMapFile` | `string` | `null` | JSON file merged into the map (flat, Style Dictionary, or DTCG) |
| `tokenMapFromCssCustomProperties` | `boolean` | `false` | Build the map from matching custom properties in the same stylesheet |
| `tokenMapFromTailwindSpacing` | `boolean` | `false` | Build the map from `theme.spacing` in a Tailwind config |
| `note` | `string` | `undefined` | Appended to every finding, after the built-in text. Up to 200 characters. Point agents and reviewers at your own rules: `"See docs/spacing.md for approved exceptions."` |
| `tailwindConfigPath` | `string` | `null` | Tailwind config path for `tokenMapFromTailwindSpacing` (`.js`, `.cjs`, `.mjs`). The config is loaded with `require()`, so its code runs; one that uses top-level await is not read |
| `ignoreValues` | `string[]` | CSS global keywords + `auto` | Keyword literals to skip |
| `allowHairlines` | `boolean` | `true` | Never asks for a token for non-zero lengths of one CSS pixel or less. See [Hairlines](./use-scale.md#hairlines) |
| `propertyGroups` | `Array<'spacing' \| 'radius' \| 'typography' \| 'size'>` | `['spacing']` | Built-in property groups, used when `properties` is not set |
| `properties` | `Array<string\|RegExp>` | built-in spacing patterns | Explicit property set; strings may be property names or `/regex/flags` |
| `propertyScales` | `Record<propertyOrRegex, scaleOrPreset>` | `{}` | Per-property scale overrides for migration mode |

Option validation behaves as described for [`use-scale`](./use-scale.md#option-validation).

## Related

- [Tailwind integration](../TAILWIND.md) for the `@theme` extraction preset.
- [`rhythmguard audit`](../AUDIT.md) reports token opportunities and missing or unused tokens across a whole tree before you turn this rule on.
