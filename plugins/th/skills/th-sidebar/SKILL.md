---
name: th-sidebar
description: >-
  Tropical Hub rules for sidebars, side menus, navigation panels, icon rails, and mobile drawers. Covers token geometry (one axis for every icon, one edge for every label, the right mirroring the left), recipes for each region (brand and workspace switch, tabs, sections, tree, counts, color tile, usage card, user card, double rail), collapsing to a rail with nothing jumping, and a checklist measured in the browser. Includes the catalog of sidebar models (fixed, wraparound, floating, rail, double rail, drawer, top bar with contextual sidebar), the rule to show the models in an artifact so the person chooses before any design, and how to split items into collapsible groups. Use to create, redesign, polish, audit, or review any sidebar or side menu, to add a screen or link to one, and when someone says the sidebar is crooked, misaligned, ugly ("feia"), cluttered ("poluída"), crowded ("cheia"), mixed up ("misturada"), unordered ("sem ordem"), or jumps when collapsing ("pula ao recolher").
---

# Sidebar

A beautiful sidebar is quiet and exact: neutral background, thin icons on one axis, text on one edge, a single active item, and color only where it means something. Do not adjust alignment by eye: it comes from a few measures, and everything else is math.

It applies together with `th-ui-screens` (primitives, SCSS, Huge Icons, animation) and with its noise budget (the visual clutter reference). Where a noise rule appears here, it is only that rule applied to the sidebar.

- Finished, measured example: `examples/sidebar.html`, opened straight in the browser. It is a reference for geometry and looks, in plain HTML; in the project, rebuild it with the in-house primitives and SCSS.
- Splitting items into groups, opening and closing, what changes by role and on phones: read `references/groups.md` before creating a sidebar or adding an item to an existing one.
- Collapsing to a rail or opening as a drawer: read `references/collapsing.md` before writing.
- Choosing the model (fixed, wraparound, floating, rail, double rail, drawer, top bar with contextual sidebar) and showing the options in an artifact before designing: `references/models.md`.

## 1. Path

**New sidebar**
0. Show 4 to 6 models in an artifact and wait for the choice (`references/models.md`), unless the person has already said which one they want.
1. List what goes in, cut (section 2), and **group** (`references/groups.md`), already thinking of the role that sees the most items. Only then design. The sidebar is born with groups, even if it has few items today: grouping later moves everything the person has already memorized.
2. Put the tokens (section 3) on the container that wraps the sidebar **and** the page's top bar, because the two share the same height.
3. Build each region from the recipes (section 5). No loose number that a token can express.
4. States and motion (section 6), collapsing (`references/collapsing.md`).
5. Measure in the browser (section 8).

**Existing sidebar**
0. Count the items the role with the most access sees. More than 7 without a heading, or items on different subjects in sequence, is the first defect to fix: group (`references/groups.md`) before dealing with alignment.
1. Measure before touching: center X of each icon, brand mark, and avatar; left edge of each label; center X of what sits on the right; gap between rows; height of the header and of the top bar.
2. Fit the measured numbers into the tokens and replace each loose value with its token.
3. Fix region by region until the five rules of section 4 hold, and measure again.

## 2. What goes in

From top to bottom, in this order, only what the product really has:

1. **Brand or workspace**, with a switch if there is more than one; on the right, at most three global actions (search, notifications, collapse).
2. **Primary action** (create something) **or** a pair of tabs that switches the sidebar's mode. Never both.
3. **Main navigation** without a heading: 3 to 6 items, only what almost everyone opens every day, by frequency of use.
4. **Groups with a heading** for everything else, by subject: 2 to 5 items each, at most 4 groups. What gets configured once goes in the last one, which starts closed. An empty group disappears; with a single item, it loses the heading.
5. **Fixed footer**, separated by space: a status card (optional), support links (documentation, support, settings), and the user card.

