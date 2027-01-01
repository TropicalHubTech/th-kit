# Collapsing to a rail and the phone drawer

**Only the width changes.** On collapse, no icon leaves the axis and no row moves up or down.

## Collapsed geometry

- Final width `--sb-rail` (`row + 2 * pad`): 44, 48, or 56px for rows of 28, 32, and 40px.
- The row has `width: 100%` and shrinks along: it ends up as a square with side `--sb-row`, with the icon in the center. Never give the row a fixed width.
- The axis is the same open and collapsed, because it depends only on `pad` and `row`.
- The collapse button is pinned to the right edge of the header and travels with the width until it stops on the axis. With `margin-left: auto` or recentering through flex, it stops off the axis or jumps at the end.

```scss
.sidebar {
  width: var(--sb-width);
  transition: width var(--duration-base) var(--ease-out);

  &[data-collapsed] { width: var(--sb-rail); }
}

.header { position: relative; height: var(--sb-band); }

.toggle {
  position: absolute;
  top: var(--sb-pad);
  left: calc(100% - var(--sb-pad) - var(--sb-row));
  width: var(--sb-row);
  height: var(--sb-row);
}

.row { width: 100%; overflow: hidden; white-space: nowrap; }

.label {
  opacity: 1;
  visibility: visible;
  transition:
    opacity var(--duration-fast) var(--ease-out),
    visibility var(--duration-fast);
}

.sidebar[data-collapsed] .label { opacity: 0; visibility: hidden; }

// Until the first paint and when crossing the phone breakpoint
.sidebar[data-static],
.sidebar[data-static] * { transition: none; }
```

`visibility` waits for the opacity to finish, removes the label from the keyboard and the screen reader, and does not animate when the page loads. Both have the same duration, otherwise the effect is cut off.

Only use `display: none` if the label has to leave the layout. Then `display` needs `allow-discrete` in the transition (without it, the label disappears on the first frame) and `@starting-style` for the way back, which also fires on page load: turn it on only after the first paint. In both cases the element stays in the DOM; do not unmount the label through the framework.

## What happens to each part

| Part | Collapsed |
|---|---|
| Label | Fades in place, cut off by the width; never wraps or slides |
| Section heading | Only the text disappears; the height stays, otherwise the rows jump up |
| Closed section | Three dots on the axis, which open a side menu with the items |
| Count that asks for action | Becomes a dot in the top right corner of the icon |
| Attention dot | Moves to the corner of the icon |
| Count that only informs, tag | Disappears |
| Tree children | Collapse along; the parent's icon opens a side menu with the children, and the parent takes over their active state and dot, in the accessible name too |
| Brand | Fades and is cut off by the width, never shrunk (`flex: none`), because the collapse button ends up where it was; leaves the keyboard order (`inert`) |
| Other header buttons | Disappear; search stays available by shortcut |
| Mode tabs | The current mode's tab becomes a square on the axis and opens a menu with the modes; the other shrinks until it disappears. Removing both would make the navigation move up |
| Primary action | Becomes a square button with only the icon |
| Status card | Becomes only the meter, on the axis, with the number in the tooltip; a bar meter disappears |
| Signal dot on the icon | Ring in the color of the row background, not the sidebar's, so it does not vanish over the active item |
| User card | The link sits on top of the whole card and outside the text that disappears, otherwise the focus ring and tooltip vanish with the sidebar collapsed. It loses the border and only the avatar remains, on the axis. It is the only piece that may move horizontally, up to 8px, along with the width |

When the height of a block has to change (tree, cards), the change happens in the footer or below the items that stay. A group with an open tree collapses the children with the same duration as the width, and it is the only situation in which rows below move.

## Motion

- Width in 200ms with a strong ease-out curve, `cubic-bezier(0.23, 1, 0.32, 1)`: on the first frame (16ms) it has already moved at least 20%. A curve that starts slowly feels like click delay.
- When closing, the label finishes disappearing in 150ms, before the width. When opening, both start together.
- During the movement, replace the ellipsis with a plain cut (`text-overflow: clip`); ellipses flicker on every frame and come back when the width settles.
- Heavy page beside it that stutters with the width change: leave the sidebar on top and animate `transform`, and adjust the page's space only once, at the end.
- `prefers-reduced-motion`: `transition: none` on the width, the label, and the sections.

## State

- Remember the choice per person and apply it before the first paint (cookie read on the server). A sidebar that is born open and closes by itself is a defect.
- Keyboard shortcut to toggle, shown in the button's tooltip, not firing while the person is typing.
- Medium screen width is born collapsed. Opened in that range, it sits over the page, which does not move, and closes with Esc, with a click outside, on page change, and when focus leaves it. This opening is not remembered.
- Below the phone breakpoint, it becomes a drawer, or the bottom bar the product already has.

## Accessibility in the rail

- The button has `aria-expanded`, `aria-controls`, and a name that changes with the state.
- A hidden label names nobody: each row gets `aria-label`.
- Own tooltip beside the icon, on hover and focus, through a portal, after a short delay. The `title` attribute alone does not show for keyboard users.
- The count dot is part of the row's accessible name, with the quantity.

## Phone drawer

- Same sidebar, same order, 44px row. Never a second component tree.
- It enters by `transform`, with a dimmed background; the page behind does not scroll.
- It is a dialog: it traps focus, closes with Esc, with a tap outside, and on navigation, and returns focus to the button that opened it. Every side menu of the rail returns focus the same way.
- It is visible in the same frame in which it opens, otherwise focus does not get into it.
- Width of up to 85% of the screen, with a piece of the page showing. It respects the device's safe areas at the top and bottom.

## Verification

- [ ] Collapsed width equals `row + 2 * pad`, and rows are square with the icon in the center.
- [ ] Sampling frame by frame, the center X of each icon varies no more than 0.5px and the top of each fixed row does not vary.
- [ ] The collapse button ends on the axis.
- [ ] On the first frame the width has moved at least 20%; the labels disappear within 150ms, without wrapping.
- [ ] A count that asks for action has become a dot; tooltip and focus ring show in full.
- [ ] Keyboard: every rail row has a name and visible focus.
- [ ] Reloading while collapsed is born collapsed, without flashing.
- [ ] Crossing the phone breakpoint does not animate the width.
- [ ] Reduced motion: it changes in a single frame.
