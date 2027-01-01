# Responsive: content decides the breakpoint

Read this when you create or review a layout that changes with width, choose a breakpoint or container query, define full-screen height, a fixed bar on a phone, the virtual keyboard and the safe area, and handle anything that depends on hover or touch. What already exists stays where it is: tables that turn into cards by container width and the widths to check are in `pickers-and-tables.md`; horizontal scrolling, the centered content column and toasts outside the safe area are in `visual-finish.md`; layout primitives with responsive props, `Split`, and `Show`/`Hide` by container query are in `screens-and-primitives.md`; dialogs that turn into sheets on a phone and the minimum width of side-by-side fields are in `forms-and-dialogs.md`; the sidebar, rail and drawer are in the `th-sidebar` skill; hover and touch targets are in `states-and-keyboard.md`.

Size is a system: each component changes shape when its own parts no longer fit, page text and spacing move continuously between two sizes, and every screen responds to the real window (browser bar, keyboard, notch) and to the input device in use, not to the screen width.

## Where the breakpoint goes

- **Measure, don't pick.** The breakpoint is the sum of the parts' minimum useful widths plus gaps and padding, rounded up to the next 0.25 rem. Sample calculation: four columns of 176, 120, 96 and 96 px, three 12 px gaps and 2 × 8 px of padding add up to 540 px, or 33.75 rem. In practice, narrow the container until the first thing breaks (a label that wraps, a value that truncates, a crushed column, sideways scrolling) and put the change there, using the longest real data and the longest text in the product, never filler text. In the console, with the container measured:

```js
const cut = (node) => [node, ...node.querySelectorAll("*")].some((el) => el.scrollWidth > el.clientWidth + 1);
for (let width = 1200; width >= 280; width -= 4) {
  container.style.width = `${width}px`;
  if (cut(container)) { console.log(width, `${width / 16}rem`); break; }
}
container.style.width = "";
```

- **The component asks its own container (`@container`); only the shell asks the window (`@media`).** A card, a table or a form shows up in the main column, in a side panel, in a dialog and in a grid cell, and only the container knows how much space it has. `@media` is for the shell (sidebar, header, overall grid) and for what really belongs to the window (safe area, keyboard, orientation).
- **Three container traps.** An element does not query itself: the container is the wrapper (`container: name / inline-size`) and the rules go on the children. With `inline-size` the width cannot come from the content: inside a parent that shrinks to its content (automatic flex item, `inline-block`, automatic grid track, absolute box) the container collapses to zero, so give it a width (`flex: 1; min-width: 0` or `width: 100%`). `container-type: size` also contains the height and collapses it if the height is not fixed: only for a fixed-height panel.
- **Queries in `rem` (container) and `em` (media), in range syntax:** `@media (width >= 48em)` and `@container card (width < 22.5rem)`. They follow the person's text size (someone with larger text drops into the narrow shape sooner, which is right), and range syntax removes the `767.98px` hack and the overlap of `max-width: 768px` with `min-width: 768px` at exactly 768. Check that the project's Sass compiles range syntax.
- **One direction per component.** Mobile-first by default (the base is the narrowest shape and each query adds space, with `>=`). Desktop-first (`<`) only in a dense desktop tool whose small view is designed on purpose. Both in the same component create rules that undo each other.
- **The outer query leaves slack for the inner one.** When the shell collapses the sidebar to give the main column room, the shell's breakpoint sits 8 to 16 px above the width at which the column content would break. Without the slack, in those few pixels (or during the sidebar animation), the table turns into cards and back. For example: the table needs 540 px, the shell measures 800 px, the query sits at 51 rem.

## Layout shapes, not devices

Each shape change is decided by content and keeps the same things in the same order. Reorganizing does not hide what people came for; a column that drops on a phone only drops if the detail view shows it.

| From, to | When (the content rule) |
|---|---|
| List with detail beside it, to a single pane | The detail would be narrower than ~26 rem: the list is the page, the detail slides in on top with a Back control that returns to the same scroll position. |
| Action bar, to actions plus a "more" menu | The actions do not fit (measured, not by breakpoint): the lowest-priority ones move to the menu first, the primary one never. |
| Two-column form, to one | A field would be narrower than the largest value expected in it: one column, label above, primary button full width at the bottom. |
| Hints and hover cards, to touch | By input device, never by width: tap or long press opens them. |

Layouts that need no breakpoint (stack, wrapping group, `repeat(auto-fit, minmax(min(16rem, 100%), 1fr))` grid, a bar that wraps below the content) come first; add a query only where a component changes shape.

A shape change caused by the person (collapsing the sidebar, opening a panel, rotating the device) animates with the motion tokens, using only `transform` and `opacity`, and an item that moves from one place to another slides from where it was. Dragging the window edge changes the shape at once, only once per crossing of the breakpoint.

## Fluid text and spacing

