---
name: th-2027
description: Tropical Hub's 2027 visual identity, for apps and websites. Colors (deep green, cream, and the leaf gradient, orange to magenta), Libre Baskerville with Albert Sans, the leaf with its vein, logos and business units, and the product layer the brand does not provide, with ready light and dark tokens with checked contrast, button, sidebar, form, table, status, chart, empty screen, email, and motion. Also includes the playbook to rethink the design of an existing app without breaking what works. Use to create, redesign, rethink, or review the look of any Tropical Hub app, website, landing page, email, post, or piece, to replace the old identity with the new one, to create tokens, light and dark themes, app logo or icon, and when someone says "padrão Tropical" (Tropical standard), "design 2027", "TH 2027", "rebrand", or "cara da Tropical" (the Tropical look).
---

# TH 2027

The brand was designed for websites. An app is something else: the person spends the day in it, with small text, tables, forms, and a dark theme. So the skill has two paths over the same brand. Choose one before designing.

| About to do | Read |
|---|---|
| App: screen, component, theme, system email | `references/app.md` |
| Replace the look of an existing app | `references/rethinking-an-app.md`, then `references/app.md` |
| Website, landing page, post, deck | `references/brand.md`, `references/site-components.md`, `references/site-patterns.md` |
| Logo, leaf, business unit, pattern, use of the HubSpot brand | `references/brand.md` |

How the screen behaves (states, form, list, motion, text, responsiveness) belongs to `th-ui-screens`; sidebar, `th-sidebar`; dashboard and chart, `th-dashboard`; chat, `th-chat`. This skill only says what it all looks like. If they disagree on a visual value, this one wins.

## Files

- `assets/tokens.scss`: app tokens, light and dark. Copy it into the project; do not rewrite it from memory.
- `assets/_forest.scss`: the green surface (sidebar, entry), which redefines the same color roles.
- `assets/brand/`: green and cream logos, leaf in SVG and PNG, masks of the body and the vein, synapse leaf, pattern.
- `assets/units/`: official lettering of the four business units, to use as a mask.
- `scripts/contrast.py <tokens.scss>`: checks the contrast of the pairs in both themes.
- `examples/starter.html`: a website page with everything together. It is not a model for apps.

## Applies everywhere

- **Brand colors:** deep green (Verde Profundo) `#10312B` is the anchor; cream (Creme) `#FDF5EB` is the light background; orange `#FF4800` and magenta `#E40694` live in the leaf gradient and in small accents.
- **The gradient is rare.** Leaf, one primary button per view and, on a website, one word of a title. Spread around, it stops pointing at what matters.
- **Fonts:** Libre Baskerville 400 only in titles; Albert Sans everywhere else. Buttons, labels, numbers, and fields never in Baskerville.
- **A button is a rectangle with rounded corners,** never a pill.
- **Leaf:** always the official one, with the vein. Dark vein on light, cream on dark.
- **Logo:** only the official file, at least 120 px wide, never distorted, recolored, or typed with a font.
- **Restraint.** When in doubt between one more effect and more breathing room, choose room. Falling leaves, glow, glass, and 3D belong to website pages.
