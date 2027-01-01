# Column board (Kanban)

Read this when you create, redesign or review any board: tasks by status, funnel, roadmap, queue by stage. Drag physics (following the pointer, dropping, keyboard) is in `drag-and-select.md`; the stage's icon and color, in `statuses-and-queues.md`.

## What the board has to say on its own

Someone who has never seen a board understands three things in a few seconds, without reading help: each column is a stage, work moves from left to right, and a card can be picked up and carried. If any of them can only be discovered by accident, the board is wrong, however clean it looks.

## The column is a place

- **It has a body of its own:** a surface with background, corner radius and a discreet border, distinct from the page, from the first to the last row of the area. A title and cards loose on the page background do not form a column: the eye cannot see where one ends or where to drop.
- **Three planes, always in this order:** page, column, card. The card is the lightest in the light theme and the most elevated in the dark one; the difference between neighboring planes is visible without searching, in both themes.
- **Equal height for all,** to the end of the area, including an empty one: the drop target is the whole column, header included, never just the space between cards.
- **Fixed header** with the stage marker, name and count, in the same position in all of them; the count also exists when it is zero. The stage color shows in the marker and, at most, in one detail of the header: a fully painted column competes with the cards.
- **Constant gap** between columns, never smaller than their inner padding: each column reads as one piece and the set as a row. Width between 17 and 20 rem.
- **There is more to the side:** the next column shows cut off at the edge, with a shadow or fade that disappears at the end of the scroll. A board that ends exactly at the window edge hides the rest.
- **An empty column is not a hole:** it shows a discreet dashed drop spot, with a line that says what goes there and what to do. The text belongs to the stage, not a generic one repeated in all of them.
- **A long column scrolls inside,** with the header still and a fade on the edge where there is more.

## The card asks to be picked up

- **It looks like an object:** border and short shadow at rest; with the pointer over it, it lifts a little and shows the `grab` cursor and a dotted handle. On press, `grabbing`. The cursor only appears where the drag actually starts.
- **Title first,** up to three lines, and then only what helps choose the next one: who, when, a blocker or delay signal. The description stays out. Missing information leaves no reserved space.
- **Click opens, drag moves:** a few pixels of slack separate the two, and releasing a drag never opens the card.
- **Moving without dragging:** every card has an actions button, visible on focus, on pointer and always on touch, with the list of stages and the current one marked. It is the path for phones, for the keyboard and for those who have not discovered dragging; it does exactly the same as dropping, including the notice with undo.

## During the drag

- **The whole board responds to the lift:** the columns that accept the card get a light outline at the same time; the one under the hand truly lights up (background and outline), and only that one. That is what teaches where to take it.
- **The origin spot stays marked** with the dimmed card or a dashed gap; the board does not close up behind the hand.
- **The destination is shown:** a dashed gap the height of the card, between its neighbors, or a 2 px line, one of the two across the whole app. A column sorted by a rule (votes, deadline) does not fake a position: it lights up whole and says that the card enters according to its order.
- **What is in the hand is the card itself,** with a larger shadow and at most 2 degrees of tilt, up to about 280 px wide. No button or open menu on it.
- **The board scrolls on its own** near the edges, sideways and inside the column, with speed growing with proximity.
- **Dropping confirms:** the card settles into place, the receiving column flashes once lightly (up to 700 ms), both counts change immediately, and the notice says from where to where, with undo. Refused: it goes back to its place with the reason. Dropped outside any column: it goes back, changing nothing.

## Teach once

- The first time a person sees a board with a card they can move, a short hint next to the board shows the gesture with a small demonstration (a card going from one column to another), without covering the work or locking the screen. It disappears when they move their first card or close it, and does not come back: the record belongs to the account, not the browser.
- A read-only user sees no handle, grab cursor, move button or hint; the screen says the board is view-only when someone tries.

## Phone

- One column at a time almost full width, with a piece of the next one in view, snap per column and a stage selector at the top, with name and count, that takes you to it.
- Touch and hold lifts the card (about 350 ms, with visible feedback); before that, the finger scrolls. Once lifted, snapping turns off and the edges pull the board.
- The move button is visible on each card, with a 44 px target.

## Live

- A card moved by someone else travels to the new place with a brief mark of who moved it; it does not steal focus, scroll the board or touch what is in the hand, which waits for the drop.
- Count, order and the empty column keep up without reloading. A filter that empties all columns keeps the columns and says so once, on top.

## Verification

- Screenshot in light and dark, with 0, 1 and 40 cards in the column, a huge title, 3 and 8 columns, and 1440, 1024 and 390 px. Squinting, the columns are still distinct from the page.
- Measured: all columns start and end on the same line; dropping anywhere in the column works, including on the header, on an empty one and below the last card.
- Watched frame by frame: lift, cross three columns, drop in the middle, at the end and outside, and cancel with Escape.
- The keyboard and the move button reach the same result, with the screen reader saying the card, the previous stage and the new one.
- Someone who does not know the app says, looking at the still screen, what the columns are and how to move a card to another stage.
