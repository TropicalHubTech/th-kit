## Smooth transitions everywhere

It gives a sense of finish: nothing on screen changes state abruptly. This applies to every project with a screen, **including landing pages and institutional sites** (not only apps), and the designer gets this section in the briefing.

- **`transition` in SCSS whenever possible.** Every element that changes state (`:hover`, `:focus-visible`, `:active`, `[data-*]`, open/closed, selected, active) has a `transition` declared in the component's module: button, link, card, tag, menu item, icon, field, list row, accordion, tab. Prefer pure CSS; use JS only when CSS cannot do it (e.g., reveal on scroll).
- **Tokens, not loose numbers:** `--duration-fast` (~150 ms), `--duration-base` (~200 ms), `--duration-slow` (~350 to 500 ms, only for section entrances and artwork), and the curves `--ease-out` (default) and `--ease-in-out` (long movement). Never a loose `0.3s ease` in each component.
- **Never `transition: all`.** List the properties (`color, background-color, border-color, box-shadow, opacity, transform`). Animate only what is cheap: `opacity` and `transform` first; avoid animating `width`, `height`, `top`, `left`, and `margin` (use `transform`, or `grid-template-rows` for open/close).
- **Interaction feedback:** hover with a subtle change (color, 1 to 2 px lift, sliding underline), `:active` with a slight press (`scale(.98)`), focus with a ring that appears smoothly. Hover always inside `@media (hover: hover)`.
- **Entrance:** content that appears (sections on scroll, result, modal, toast, field error) enters with a fade plus a short offset (8 to 16 px), in a short cascade (40 to 80 ms delay between siblings, at most about 6). Reveal on scroll uses `IntersectionObserver` (only once, no library) and **starts visible if JS fails** (the hidden state applies only with the JS-active class, so content is not hidden without scripts).
- **No layout shift:** the animation must not push or resize the rest of the page; reserve the space.
- **`prefers-reduced-motion: reduce`:** transitions drop to ~0 and offsets disappear (only the fade remains, or nothing); animated artwork stops. A single block in the global CSS covers this, and components do not need to repeat it.
- **Right measure:** 150 to 250 ms for micro-interactions. No decorative animation that lasts more than ~600 ms or loops endlessly over text; background art may be continuous and slow, but only at the edges and with reduced motion respected.
- **Review (PR, designer):** an interactive element without `transition`, `transition: all`, and a loose duration without a token are **should-fix**; animation without `prefers-reduced-motion` is **must-fix**. Verify with state captures (before/after hover) and a short video or GIF when the motion is the point.

## Motion that convinces: duration, easing, weight, and interruption

Abrupt or slow animation reads as a defect. The numbers below apply to app screens and sites.

- **Duration by the size and distance of the movement:**
  - tap, switch, and checkbox: 100 to 150 ms;
  - tooltip, menu, and dropdown list: 150 to 250 ms;
  - dialog and panel: 200 to 350 ms;
  - large piece or long movement: 400 to 500 ms.
  
  Above 500 ms it becomes waiting. A gesture the person repeats often stays below 200 to 300 ms. A unique piece seen once (welcome, completion of something big) may approach 1 s, and only that one. Choose the shortest time that does not feel abrupt.
- **Exit is shorter than entrance,** somewhere between 65 and 85% of the entrance.
- **Easing by intent, always through a token:**
  - what enters decelerates (`cubic-bezier(0, 0, 0.2, 1)`, or `(0.05, 0.7, 0.1, 1)` for a striking entrance);
  - what leaves the screen accelerates (`cubic-bezier(0.4, 0, 1, 1)`);
  - what moves within the screen uses `cubic-bezier(0.2, 0, 0, 1)`;
  - a sliding panel may use `cubic-bezier(0.32, 0.72, 0, 1)`.
  
  `linear` only for what follows the clock (progress, countdown).
- **Abrupt and slow, verifiable.**
  - Abrupt: a large travel in under 200 ms, or an ending that cuts off while the piece is still at speed.
  - Slow: the person waits for the movement in order to continue, or a frequent gesture exceeds 300 ms.
  - The first sign of movement appears within 100 ms of the click.
