# Render stability: nothing blinks

An interface that blinks, "flickers", or loses hover when something updates in the background looks broken, even when the visuals are right. The cause is almost always the same: the block is **recreated** on every state update, and the new element restarts its animation and loses hover, focus, and scroll. These rules apply to any interface (web, Electron, graphical terminal).

## Rules

1. **Never recreate what is already on screen because of a state update.** Rebuilding the whole list (`replaceChildren`, `innerHTML`, swapping the parent node) to reflect a small change is forbidden. Reconcile by stable key: reuse the existing element and update only the text, attributes, and classes that changed; create only what is new and remove only what left. The key is the record's id: never the index (the reused node only swaps its text), never a new value on each render, and never `id-index`; and the list element carries no sort or filter key, or it is replaced entirely. Selection and interaction state are stored by key, never on the node.
2. **Run an entrance animation only when the item truly arrives.** The animation belongs to the "appeared" event, never to the render. Record what has already been shown (key, class, or flag) and do not animate again when the same item is redrawn. Animating on every render is the most common cause of blinking.
3. **Whatever is revealed on hover or focus appears without an entrance transition** (already at final opacity) and only leaves with a short transition. Never depend on the browser recalculating `:hover` after a rebuild.
4. **A computed label never falls back to "default" because data is momentarily missing.** If the information has not arrived yet or arrived partial, keep the last known value (or the value saved in the session) until a new, valid value arrives. A chip that alternates between the right value and a default value is a bug, even if it lasts one frame.
5. **Live clocks and counters use a single timer per screen** that changes only the text of the affected nodes; they never re-render the parent block.
6. **Coalesce and compare frequent updates (stream, tick, an event every few hundredths of a second):** batch them into the next frame (`requestAnimationFrame`) and compare a signature of what will be displayed with the previous one; if they match, do not touch the DOM.
7. **Preserve interaction state on every update:** focus, scroll position, text selection, open popover or menu, dragged item, typed value. What arrives above what the person is reading does not push their line: correct the scroll or show the count of new items (`motion-and-transitions.md`). A control the user just changed shows the new value **immediately** (optimistic update) and reverts only if saving fails; never redraw it with the old value while waiting for confirmation.
8. **Loading and error states do not change the content's layout** (reserve the space; short opacity transition, no jump).
9. **Server data goes through a query cache (TanStack Query).** Keep the key stable per resource, change only the data that changed (structural sharing), and use the last known value as `placeholder` during revalidation, so the screen does not go back to "loading" when it updates. A real-time event invalidates or updates the affected key; it never rebuilds the whole list.

## How to prove it before delivering

- Measure: with a mutation observer (MutationObserver) on the changed area, both idle and with a simulated frequent update (e.g., every 500 ms), the number of elements **replaced** per second must be zero for everything that did not change.
- With the mouse resting on a hover control and then moving off it, capture frames (or measure opacity/position) and confirm that no frame is darkened or displaced.
- Close and reopen the open item (popover, menu) during updates: it must not close or lose focus.
- Measure layout shift with a `layout-shift` `PerformanceObserver` during updates: the sum is zero.
- Repeat in light and dark themes and with reduced motion.

## For whoever briefs (designer, executor, subagent)

The briefing for any task that writes or changes UI repeats these rules and requires the measurement above in the summary. A new component that updates frequently is built with key-based reconciliation from the start, not as a later fix.
