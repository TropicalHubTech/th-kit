# App: the brand on a work screen

## Tokens

Copy `assets/tokens.scss` and `assets/_forest.scss`. A screen uses a role (`--color-text-muted`, `--color-raised`), never the hex or the brand color. If the app already has token names, keep its names and change the values: renaming everything mixes a visual change with a code change and hides defects.

Both themes come from `light-dark()` over `color-scheme`: one property on `<html>` switches the theme, with no script before the first paint and no duplicated block.

**Every app has both themes, and light is the default:**

- Light for everybody until the person chooses otherwise, even on a device set to dark. Do not follow `prefers-color-scheme` and do not use `color-scheme: light dark` on the page.
- The person switches in their own account, between light and dark, and sees the change at once.
- The choice is in a cookie, so the server already sends `data-theme` on `<html>`: reloading never flashes the other theme.
- Entry, error and empty screens respect the choice too. Each screen is proven in both themes before delivery.

If you changed or added a color, run `scripts/contrast.py` on the app's token file. Minimum of 4.5:1 for text and 3:1 for control outlines, icons, and fills, in both themes and on every surface where the color appears.

## What changes from the brand, and why

| In the brand | In the app | Reason |
|---|---|---|
| Leaf gradient on the button, white text | `--gradient-action`, the same hues darkened | White on pure orange gives 3.4:1 |
| Magenta and orange as text accents | Only on the leaf, the primary button, and in drawings | Not enough contrast for small text on cream |
| Baskerville on H1 to H4, up to 108 px | Only on the page title, the entry title, and an opening number, when there is one | Serif in labels and tables tires and misaligns |
| 18 px body | 14 to 15 px, 13 px for secondary, 12 px minimum | Work density |
| "Bora conectar →" | The verb of the action | The phrase belongs to the website |
| Black `#080808` as dark background | Very dark green (`#0c1a17`) | Pure black with cream text vibrates in long use |
| Pattern, 3D, falling leaves | Out | They compete with the work |

## Surfaces

- **Three planes in light:** cream page, support area one shade above, white card. In dark, the same three in greens that get lighter. Separate with planes and thin lines; shadow only on what floats (menu, dialog, dragged card).
- **The green surface** (`forest`) is for the sidebar, the bottom bar on phones, and the entry screens. It is the same in both themes and redefines the color roles, so any component works on it without a variant of its own. The page sits inside it, as a card with rounded corners.
- **Measures:** card padding in `--card-inset` (24 px, 16 on phones); corners of 6 px on a tag, 8 on a small control, 12 on a control and on a block inside a card, 16 on a card. The reasoning, with the other finishing rules: `th-ui-screens/references/visual-refinement.md`.
- **No colored background on a content block** to "bring it to life". Color appears where it means something.

## Button

- Primary: action gradient, one per view. An open dialog is another view.
- Secondary: 1 px outline in `--color-control-line`. Quiet: no outline. Text: light underline. Danger: solid red, only on the confirmation of what cannot be undone.
- Heights `--control-sm/md/lg`; on touch, 44 px. Smaller radius on the small one, 12 px on the large one. The brand's gradient border belongs to the website.
- A selected item, active tab, and enabled filter do not use the gradient: they use `--color-selected` with strong text.

## Status, category, and chart

- **Meaning** (success, warning, danger, info) has three pieces: text, fill, and light background. Always with a label or icon beside it, never color alone. None of them is a stop of the gradient, so the brand does not look like an alert.
- A **category** created by the person or by the system uses the nine `--tone-*`, icon in the ink and background in the `-tint`. Order matters: neighbors differ in lightness too.
- A **chart** uses `--chart-1` to `--chart-3`, in order and fixed by subject. Do not use the brand's orange and magenta as series: side by side they confuse people who cannot tell red from green.
- The business unit colors (revops, solutions, studio, training) identify the unit, and that is all. They never become status, series, or app theme.
- Another brand's color (connected service, assistant) stays in its logo.

## Brand inside the app

- Logo at the top of the sidebar and on the entry screens; in the collapsed rail and the browser icon, only the leaf.
- The leaf may have one state role, only one, chosen for the app: loading the new version, achievement, agent working. Leaf as decoration on a card, title, or list, no.
- A leaf that appears on the first paint goes as SVG inside the page (`assets/brand/leaf.svg`); through a mask, it loads later and flashes. With more than one on the page, give each one's gradient its own id.
- A leaf assembled only with the body mask has no vein: use body and vein.
- If the app has its own name, the name goes in Albert Sans beside or below the logo, without imitating the business units' lettering.

## Empty screen, entry, and email

- **Empty screen:** a thin line drawing in the text color, with a single piece in a brand color, one sentence, and the action. Show the person the directions first, as `th-ui-screens` requires.
- **Entry (login, invite, code):** green surface, cream logo, title in Baskerville, one narrow column.
- **System email:** green band with the cream logo as an image and the title in Baskerville; white body on cream; button in the action gradient with `#e02056` as the solid color for clients that do not render gradients; link `#c90482` in light and `#ff6fc4` in dark. Every font stack ends in a font the email reader has.

## Fonts

Load Albert Sans (variable) and Libre Baskerville 400 through the framework's font loader, served by the app itself. Numbers with `font-variant-numeric: tabular-nums` across the whole body. Code in `--font-code`, from the system.

## Verification

1. `scripts/contrast.py` with no failure on the app's token file.
2. No hex outside the token file, the drawings, and the email theme.
3. One gradient button per view, counted screen by screen.
4. Captures in light and dark, on computer, tablet, and phone, opened and examined against the 25 rules of `visual-refinement.md`: screen full of data, empty, with an error, dialog and menu open.
5. In grayscale, status and charts are still understandable.
6. Side by side with another Tropical Hub app on the same standard, they look like they come from the same house.