- **Scale never starts from zero.** The piece enters from 0.9 to 0.97 with opacity, and a pressed button goes to 0.97. What is born from a trigger grows from it (`transform-origin` on the trigger), not from the center.
- **Stage one thing only:** the main element moves and the secondary ones follow with a small delay. If everything moves together, nothing stands out.
- **Stagger of 30 to 80 ms per piece, with the total under 500 to 700 ms.** In a long list, only the first pieces enter in cascade, and interaction is never blocked during it.
- **A physical object** (door, drawer, sheet, card that flips) moves like the real object:
  - it rotates on its axis (hinge, edge) and always stays inside the frame: in no frame does it pass over the jamb or leave the outline;
  - it may have a small anticipation before starting;
  - it settles at the end instead of stopping dead, and overshoots in proportion to its weight (heavy door, at most 5 to 10% of the travel);
  - whatever depends on it waits or enters staggered, never on top of it.
- **Perspective does not work on SVG children** in Chromium or WebKit: `rotateY` there only becomes a flattening. Do 3D rotation with the piece in HTML (a container with `perspective` and `transform-origin` on the axis, with no `opacity`, `filter`, or `overflow` along the way that would flatten the 3D) or, inside SVG, with `scaleX` and `skew` over `transform-box: fill-box`, clipped by `clipPath`. What rotates away from the viewer shrinks and stays behind the frame; what rotates toward the viewer grows and covers it.
- **A drawing that traces itself** (SVG): `pathLength="1"` and `stroke-dashoffset` from 1 to 0. The structure comes first and the detail after, the duration follows the stroke length (similar speed across strokes), and the colored piece enters last.
- **Interruptible:** clicking again, going back, or closing midway continues or reverses from where the piece is, never restarts or jumps. In CSS, `transition` (which redirects) instead of `@keyframes`. In WAAPI, `reverse()` and `updatePlaybackRate()`. To keep the final state, `commitStyles()` and then `cancel()` (or the final state in CSS), never a stuck `fill: forwards`.
- **Do not animate:** actions triggered by keyboard, very high-frequency gestures (command menu, context menu), and theme switching.
- **Performance:** only `transform` and `opacity` (replace layout offsets with `translate`, or use FLIP). `will-change` only on the piece that will animate, turned on shortly before and removed after. Continuous off-screen animation stays paused.
- **Reduced motion in JS too:** the global CSS rule does not reach WAAPI or script animation. Read `matchMedia('(prefers-reduced-motion: reduce)')`, listen for changes, and swap rotation, offset, and scale for a 150 to 200 ms fade or for the final state. What the animation would do (navigate, reveal) still happens.

## Surfaces that open from their trigger

- **Origin:** menu, popover, tooltip, picker, and dialog are born from the trigger and return to it, moving only `transform`, `opacity`, and `clip-path`. `transform-origin` is the center of the trigger clamped to the surface's box, measured after positioning (if it opened upward, the origin flips); with no trigger, the center; a sheet enters from the edge it is attached to.
- **Timing:** menu, popover, and picker, 200 ms from .96 to 1 and exit in 140 ms; tooltip from .98, 140 and 100 ms. A card or image that opens into a detail view: `clamp(240, 160 + 7·√d, 520)` ms, with `d` the center displacement plus half the change in width and height (px); closing takes 70%.
- **Opacity leads:** a menu is opaque at 60% of the movement, a dialog at 25%; the backdrop only fades; blur only 4 px, on the crossfade of the card that leaves.
- **Text never stretches:** uniform scale plus `clip-path: inset()`; non-uniform `scale(x, y)` on a container with text is a defect. The clip eats the outer shadow (border through `box-shadow: inset`), and `overflow: hidden` on the parent cuts the piece: use the top layer (`dialog`, `[popover]`) or a portal.
- **Closing measures the trigger again** (gone or off screen: shrink to .96 and disappear in place). Opening and closing midway start from where the piece is, and the return lasts in proportion to how far it traveled (minimum 20%). One at a time: Escape and clicking outside close only the top one.
- **Focus** moves in at the start of the entrance (`preventScroll`) and returns to the trigger on close (store the element: in Safari a clicked button does not receive focus). A modal is a `dialog` with `showModal()`; closed is `hidden` or `inert`; never mount with `&&`, which cuts the exit.

## No hard cuts: natural transitions between blocks and artwork

