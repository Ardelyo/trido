# Trido brand rules

Single source of truth: theme tokens in `index.css` and motion tokens in `design/motion.ts`.

| Role | Token | Value |
|---|---|---|
| Primary / actions / active | `trido` (`trido-deep` for pressed/dark) | `#1550aa` / `#0d3a80` |
| Text, headings, dark surfaces | `ink` | `#0a1a3a` |
| Highlight / focus ring / "new" | `sun` (`sun-soft`) | `#ffcc00` / `#ffd633` |
| Page background | `paper` | `#e4e3e0` |

- **Tints** use opacity of the brand colour (`bg-trido/5`, `border-trido/20`) — never `blue-*` or `indigo-*`.
- **Semantic colours** stay semantic: `emerald` success, `amber` warning, `rose`/`red` danger. Category colour-coding inside tool palettes (dock, periodic table, charts) is allowed.
- **Shape**: `rounded-sheet` (docks, drawers, dialogs), `rounded-2xl` cards, `rounded-full` pills/buttons. **Elevation**: `shadow-float`, `shadow-lift`.
- **Type**: headings use `font-display` (Inter Tight), UI/body Inter, code JetBrains Mono, long-form documents Merriweather.
- **Motion**: only presets from `design/motion.ts` (`spring.snappy|smooth|bouncy`, `tween.*`, `variants.*`); `MotionConfig reducedMotion="user"` is global.
- **Naming**: product is **Trido** (never "Trido++"); descriptor "AI Smartboard Classroom".
- **Defaults the AI draws with** (arrows, placeholders, mindmap root) use `#1550aa`.

## Accessibility token adjustments (WCAG 2.2 AA)

Brand hues are unchanged (`trido`, `ink`, `sun`, `paper`). Only tints, opacities and weights moved to reach AA contrast (4.5:1 text, 3:1 UI). Full audit: `docs/ACCESSIBILITY.md`.

- **Muted greys**: `index.css` overrides the Tailwind theme variables `--color-slate-400` (`#5b6b82`) and `--color-slate-500` (`#4d5d74`) so every existing `text-slate-400/500` is AA on white, `paper` and `slate-50`. Do not use `text-slate-300` for text; use it only for decorative strokes. Placeholders use `slate-500`.
- **Text tints of the brand blue**: `text-trido/60|70|80` and low-opacity `text-ink/NN` are not allowed for text (they fall below 4.5:1). Use solid `text-trido` or `text-ink` (or `text-ink/75` at minimum for secondary copy). Opacity tints stay fine for backgrounds and borders (`bg-trido/5`, `border-trido/20`).
- **Warning actions**: white-on-amber buttons use `amber-700` (not `amber-500`) so label text passes AA; amber stays the warning hue.
- **Focus ring (global `:focus-visible`)**: 3px `ink` outline, 2px offset, plus a `sun` (`#ffcc00`) halo (`box-shadow`, `!important`). It reads on both light and dark surfaces; never remove it with `outline-none` without providing an equivalent. The drawing canvas is the one exception.
- **Selected/active pills** keep `trido` fill with white text and the `ring-sun` accent; selected state must also be exposed with `aria-pressed`/`aria-selected`/`aria-current`, never colour alone.
- **High contrast** (`html.a11y-hc`, Settings > Aksesibilitas, or the OS `prefers-contrast: more`): slate 400 to 700 map to `ink`-level darks, `text-ink/*` and `text-trido/*` become solid, borders go to solid `ink`, backdrop blur is off, links are underlined and the focus ring thickens. Brand hues are still used, with no extra palette.
- **UI scale** ("Besar", 125% / 150%): `--ui-scale` multiplies the root font size, so size UI in `rem`/Tailwind units; fixed `px` text does not scale.
- **Targets**: primary controls are at least 44x44 CSS px (`h-11`/`min-h-11`/`w-11`); nothing interactive may be smaller than 24x24 (enforced by `e2e/a11y.spec.ts`).
