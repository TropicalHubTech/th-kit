# Splitting the sidebar into groups

A single list works with five links and turns into a heap with fifteen, because they all carry the same weight: what the person opens twenty times a day looks the same as what they set up once. A group says what each item is about and lets the person skip the whole block with their eyes.

## Deciding the groups

1. **List every item of the role that sees the most.** Their sidebar is the one that fills up first; whoever designs with an ordinary user's account does not see the problem.
2. **Separate the daily use.** The 3 to 6 items that almost everyone opens every day stay at the top, with no heading and no closing. When in doubt, the item is not daily use.
3. **Group the rest by subject, in the users' language.** The question is "where would the person look for this?", not which module, table, or team the item came from. A name of one or two words, that does not repeat the name of an item or of another place in the app (account menu, settings page).
4. **Order the groups by frequency** and the items inside each one too. Administration and configuration come last.
5. **Check the size:** 2 to 5 items per group, at most 4 groups. A group with 6 or more calls for a split, or part of it becomes a tab of a page. More than 4 groups calls for a double rail (`models.md`) or cutting items.
6. **Cut before grouping.** An item that is a view of another screen becomes a tab of it; a personal preference goes to the settings page; what is used once a year is found through search. Closing a group is no excuse to keep what should not be there.

"Outros", "Geral", "Mais", and "Diversos" (Other, General, More, Miscellaneous) are not subjects: a group with such a name is the loose list again. Only two levels: group and item. A group inside a group goes on the page.

The split is the builder's decision: propose the one the criteria above give, apply it, and state the reason in one line. Ask only when a group's name depends on how the company is organized.

## Opening and closing

- **Every group with a heading closes.** Daily use, with no heading, never.
- **Initial state:** the ones the person uses during the week are open; administration is closed. With everything in the initial state, the sidebar of the role that sees the most fits without scrolling in a window 900px tall.
- **The app remembers the choice** per person and applies it on the first paint (cookie read on the server). Store only what they changed: someone who never touched it follows the initial state, even if it changes in a new version.
- **Closed, the group hides nothing important.** The heading takes the highlight when the open page is inside it, with `aria-current`, and shows the sum of the counts on the right axis. Open, the sum disappears, because each row shows its own.
- **Navigating does not open or close a group.** Arriving by search or link at a page in a closed group only highlights the heading: a sidebar that moves by itself puts things out of place.
- **Opening brings the group into view.** At the end of the sidebar the items would appear below the edge: while the group grows, the scroll follows until it fits entirely, with room to spare for the fade.

## By role and on phones

- **Only what the person can open goes in.** An empty group disappears, along with its space. A group with a single item loses the heading and the arrow, and the item stays in the same place, separated by the same space: a heading over one row says the same thing twice.
- **Access that changes with the app open** adds or removes rows inside the group, without changing the order of the others.
- **The phone's bottom bar has no groups:** it carries only daily-use items, and the groups live in the account menu or in the drawer. So an item that is in the phone's bar is never inside a group that closes. In the drawer, the groups are the same.

## In the code

- **A single declared list:** each group with a stable identifier, heading, items, and whether it starts closed; each item points to the app's screen registry (name, icon, permission), the same one that search and breadcrumbs use. One component per link spreads the order across the code and is what lets the sidebar grow without anyone noticing.
- **A test protects the list:** every screen that must be in the sidebar belongs to a place in it. A new screen with no group fails.
- **Help moves along:** text that teaches how to open a screen says which group it is in.

## Adding an item

1. Is there a group on the same subject? It goes in there, at the position given by frequency.
2. There is none? First look for a page the item could be a tab of.
3. The group went past 5? Split it by subject, instead of creating a group with a single item.
4. Redo the height math with the role that sees the most.