Artwork that ends in a straight line makes the next section "start out of nowhere". No artwork, image, gradient, texture, or background may end in a hard edge within the page.
- **An artwork edge left loose on the background** (hero, bands, illustration, grain, shadow) disappears with a **fade**: `mask-image` with `linear-gradient` (or `radial-gradient`) to transparent on every side that does not touch the screen edge, with the transition taking 15 to 30% of the height/width. This applies on desktop and on phones, where the cut usually shows because the art is cropped to fit.
- **A section change to a different color** (light to dark and vice versa): never with a two-tone linear gradient (it becomes a "murky gray band" with a visible start and end). Prefer, in this order: (1) **overlap with an organic edge**: the dark section rises over the light one with a curved or wavy top (large radius, or `clip-path`/SVG with a smooth curve), with the art or grain crossing the seam; (2) a **smoothed gradient** with several stops (ease/smoothstep curve, 6+ stops, no dirty mid gray, passing through an intermediate tone from the palette itself) and long (160 to 280 px), so that neither edge of the gradient is perceptible; (3) a connecting element (shape, line, artwork that crosses both). A straight cut only as an explicit design choice (contrast band), and never in artwork, gradient, or texture. Check on a zoomed capture: if the eye can see where the gradient starts or ends, redo it.
- **Nothing clipped by its own container:** `overflow: hidden` must not chop artwork in the middle of a shape (circle, wave, text); the shape either leaves entirely past the screen edge or fades out before it.
- **Check:** open the capture at each width (1440, 375, 320) looking only at the bottom and side limits of every artwork; any hard edge where there is no screen edge is a defect (should-fix; must-fix if it appears in the first viewport).

## Fields or blocks that appear and disappear: the layout adjusts itself, with smooth animation

Any field, block, notice, list row, or action that appears or disappears conditionally (optional, depends on another answer, only for one profile, add or remove item) follows this:

- **It never appears or disappears abruptly and never leaves a gap.** The space it occupies opens and closes with animation (height, and width when it sits in a grid row with neighbors), together with a fade and a short offset (4 to 8 px). Neighbors slide to the new position instead of jumping. No hole in the middle, not even after the animation.
- **A single primitive for this** (e.g., `Reveal`/`Collapse` in `components/ui`), reused across the whole project: it receives `isOpen` and animates with `grid-template-rows: 0fr` to `1fr` (height) and, in a grid row, the column or `flex-basis` when needed, plus `opacity`, `transform`, duration tokens (`--duration-base` to `--duration-slow`), and `--ease-out`. No `display: none` or direct `return null` to hide a conditional field.
- **Accessible:** when closed, the content leaves the tab order and the reading order (`inert`, or `aria-hidden` plus `visibility: hidden` after the transition); focus never stays trapped in a field that closed (if focus was in it, it returns to the field that caused the change). The closed field's value and error stop counting in validation, as before. Announce what changed only when it helps (e.g., polite `aria-live` for a notice that appears).
- **`prefers-reduced-motion`:** the change becomes instantaneous, but the layout still has no gap.
- **Check:** toggle the condition several times (fast too) at widths 1440, 375, and 320, in light and dark themes, with a capture or short video from the middle of the transition; no jump, no overlap, no gap, no jumping scroll. A conditional field without this treatment is **should-fix**; a jump that displaces what the user is reading or typing is **must-fix**. The briefing to the `designer` repeats this rule.

## Lists that change: enter, leave, and reorder without jumping

- **Identity:** the key is the record's id, never the index (the reused node swaps its text instead of moving), a new value per render, or `id-index`; the list element carries no sort or filter key.
- **FLIP:** measure, change, invert with `translate`, play. Rows move only through `transform`; the list animates its own height once; never `height`, `top`, or `margin` per row, nor a transition to `height: auto` (use `Reveal`).
- **Order:** what leaves fades out (150 to 180 ms, scale .98), and at 2/3 of that the rows below close the gap; what enters waits for the gap to open halfway (200 to 250 ms, 8 px). Sorting, filtering, and reordering move all rows together, 250 to 350 ms, with no cascade or bounce; cascade only on entering rows (30 to 80 ms, up to 240 ms total).
- **Interruptible:** a change midway starts from where the row is on screen, with no queue. The row that travels farthest moves up a layer and has an opaque background; a row off screen before and after just lands; in a `<tr>`, the leaving copy loses its column widths: fade the row itself and then remove it.
- **The user's row does not move on its own:** someone else's change does not move the row that has focus, is under the cursor, or is being edited. A new item at the top of a feed enters animated if the person is at the top; further down, the position does not change (correct `scrollTop` by hand) and a button with the count takes them to the top. Chat: an older message loaded above preserves the position; a new one sticks to the bottom only if the person is already there.
- **Reading and keyboard:** one `role="status"` region per page states the result once (never one announcement per row, nor `assertive`); the leaving copy is `aria-hidden` and `inert`; when removing the focused row, first move focus to the next one, the previous one, or the list title, never to `<body>`. Reduced motion: a single frame, and what enters fades in over 150 ms.