- A new screen goes into an existing group, never loose at the end of the sidebar. If it fits none, review the groups before creating another.
- Nothing appears in two places. What is in the user menu is not repeated in the support links.
- A count only where the quantity changes what the person does. A discreet number, no box, gone at zero. A quantity that only informs goes on the page.
- An attention signal is a dot, at most one per row, and never together with the count.
- A text tag ("novo" (new), "IA" (AI), a live environment) on at most two rows of the whole sidebar, and only while the distinction matters.
- There is only one status card (usage, limit, trial period), and only when the person can act on it.

## 3. Tokens

Seven measures by hand; the rest is math. Changing `--sb-row` resizes the whole sidebar without misaligning it. In a project that already has tokens, the seven point to them (the repository's space, radius, icon size, and duration) and the values below are only the starting point. Departing from the table because of an in-house token is not a defect: say which one and why.

```scss
.appShell {
  --sb-width: 15rem;      // 240px; from 224 to 272px depending on the real length of the labels
  --sb-pad: 0.5rem;       // 8px, outer padding
  --sb-row: 2rem;         // 32px; 28px compact, 40px spacious, 44px on touch
  --sb-column: 1.25rem;   // 20px, icon column; the color tile fills it all
  --sb-icon: 1rem;        // 16px, icon drawing, centered in the column
  --sb-gap: 0.5rem;       // 8px, between the icon column and the label
  --sb-radius: 0.5rem;    // 8px, the same for row, button, and tab

  // Derived: never write the number
  --sb-inset: calc((var(--sb-row) - var(--sb-column)) / 2);
  --sb-spine: calc(var(--sb-pad) + var(--sb-row) / 2);
  --sb-label-edge: calc(var(--sb-pad) + var(--sb-inset) + var(--sb-column) + var(--sb-gap));
  --sb-heading-edge: calc(var(--sb-pad) + (var(--sb-row) - var(--sb-icon)) / 2);
  --sb-step: calc(var(--sb-column) + var(--sb-gap));
  --sb-band: calc(var(--sb-row) + 2 * var(--sb-pad));
  --sb-section: calc(var(--sb-row) / 2);
  --sb-rail: calc(var(--sb-row) + 2 * var(--sb-pad));
}
```

| Measure | Formula | Row 28 | Row 32 | Row 40 |
|---|---|---|---|---|
| Icon axis | `pad + row/2` | 22 | 24 | 28 |
| Label edge | `pad + inset + column + gap` | 40 | 42 | 46 |
| Section heading edge | `pad + (row - icon)/2` | 14 | 16 | 20 |
| Right axis (width 240) | `width - axis` | 218 | 216 | 212 |
| 2nd level icon axis | `axis + step` | 50 | 52 | 56 |
| Header band and rail | `row + 2 * pad` | 44 | 48 | 56 |

## 4. The five alignment rules

1. **One axis for every icon.** Brand mark, icon, tile, and footer avatar are centered on `--sb-spine`.
2. **One edge for every label.** The workspace name and the 1st level items start at `--sb-label-edge`. The section heading starts at the left edge of the icon drawing (`--sb-heading-edge`), before the labels, and so reads as the opening of the group. Its height is that of one row.
3. **The right mirrors the left.** Count, dot, section arrow, header buttons, and user menu are centered on `width - axis`. With more than one button, the last one sits on the axis and the others go to the left, one `--sb-row` each. Whatever is wider than the column (tag, action) ends at `width - pad - inset`; a number inside a card ends at the card's padding.
4. **Rows touch; space groups.** Zero gap between sibling rows, `--sb-section` between groups. No divider line between items or between sections.
5. **One single band at the top.** The sidebar header and the page's top bar have height `--sb-band` and the same midline. Without a top bar, the reference is the first line of the page title: middle of the band = the page's top padding + half the title's line height.

**By level.** Each tree level shifts everything by `--sb-step`: the child's icon falls under the parent's label, and the guide line runs down exactly on the parent's axis. Two levels at most; the third goes on the page.

**Exception.** The bordered user card is a component of its own: it has two lines and an avatar larger than the icon. It aligns by its box (edges at `--sb-pad` on both sides), not by the label edge. Without a border, the avatar is centered on the axis again.

## 5. Recipes

- **Navigation row:** height `--sb-row`, side padding `--sb-inset`, gap `--sb-gap`, radius `--sb-radius`, label on a single line with an ellipsis and the full name in the tooltip. The icon column never shrinks. The whole row is the click target.
- **Active item:** neutral background one shade above the sidebar background, text in the strong color, weight unchanged. No colored bar on the side, no border, no brand color in the background. One active item at a time; with the group closed, the parent takes the highlight.
- **Header:** brand mark or workspace tile in the icon column, name in weight 600 and, if there is a switch, a double arrow right after the name. The buttons use the same height as the row.
- **Mode tabs:** two, side by side, with the same height as the row; the other one has no background. A tab carries the active background only while its page is open; with a navigation item open, it keeps only the strong color, so there are not two highlights. The second tab does not follow the axis.
- **Primary action:** full-width button with a thin outline and a light background. The outline of buttons and cards is an inner shadow (`box-shadow: inset 0 0 0 1px`), because a real border eats the padding and pushes the icon off the axis. Filled with the brand color only if the screen has no other filled button.
- **Section heading:** 12px, weight 500, faint color, normal case. If the section closes, the whole heading is the button and the arrow sits right after the text, so the right axis stays free for the sum of the closed group's counts. The same in all of them.
- **Tree:** 1px guide line in the border color, on the parent's axis, running straight down and curving only at the last child, up to its row. The parent is a button that opens and closes, with the arrow on the right axis. The active child's background starts after the guide line.
- **Breadcrumbs alongside:** the sidebar shows the areas and is never the only way back. A page from the second level down has breadcrumbs in the content, with the same name and the same screen list as the sidebar; the item marked here is the first level there. Rules in `th-ui-screens/references/breadcrumbs.md`.
- **Count:** tabular figures, 12px, faint color, centered on the right axis. Reserve its space so the label truncates first. Above 99, `99+`, also centered on the axis.
- **Color tile:** a square of `--sb-column` with a 6px radius, solid color, and a white drawing. Only for things the person recognizes by color (environments, accounts, projects), never for menu items. A section with tiles does not mix in a line icon, except on a path or state row (see all, failure).
- **Status card:** short title, one meter (ring or bar), and the number. No paragraph. Thin border, light background, no strong shadow. It sits loose in the footer, never inside another box.
- **User card:** with an outline, a 28px avatar, name, and a faint second line (role or email). Without an outline, a 24px avatar and only the name, with the avatar on the axis. Menu on the right in both, and the whole piece opens the menu.
- **Lean user menu:** it is a shortcut, not the home of preferences. It holds at most six actions in up to two groups: who is signed in (name or email, not clickable), a **Configurações** (Settings) item that opens its own page, help and the support routes used every week, and **Sair** (Sign out) last. Everything that is a preference or account matter (name, photo, theme, sounds, passkeys, shortcuts, language, notifications, replay onboarding) lives on the Settings page, in titled sections, not in the menu. A selector with three or more options (theme, language) never opens as a list inside the menu. A new preference is born on the Settings page; if the menu goes past six actions, the excess moves there in the same task. Do not repeat in the menu what is already in the footer's support links.
- **Double rail:** only when the product has areas with their own navigation. The narrow rail (`--sb-rail`) switches area and has only icons with tooltips; the panel beside it shows the navigation of the chosen area. The rail is one shade darker than the panel. The panel's measures count from its left edge, and the panel title starts at `--sb-heading-edge`.
- **Scrolling:** only the navigation scrolls; header and footer stay put. A short fade appears on the edge where there is more content, and disappears when there is no scroll: build it with `container-type: scroll-state` and `@container scroll-state(scrollable: top)`, not with a scroll animation over `mask-image`, which keeps the last value when a group closes and the sidebar stops scrolling. `overflow-x: clip` on the scrolling area and never `overflow: hidden` on the root, which cuts off the focus ring and tooltip. Tooltips and menus go out through a portal. In the navigation, hide the scrollbar (`scrollbar-width: none`): it would take space and push the right side off the axis, and the fade already says there is more. It is the exception to the thin bar of `th-ui-screens`.

### Color, stroke, and type

- Sidebar one shade away from the page background (lighter or darker) or the same color with a 1px border: one of the two, never both.
- Three text shades: strong (active and name), normal (items), faint (headings, counts, supporting text). The faint one passes 4.5:1 contrast in both themes.
- Icons from a single set and style, with a 1.25px stroke on screen, the same on icon and tile (`vector-effect: non-scaling-stroke`). The active one may switch to the filled version, if the set's license includes it.
- Label of 13 to 14px. At most three sizes and two weights in the sidebar: 500 on everything and 600 only on the workspace and person names. Check that the project loads the font's weight 500; if not, add it to the loading, without changing family.
- The dark theme has its own shades: the active item gets lighter instead of darker.

## 6. States and motion

- Hover changes only the background and text color. Nothing grows, slides, or gains a shadow, and the style goes inside `@media (hover: hover)`.
- A state that is on and normal does not show. Live connection, synced, saved: only the drop or the failure gets a signal, on the person's row or on the icon.
- A row action (pin, more options) appears on hover and focus, in place of the count, without changing the width. On touch, it has another way.
- A section opens in 200ms and closes in 150ms, height with opacity, through the project's collapse primitive; the arrow rotates with it.
- **Loading:** skeleton with the same row height and the same icon column, only on what comes from the server. Fixed items are born ready.
- **Failure:** one row in the section itself, with the cause and the retry action. The sidebar stays navigable.
- **Many items:** show the recent ones and a way to the full list. Do not stack dozens of rows.
- A changing count does not recreate the row. Open sections, scroll position, and collapsed state survive navigation and reload, without the sidebar flashing on the first paint.
- `prefers-reduced-motion`: no transition, and the state changes at once.

## 7. Accessibility

- `nav` with an accessible name; the sections are lists, and the heading names its list.
- Current item with `aria-current="page"`. A section that closes is a button with `aria-expanded` and `aria-controls`.
- Keyboard order equal to visual order, with a whole, visible focus ring on every row and button, drawn inward (`outline-offset: -2px`), because the rows touch.
- Dot and tag have text for screen readers. Color is never the only signal.
- 44px target on touch: on phones use `--sb-row: 2.75rem`, and the geometry follows.

## 8. Verification

Measure with `getBoundingClientRect`, not by eye. Tolerance of 0.5px, at rows of 28, 32, and 40px.

- [ ] Every 1st level icon, brand mark, and tile is centered on the axis; 2nd level, on `axis + step`.
- [ ] Every 1st level label starts at the same edge; a long name truncates before the count.
- [ ] Everything on the right is centered on `width - axis`.
- [ ] Zero gap between siblings; the header's midline is that of the top bar.
- [ ] Changing only `--sb-row` keeps everything above with no manual adjustment.
- [ ] The role with the most access sees at most 6 items without a heading, everything else is in a group by subject, and its sidebar fits without scrolling at 900px of height in the initial state.
- [ ] Groups checked with the role that sees the most and the one that sees the least: none empty, no heading over a single item.
- [ ] A closed group shows the highlight of the open page and the sum of what is waiting; the last group, opened with the sidebar full, is entirely in view.
- [ ] One active item, at most one signal per row, no empty section, nothing repeated.
- [ ] Light and dark theme, full list, huge name, loading, failure, and phone captured and looked at.
- [ ] Only the navigation scrolls; focus ring, tooltip, and menu are not cut off.
- [ ] Passes the list in `references/collapsing.md`, if it collapses.
- [ ] Passes the visual clutter audit of `th-ui-screens`.
