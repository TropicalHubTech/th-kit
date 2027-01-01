# Breadcrumbs: where am I and how do I go up

The sidebar (or top menu) shows the areas; the breadcrumb shows the path within the area. Every app or site with pages inside pages has breadcrumbs from the first version, with or without a sidebar: without them, someone who opened a record through a link, search or notification does not know where they landed or how to go up a level. Without a sidebar they matter even more, because they are the only map of the path.

## When they appear

- **From the second level on:** a record opened on its own page, a record's subpage, a report inside an area. Always in the same place, on the line above the title, aligned to the content margin.
- **A first-level page has none:** it would repeat the title and the item marked in the sidebar. The title sits at the same height with and without a breadcrumb, or the difference is deliberate and the same on every screen.
- **An area of sibling pages in tabs has none:** when the siblings are already in tabs above the content, the tabs say where you are and show the neighbors, and the title names the area. The breadcrumb would only repeat, and the area level would lead to the first tab. A page that sits below a tab (a record opened from it) has a breadcrumb again.
- **What the breadcrumb says leaves the header:** a parent record, client or area written beside or below the title becomes repetition once the breadcrumb comes in. Remove it in the same piece of work and keep in the header only what the breadcrumb does not say (status, balance, actions).
- **A panel or dialog over the page does not change the breadcrumb** of the page behind. A panel that also opens as its own page gets a breadcrumb on that page.

## What they contain

- **The data path, not the click history:** area, parent record, current page. It is the same for everyone who opens that address. History is the browser's back button.
- **Each level is a real link** (opens in a new tab, takes focus, prefetches), with the same name as in the sidebar and in that page's title. The last one is the current page: text, no link, with `aria-current="page"`.
- **Only what the person can open becomes a link.** A level without permission shows as text or disappears; it never leads to a refusal.
- **Switching siblings without going up:** when a level has siblings that are visited in sequence (projects, clients, reports), the separator or an arrow next to the name opens their list, with search if there are many and the current one marked. Clicking the name still goes up to it.
- **Returns to the state it was in:** going up to a list restores filter, order and scroll position.

## How they behave

- **One line only, always.** A long name is cut with an ellipsis and shows in full in the tooltip. Without room for all of them, the middle levels become an ellipsis button that opens a menu with them; the first and the current one stay.
- **On a phone** only the level above remains, with a back arrow and its name, in a 44 px target. It is a link to the parent, not to history.
- **Discreet:** small, soft text, a light separator, the current one slightly stronger. An icon only on the first level, the same as in the sidebar, and only if it helps. It never competes with the title.
- **Live and without flashing:** renaming a record changes the breadcrumb immediately, for everyone. While the name loads, its place stays reserved; an id or a provisional text that then swaps never appears.
- **The sidebar agrees:** the marked item is the first level of the breadcrumb.
- Markup: `nav` with its own `aria-label` and an ordered list; the separator is hidden from screen readers.

## How to build them

A single primitive (`Breadcrumbs.Root`, `Breadcrumbs.Item`), used by the page header, and each route's path declared in one place only, from the same list of screens that feeds the sidebar and search. A new page declares its parent and the breadcrumb comes ready; no screen assembles the path by hand.

## Verification

Open by direct address each page from the second level on, at 1440, 768 and 390 px, with a short name and a huge one: can you tell where you are and go up with one click? One line, no sideways scrolling, full keyboard. A second-level page without a breadcrumb is **should-fix**; a level that leads to a refusal, or a path that changes depending on where you came from, is **must-fix**.
