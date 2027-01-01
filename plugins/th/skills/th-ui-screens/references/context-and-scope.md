# Context: choose whose data you see

When a system keeps work for several clients, projects, stores, units or spaces, its user is almost always thinking about one of them at a time. A context selector lets the person pick one, several or all, and the whole app then shows only what belongs to them. This replaces the list of those records hanging in the sidebar, which grows endlessly and pushes the rest of the menu down.

## When to have it

Decide at the start of the project, and record the decision in its `AGENTS.md`.

- **It has a selector** when all three hold: the data belongs to a clear owner (client, project, store); there are or will be more than a handful of owners; and the person works on one owner at a time for a good while (the account coordinator, the store manager).
- **It does not** when there is a single owner, when the person always needs to see all of them together (a single support queue) or when the owner is just one more filter on one screen (then it is that screen's filter).
- **An isolated workspace** (data that never mixes, different permissions in each, like organizations in a product sold to several companies) is something else: it is a space switch, one at a time, with that space's session and permissions. The selector in this document chooses within what the person can already see.

## Where it sits and how it is used

- **At the top of the sidebar,** right below the brand, always in view, with the name of what is selected (the first one and a "+N" when there are several). On a phone, where the sidebar becomes a drawer, it sits at the top of the page.
- **One, several or all.** The "all" option comes first and is the default. Checking one while on "all" selects only that one; unchecking the last one goes back to all. With many owners, a search at the top of the list; with few, no search.
- **The click does what it says.** The result of checking is always what was checked, even when that coincides with all (there is a single owner, or the person checked them one by one). Never swap the person's choice for "all" on your own: with a single owner, the choice becomes impossible and the click seems to do nothing. Only the "all" option goes back to all.
- **Remembered per person,** and back the same on reopening. An archived or removed owner leaves the selection on its own; if none is left, it goes back to all.
- **Changing the context changes the page behind immediately,** without reloading and without losing the scroll position of what stays on screen.

## What follows the context and what does not

- **Follows:** lists, boards, reports, totals and counters of the owners' work (projects, tasks, hours, contracts, value history tied to them). What belongs to no owner (salary, company goal) keeps showing in history.
- **Does not follow:** the directory of people, positions, settings, holidays, the trash, keys, the person's own notifications, the timer and global search. Global search finds everything the person can see, because that is how one finds what is outside the context.
- **Write the list of what does not follow** in the project's document. Whoever builds a new screen decides which side it falls on, and the default is to follow.
- **A link that points outside the context opens anyway.** A notification, a copied link and search lead to the record, which shows normally. The context filters lists and does not hide what was requested by address.
- **Creating comes already in context:** with one owner selected, the create form comes with it filled in. With several, it comes empty.
- **A screen empty because of the context says so** and offers to see all, with its own drawing, different from the empty screen of someone who never created anything.

## Data rules

- **Context is not permission.** It filters what the person can already see; who can see what is still decided on the server. The saved selection opens nothing.
- **The server filter receives the selected owners,** validated (ids, with a limit on quantity) and with per-field errors, so that heavy reports and history do not ship everything to be filtered on screen.
- **Live:** what someone else creates inside the context appears; what they create outside does not, and the counter does not change because of it.

## Verification

Before delivering, check:

- **A single owner:** it can be selected.
- **Many owners:** a list of 100 or more has search and does not overflow the height.
- **The selection gestures:** select all, several and one.
- **Link outside the context:** opens the record.
- **Context that emptied out:** an owner archived by someone else leaves the selection, without reloading.
- **Widths and zoom:** 320 px, 390 px and 200% zoom.

A selector that swaps the person's choice for another is **must-fix**. A list of records that grows inside the sidebar is **should-fix**.