- **Only these are fluid:** page gutter (16 to 40 px), space between sections (32 to 80 px), page title (22 to 28 px in an app) and display text. **Fixed:** control text, icon, border, radius, table row height, button padding, field and menu item. An app whose buttons grow with the window looks like a web page, not a tool.
- **Range from 360 to 1280 px** (320 if the smallest phone is supported, or 400% zoom over 1280). Outside it the value is fixed; the content column stops growing where `max-inline-size` limits it (reading text between 45 and 75 characters per line, `~65ch`, at every width: a wide screen gets columns or margin, never a longer line).
- **Formula, always with `rem` in the middle so zoom works:** `clamp(min, intercept_rem + slope·vw, max)` with slope = (max − min) / (end width − start width) and intercept = min − slope × start width. From 16 to 20 px between 360 and 1280: `clamp(1rem, 0.9022rem + 0.4348vw, 1.25rem)`. The maximum is at most 2.5 × the minimum, or the text does not reach 200% on zoom (WCAG 1.4.4); display text that needs to grow more than that starts at 26 px or more, or gets a second step at a breakpoint. Never `font-size: 4vw`, and never a `clamp` whose middle is only `vw`. Inside a component, use `cqi` instead of `vw`. The values live as tokens in the global CSS, never loose in modules.

## Screen height, keyboard and safe area

- **Height:** in app shells, chat and checkout, `min-height: 100vh; min-height: 100dvh`, so the bottom bar sits above the browser bar; `100svh` for a hero (it does not grow or reflow when the bar hides); `100lvh` only for a background that has to run under the bars. `100vh` alone on a phone is the larger height, and the bottom 80 to 150 px end up under the browser bar. Never set a height from a `window.innerHeight` read once.
- **The keyboard is part of the window.** It covers about 40% of the screen (≈ 290 to 340 px). The fixed action bar and the message field stay above it: with `interactive-widget=resizes-content` in the viewport meta, Chrome on Android shrinks the layout viewport and `dvh`; iOS Safari ignores it and only shrinks the visual viewport, so read `window.visualViewport` (height and `offsetTop`), write the covered height to a CSS variable in a `resize` listener and raise the bar by it. The bottom tab bar hides while the person types, and the focused field scrolls to sit above the bar.
- **Safe area:** the viewport meta takes `viewport-fit=cover` (in Next, `viewport.viewportFit`), and every fixed bar and edge-to-edge screen uses `padding: max(<design spacing>, env(safe-area-inset-bottom))` (and the other edges). The background goes to the edge, the content stays inside. Portrait references: bottom 34 px (21 in landscape), top 47 to 59 px, sides in landscape 47 to 59 px. Without `viewport-fit=cover` the inset is zero and the browser leaves bands; with it and without `env()`, the content sits under the notch.

## Touch and pointer

- **Width is for layout; `pointer` and `hover` are for input,** and both change during a session (a touch monitor gets connected, a foldable). An iPad Pro has 1024 to 1366 px and a finger; a narrow desktop window has a mouse. If JavaScript needs to know, read `matchMedia("(pointer: coarse)")` and listen for `change`.
- **Hover only as an extra, with a keyboard and touch path:** rules in `states-and-keyboard.md`. A menu opens on click and tap; hover may open it sooner with a mouse.
- **44 px target under `(any-pointer: coarse)`,** which also catches touchscreen laptops (how to grow the target: `states-and-keyboard.md`).
- **Fields with text of at least 16 px on touch** (`font-size: max(16px, 1em)` under `(pointer: coarse)`), or iOS zooms the page on focus. Never solve this by blocking zoom: `maximum-scale=1` and `user-scalable=no` are forbidden.

## No fixed widths

- A layout block uses `inline-size: min(100% - 2rem, 75rem)` or `max-inline-size`, never `width: 1200px`; a `min-width` above 320 px on a block scrolls sideways on a phone.
- A flex or grid child that holds text takes `min-width: 0` (and `minmax(0, 1fr)` tracks), or one long word widens everything. Media takes `max-inline-size: 100%; block-size: auto`, with `width` and `height` on the element and `sizes` consistent with the layout. User data without spaces (URL, hash, email) takes `overflow-wrap: anywhere`.
- Everything reflows at 320 CSS px (or 1280 px at 400% zoom) without horizontal scrolling (WCAG 1.4.10). Only maps and code blocks scroll inside their own frame; a table does not scroll sideways: it turns into cards (`pickers-and-tables.md`).

## Verification

- **Widths:** 1440, 1024, 768, 390 and 320 px. Drag the window slowly from 1920 to 320 px and note the first break of each component; at every width, `document.documentElement.scrollWidth` does not exceed `innerWidth`.
- **Input device:** in DevTools touch mode, tap a button and confirm that no hover gets stuck, that every hover-revealed action is visible and that targets are 44 px. With browser zoom at 200%, nothing overlaps or disappears.
- **Height and keyboard:** on a real phone (or say that it was not possible), open the message field and check that the action bar is above the keyboard and the bottom button is clear of the browser bar.
- **Reduced motion and light and dark themes** at the widths above, watching the shape change.
- **Review:** horizontal scrolling at 320 px, a hover-only action and a viewport that blocks zoom are **must-fix**; `100vh` without `dvh` on a screen with a bottom bar, a `px` query inside a component that should ask its container, a fixed width on a layout block and fluid type without `rem` are **should-fix**.