## Page transitions: never all at once

Changing links with no movement at all looks like a failure. Every internal navigation has a short transition, built only once, in the app shell, for all pages.

- **Only the content area moves;** the menu, top bar, and whatever both pages share stay still, each shell piece with its own `view-transition-name` and no animation (the live element shows, not a snapshot), and the page area is clipped to its own box. The menu item changes its highlight on click, before the page arrives.
- **Fade with a 4 to 8 px offset, 150 to 220 ms,** through `@view-transition`, React's `ViewTransition`, or an entrance animation in the shell. The animation never delays navigation or the first click on the new page.
- **A slow page** shows its skeleton with the same transition; the content replaces the skeleton without blinking or repeating the entrance.
- **It does not fire** on filter, search, tab, chosen day, panel opened on top, real-time event, or an update of the same URL: only when the page changes.
- **100 ms budget:** the transition runs only if what it needs has already arrived; past that, there is no offset and whatever arrives (skeleton or page) only fades in over 160 ms, with the old page alive until then. Never `await` the network inside the transition callback (the browser stops painting and gives up after 4 s); navigating again skips the running one.
- **A transition name is unique on the page:** a fixed name in a `.map()` repeats, the browser throws `InvalidStateError`, and nothing animates. For the opened item to travel (avatar, title, cover; up to three), name only its pieces before the snapshot and clear them at the end.
- **Scroll and focus:** restore scroll inside the callback, before the new snapshot (Back restores, everything else goes to the top; never afterwards or smooth); focus goes to the `h1` (`tabindex="-1"`, `preventScroll`) and, on return, to the opened item.
- **Edge cases:** the iOS back gesture already animates (`hasUAVisualTransition`): no transition of ours. Without `startViewTransition`, the page fades in on its own. Multi-page site without a router: `@view-transition { navigation: auto; }` only under `prefers-reduced-motion: no-preference`.
- Back and forward use the same transition and restore the scroll position. With `prefers-reduced-motion`, the change is immediate.

## Tabs: the indicator travels to the clicked tab

- **One indicator per group,** which slides and changes width from the current tab to the chosen one, passing through those in between, in 200 to 300 ms. It never disappears from one and reappears on another. Quick clicks continue from where the indicator is. This applies to tabs, segmented controls, and section navigation, including when each tab is a link.
- **The chosen tab lives in the URL,** like filter, sort, and page: reloading, going back, and sharing the link open the same view.
- **The initial position is right from the start,** with no animation on page load, and it follows changes in width, font, and count.
- **Content swaps with a short fade,** in the direction of the movement when that helps, with no height jump.
- **An icon when it helps recognize the tab.** If one goes in, all tabs in the group get one, to the left of the text and with its own meaning. If the names are enough, leave them without. Record the choice in the summary.
- A tab that does not fit: the strip slides and brings the chosen tab into view.
- **Review:** a link or tab that switches without a transition is **should-fix**; a transition that blinks, repeats, or delays is **must-fix**.

## Text and numbers that change

- **A number that updates uses `tabular-nums`** in a font with `tnum` (measure "1" and "8"; proof: 1111, 8888, 4040, and 7171 without animation have equal widths). Align by decimal place, with sign, currency, and suffix in their own slots, and fix the decimal places (`Intl.NumberFormat`).
- **Only what changed moves:** a counter rolls only the changed digits, from the old value to the new one, once (400 to 500 ms, `--ease-in-out`, 30 ms per digit from right to left), and the first render does not animate. Never count up from 0 through every value: numbers nobody reads, trembling width, a flooded live region.
- **Width changes only if the content changed;** a two-state label (save, saving) stacks both in the same grid cell and the wider one sets the size. Direction (up, down) never by color alone: sign, arrow in a reserved slot, or accessible text.
- **Many updates per second:** a live table does not roll, only `tabular-nums` and a background on the changed value for 1 s; a stopwatch rolls seconds and minutes, shows hundredths as plain text, and computes from `Date.now()`, not from ticks.
- **Streaming text (assistant reply):** one whole word at a time, appended without re-rendering what is already there, markdown by finished block, left-aligned and without `text-wrap: balance` until the end; follow-scroll releases when the person scrolls up more than 24 px.
- **Screen reader:** a hidden copy with only the final value and the visual one `aria-hidden`; `aria-live="polite"` only on what the person is waiting for (total after editing, count after filtering); a clock, stopwatch, and progress percentage are not live regions (`role="timer"` or `aria-hidden`, only milestones announced); a stream uses `aria-busy` and announces sentences, not fragments. Reduced motion: change in place.

