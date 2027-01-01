# Perceived speed: respond immediately, reserve space, never flash the loading state

Read this when creating or reviewing loading (skeleton, spinner, progress bar), optimistic updates, prefetching, images, fonts, or anything that arrives after the first paint. The button loading state is in `states-and-keyboard.md`; the stability of a screen that updates itself, in `render-stability.md`; the transition between pages, in `motion-and-transitions.md`; drafts and the submission that waits for the connection, in `drafts.md`.

Waiting feels short when the action responds immediately, what is already on screen stays until its replacement is ready, all the space for what is coming is already reserved, and no loading state appears for less time than it takes to be seen.

## How long the wait, what to show

Classify every wait in the product by its usual duration on a slow network, and show exactly this:

| Wait | What to show |
|---|---|
| Under 100 ms | The result, with no indicator at all. Every tap, key, and toggle responds within this, even when the work behind it takes longer: this is optimistic update territory. |
| 100 ms to 1 s | The current content stays. The control or region goes to `aria-busy` immediately, repeated clicks are ignored, and the layout does not change. **No region or page spinner before 300 ms.** A route change keeps the old page and only dims it after 300 ms. |
| 1 to 10 s | First load: skeleton in the final layout. Update or action: spinner in the place that is loading, after 300 ms and for at least 500 ms. Work of known size: progress line. |
| Over 10 s | Determinate progress saying what is happening and how much is left, with the screen usable, a cancel, and the work continuing if the person leaves, with a notice when it finishes. |

Measure the wait on DevTools' slow network (Slow 4G), never on the office Wi-Fi.

## Skeleton

- **It is the final layout without the data.** The best skeleton is the component itself rendered with a `loading`: same container, padding, gap, and grid, swapping only the content for `Skeleton`. A separate skeleton component only when that is impossible, and then it copies the layout classes instead of approximating them.
- **One bar per line of text, at line height:** a `1lh` box with the visible bar centered in it (~`0.6em`, fully rounded, no margin, which would collapse outside the box), so the skeleton has the text's height to the pixel. A title has a shorter bar; text clamped to two lines has two bars, the second at ~60% of the width. An avatar is a circle at final size, images and videos take up their `aspect-ratio`, an icon is square.
- **Same number of items:** the rows of a first page, or the last count seen (from cache). A single gray block in place of a list promises a jump.
- **One skeleton per area, from start to finish.** The route's, the section's, and the component's do not follow one another with different shapes. The empty screen only appears after the response arrives and says there is nothing; never while loading.
- **Variable-height content** (a comment) reserves the common case, two lines, and anything beyond grows below the fold or is truncated.
- **Only for a first load that exceeds ~300 ms.** On a revisit or update, show the old data (`placeholderData: keepPreviousData` or the cached value), with a discreet "updating" hint only when it matters. Never a skeleton over cached data. A faster load renders nothing extra.
- **Subtle shimmer or none:** at most one soft, **synchronized** sweep (the same for all bars, `background-attachment: fixed`), a band only ~30% lighter, one cycle every 1.6 s or more, or a slow opacity pulse. No bright stripe, no per-bar sparkles. Everything stops the instant the content arrives; with `prefers-reduced-motion`, it stays still.
- **The content takes the skeleton's place in the same frame** (both in the same grid cell, the skeleton leaves when the data enters). Nothing slides, scales, or enters as a new item: it is the same screen becoming complete (`render-stability.md`, rule 2).
- **The skeleton is `aria-hidden`;** the loading region carries `aria-busy="true"` until it finishes.
- **Next.js:** `loading.tsx` renders the page skeleton in the real layout, never a centered spinner or `null`; one `Suspense` per section that makes sense (not per card: ten cards appearing one by one is worse than a section appearing whole), in the order of what the person reads first; the part that usually resolves in the first flush needs no fallback. The shell (header, navigation, layout) goes out first and the slow sections enter slots that already have their size. Skeletons and reserved boxes are in the server HTML, never added after hydration.

## Reserve space: no layout shift (CLS)

Everything that arrives later gets its box before it arrives:

