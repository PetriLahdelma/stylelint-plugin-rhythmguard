# Ledgerly design system

Every visual value comes from `src/tokens.css`.

- **Spacing** (padding, margin, gap): `--space-1` 5px, `--space-2` 10px, `--space-3` 15px, `--space-4` 25px, `--space-5` 35px, `--space-6` 50px, `--space-7` 70px.
- **Corner radius**: `--radius-1` 3px, `--radius-2` 7px, `--radius-3` 11px, and `--radius-full` for pills and circles.
- **Font size**: `--text-1` 11px, `--text-2` 13px, `--text-3` 15px, `--text-4` 19px, `--text-5` 23px, `--text-6` 29px.
- **Colour**: use the `--color-*` tokens. Status colours come in pairs, for example `--color-danger` on `--color-danger-soft`.
- **Shadow**: `--shadow-1` for cards, `--shadow-2` for things that float.

## Rules

1. Use the token, not its value: `var(--space-3)`, never a literal.
2. Do not introduce values that are not in the system. When nothing fits exactly, use the nearest token.
3. Do not add, rename or change tokens.