## Toasts: stack, timing, and announcement

What a toast is and when to use one is in `visual-finish.md`; here, how it moves, how long it lasts, and how it is read.

- **Still page:** a `position: fixed` stack, out of flow (the measured `layout-shift` sums to zero). It enters from the corner in 250 to 350 ms and leaves in 200 ms. Up to three visible: the front one whole, the ones behind set back 12 to 14 px at .95 and .90, without text; the fourth waits, `inert`. Hover or focus opens the stack as a list (10 px between them, inside the touch area).
- **Duration:** 1.8 s plus 55 ms per character, from 4 to 10 s; errors and warnings ×1.5 (up to 15 s); with an action, at least 6 s, and an error with an action stays until someone resolves it; loading stays until it resolves, and a result under 600 ms waits, so the loading state does not blink. The clock runs only on the front one, pauses on hover, focus on the stack, touch, and a hidden tab, and after a pause at least 1 s remains.
- **Changes in place:** a promise is a single toast (the old content leaves in 140 ms and only then does the new one enter); a repeated message is the same toast with a counter and a restarted clock; a recurring event carries an `id`; a loop counts and notifies once.
- **Undo instead of asking:** a reversible action happens immediately, with a toast and `Desfazer` (Undo) (6 s or more, with a ring that empties). The server receives it immediately, so others see it live, and `Desfazer` is the inverse action; confirm only what is permanent. A decision is a dialog; a blocking error appears next to its cause.
- **Body:** short title, at most one line of description, and one action with a verb; severity with color and glyph. The stack rises above the bottom bar and any fixed button; on phones, 16 px of margin and the safe area. Swiping toward the edge dismisses (`drag-and-select.md`).
- **Reading:** two live regions created at startup, `role="status"` (success, information, loading) and `role="alert"` (error, warning), with the text written about 120 ms later. Focus never goes to the toast; a shortcut (F8) goes to the stack and Escape returns; when the focused one closes, focus goes to the next, never to `<body>`. A modal dialog leaves the stack `inert`: its notices go in a stack inside it. Reduced motion: 150 ms fade; rings and spinners keep turning.

## Hover with intent: menu, submenu, tooltip, and card

These rules live in the `Menu`, `Tooltip`, and `Popover` primitives, not in each screen.

- **A submenu opens by intent, not by delay:** pointer below 0.1 px/ms over the last 100 ms (about 100 ms after stopping); passing over does not open it; click, tap, Enter, Space, and right arrow open it immediately.
- **Safe triangle:** from the pointer's last point on the open item to the nearest edge of the panel, with 8 px of slack at the ends. Inside it and heading toward the panel (≥ 0.5 px over the last 40 ms), the panel and highlight hold, and each movement renews 300 ms; leaving, turning back, or stopping for 300 ms hands over to the item under the pointer.
- **Highlight through `data-active`, not `:hover`** (which would follow the pointer across the items the triangle ignores). Grace period on leaving: 300 ms for menu and card, 100 ms for tooltip; a 4 to 8 px gap to the panel is covered with a transparent `::before`. Clicking the trigger does not close what hover opened.
- **Tooltip:** the first opens after 500 ms at rest (fade and scale .98 in 140 ms, leaves in 100); with one open, or up to 300 ms after it closes, the next opens immediately and the tooltip slides (200 ms) with the label crossfading. Escape, scrolling, and pressing the trigger hide it until the pointer leaves. **Card:** about 500 ms after stopping, and it stays while the pointer is on the trigger, on the card, or between the two.
- **A tooltip is never essential:** name and shortcut on one line; an icon button carries the text in `aria-label`, never `title`; truncated text gets a tooltip only when it is cut off (`scrollWidth > clientWidth`).
- **Touch:** in JS ignore `pointerType === "touch"`, decided on each event (a touch laptop has both). A tap never opens a tooltip or card; a menu opens on tap and closes on the second. The rest of the hover rule is in `states-and-keyboard.md`.
- **What hover opens, the keyboard opens:** arrows, Enter, and Space for a submenu, left arrow or Escape returns to the parent item; tooltip on `:focus-visible`; card after 500 ms of focus; a revealed action also on `:focus-within`. Reduced motion keeps the timings and removes only scale and slide.