- **Image and video:** `width` and `height` with the real size (with `width: 100%; height: auto` in CSS to stay fluid) or `aspect-ratio` on the element or the frame. A user-uploaded image stores width and height on its record and serves them with the URL; without them, a frame with a fixed `aspect-ratio` and `object-fit: cover`. In `next/image`, `fill` requires a sized parent.
- **Embed, map, iframe, ad:** a slot with `min-height` or `aspect-ratio` from the first paint. A notice decided late overlays (fixed position or toast) instead of pushing the page.
- **Font:** `next/font` (or `font-display: swap` with `size-adjust`, `ascent-override`, and `descent-override` on the fallback font, so the swap moves no line); preload only the two used above the fold.
- **Below the fold:** `content-visibility: auto` always with `contain-intrinsic-size: auto <estimate>`.
- **Scrollbar:** `scrollbar-gutter: stable` on whatever scrolls, otherwise the content moves sideways when the page starts to scroll.
- **Height that changes in place** (field error, saved notice, counter): reserved line or overlay. A number that changes width uses `tabular-nums` and a minimum width.
- **Infinite scroll:** a sentinel with reserved height at the end; new items and their skeletons enter below the viewport, never above.
- **Loading and error states do not change the content layout** (`render-stability.md`, rule 8).

## Region and page spinner

- **Never flashes:** 300 ms delay and at least 500 ms once visible. If the work ends within the delay, nothing appeared; if it ends right after, the result waits for the spinner to complete 500 ms. Implement it with a flag derived from the loading state (`isFetching`, `isPending`) and two timers, in a single project hook.
- **In the place that is loading** (panel, row), never a layer over the page for a partial load, and never in place of the content on an update: the old content stays and the spinner goes beside it.
- **A single spinner, thin and calm,** the size of the font (`1em`) in the text color; it fades in over 150 to 200 ms. With `prefers-reduced-motion`, it stops rotating and pulses in opacity.
- **Says what is loading, once:** `role="status"` with the label of what is loading, only after it is visible. A wait under 1 s announces nothing.

## Optimistic update

It is the "whoever acts does not wait" rule applied: the change appears on the gesture, before the response, and is undone with a notice if it is rejected.

- **When:** the server almost always accepts and the change is reversible (check off, rename, reorder, toggle, change status, send message, draft). **Never** for payment, irreversible deletion (do it for real and offer undo), or for what the server computes (price, available slot, derived total): the computed value enters when the response or the event arrives, and the region stays `aria-busy` until then.
- **Apply it in the same frame as the gesture,** with no spinner and without touching anything else on screen. Where the difference matters (message sent), mark the pending state discreetly (a clock that turns into a check) and keep the item readable and usable.
- **With TanStack Query:** `onMutate` cancels the queries for the key (`cancelQueries`), stores the previous value, and writes the new one to the cache; `onError` restores the previous one; `onSettled` invalidates the key (or lets the live event settle it). For local form state, `useOptimistic`.
- **The last gesture wins.** Have one key per entity: a tap followed by another (or by an undo) where the first request fails after the second succeeded reverts nothing. Before restoring, check that the current value is still that of the failed gesture (version or request counter).
- **Reconcile silently.** When the response or the event brings the real value (the whole record, with the version), it replaces the optimistic one without animation, and the screen only adjusts if it differs. The live event of your own gesture that arrives before the response does not duplicate the item (idempotent id).
- **Failure:** restore the previous value and say once, in a polite region and in a toast, what failed and what to do (not "something went wrong"), with no shaking, no red flash, no modal, and never silently. What the person typed is not lost (`drafts.md`). Offline is not a case for optimistic updates: the submission waits and does not duplicate.

## Intent-based prefetching

- **Start fetching when the person shows intent:** hovering for ~65 ms, receiving focus, or `pointerdown` on a link. In Next, `<Link>` already prefetches the route of visible links in production; for data, call `queryClient.prefetchQuery` with the **same** `queryKey` and function as the screen, and a `staleTime` greater than zero (otherwise the prefetch is discarded and redone on open).
- **Never** during touch scrolling, with `navigator.connection.saveData`, or for anything with side effects (only GET without side effects). Prefetching obeys the same permissions as a normal fetch: what the person cannot see is not fetched.
- A static page on Chromium can use Speculation Rules: `<script type="speculationrules">{"prefetch":[{"where":{"href_matches":"/*"},"eagerness":"moderate"}]}</script>`.
- **Image:** `loading="lazy"` below the fold; the largest image above the fold (the LCP one) is never lazy and gets `fetchpriority="high"`; `decoding="async"` on all of them. A blurred placeholder (`placeholder="blur"` in `next/image`) is fine, with no "coming into focus" effect.
- Fast back navigation: no `unload` handler on the page, so it can enter the back/forward cache.

## Progress for long actions

- **It never goes backward and never moves in steps.** The real value only goes up; a value lower than the one displayed is ignored. With no news for ~0.8 s, the bar may creep up to at most 90% and stop there (or become indeterminate), never reaching 100% or declaring completion before the end. Percentage text only when the number is real; nothing stuck at 99%.
- **One line for the whole job,** with fixed ranges per phase (upload 0 to 70%, processing 70 to 95%, finalization 95 to 100%), without resetting at each phase. Upload is measured with `XMLHttpRequest.upload.onprogress` or with a stream (plain `fetch` gives no upload progress).
- **It finishes in view:** it goes to 100%, holds ~200 ms, and disappears without leaving a hole or pulling up what is below (the space stays reserved). A bar that disappears at 80% looks like a failure.
- **Long server work reports by live event,** never by a refresh button or by polling the person can see; when the connection returns, the screen fixes itself.
- **Route bar** (thin line at the top of the page) only after 300 ms.
- **Accessibility:** `role="progressbar"` with a name and `aria-valuemin`, `aria-valuemax`, and `aria-valuenow` kept up to date; milestones ("done") in a polite region, never each percentage; `aria-busy` on the region.

## Changing routes

Navigation is a transition, not a demolition: the old page stays until the new one is ready. The App Router already does this; the job is not to undo it. No lonely spinner in `loading.tsx` and no `fallback={null}` around the page. The pending state (`useLinkStatus`, `isPending` from `useTransition`) goes through the same 300 ms delay: after it, dim the old page to ~60% opacity, set `aria-busy`, and light up the route bar. A route that fails keeps the old page and shows the error on it, not on a blank screen. Focus and scroll on arrival: `states-and-keyboard.md` and `motion-and-transitions.md`.

## What to measure

Measurement is done in the app, during the work; it does not become an automated test (latency and timing are not business rules).

- **Targets:** CLS up to 0.1 (aim for 0 on our screens), LCP up to 2.5 s, and INP up to 200 ms, on mobile with Slow 4G and 4× CPU slowdown (DevTools, Performance, or Lighthouse in mobile mode). Every element that moved is fixed or explained.
- **CLS from the console:**

```js
let total = 0;
new PerformanceObserver((list) => {
  for (const entry of list.getEntries()) if (!entry.hadRecentInput) total += entry.value;
  console.log("CLS", total.toFixed(3), list.getEntries().flatMap((e) => e.sources.map((s) => s.node)));
}).observe({ type: "layout-shift", buffered: true });
```

- **CLS only counts movement inside the viewport:** a skeleton with the wrong height below the fold scores 0 and jumps on scroll. Compare `getBoundingClientRect().height` of the skeleton and the loaded content at desktop and mobile widths: they must be equal. Or capture loading and loaded at the same scroll position and overlay them (difference blend): bars over the lines, circles over avatars, boxes over images, and nothing below the component moves.
- **Simulate latency:** 50 ms (no spinner, skeleton, or dimming appears), 400 ms (the spinner stays visible for at least 500 ms and nothing flashes), 3 s (the skeleton resolves without a pixel of movement). In DevTools or with a delay in the data layer.
- **Fail on purpose:** the endpoint returns 500. The value goes back to the previous one, the notice appears once, and a quick second gesture is not undone by the first one's failure.
- **Elements replaced per second equal to zero** in what did not change during updates (`render-stability.md`).
- Emulate `prefers-reduced-motion`: the timings (delay, minimum, "ready before swapping") remain and only the motion goes away. State what was not verified (real phone, Safari, screen reader).
- **Review:** an image or embed without a reserved box, a spinner that appears the instant the request is made, a blank screen or full-page spinner on a load, a skeleton shaped differently from the content, and an optimistic update without undo are **should-fix**; layout shift visible on first use and silent failure of an optimistic gesture are **must-fix**.
