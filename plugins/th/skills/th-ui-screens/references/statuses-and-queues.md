## Statuses, work queues and role-based screens

This applies to every screen where people work on items that move through stages and through more than one role (registration, ticket, order, approval, review). The users are usually an operations team with little training: if the screen does not say explicitly where the item is and who needs to act, the person does not find it and goes back to the spreadsheet or the old tool. The screen has to answer three questions on its own: **what is with me now, what came back to me and what is already finished**.

### Status: one per item, saying whose turn it is

- **Each item is in exactly one status at a time**, computed on the server from the real state (stage, last decision, pending requests), never assembled in the screen by combining filters. Statuses are mutually exclusive: the same item never appears in two tabs at once for the same person. Guarantee this with a rule test (for each role, the sum of the tabs excluding "Todos" (All) does not repeat an item).
- **The status name says whose turn it is**, from the point of view of the person looking, not the technical state. A name that does not say who needs to act (a generic state like "under review", "decided", "processed") confuses, because it does not answer "is this on me?". Prefer more well-named statuses to a few ambiguous ones.
- **There is always a final status**, completed end to end, separate from "decided by me". Whoever decided a stage and whoever only follows along need to see the item finish.
- **Returns and replies are statuses of their own**: an item sent back by a later stage and an item where the other party answered a pending request do not get mixed with each other or with new items, because each one has a different priority.
- **Status and stage are not the same thing.** When the screen shows both, they need to be distinct at first sight (position, shape or icon, not just color). Two similar tags side by side read as repetition.
- **The labels live in a single place** (the contract package or a labels module), because the client usually renames statuses to match the dashboard or process they already use. A status name is a business rule: the client decides; the screen does not invent.

### Categories the person creates: each with its own icon and color

This applies to every list of categories that an administrator creates and names: status, stage, custom field, field option, tag, priority, type, queue. On screen, these categories are recognized by the marker before the name, not by reading. If several come out with the same marker (the same dot, the same generic icon), the person has to read each one, and the board, the list and the filter lose what set them apart.

- **Each category has an editable icon and color**, in the same form where it is named. The system default (by group, such as not started, started and closed) is only the starting point.
- **A new category is born different from its siblings:** the default picks the next icon and the next color that no one in the same list uses. Two categories in the same list with the same icon and color is a defect, including ones that existed before this rule: the migration that creates the columns assigns distinct defaults.
- **Color comes from a closed token palette**, of eight to twelve named tones, each checked for contrast in light and dark themes and different from its neighbors in lightness too. Do not use free color (hex), which breaks contrast and identity.
- **The icon comes from the project's icon library, chosen by search.** Store the icon's stable name, validated on the server against the library, and never the SVG sent by the screen. The full catalog loads only when the picker opens (in a separate code chunk), never on page load. Where the category appears, the icon arrives ready to draw without downloading the catalog.
- **The picker shows the result immediately**: the list row and the preview already use the chosen icon and color before saving, and the change reaches live whoever has the board open.
- **The group's meaning is not lost:** icon and color belong to the category, and the shape that tells the group (not started, in progress, closed) stays legible where it matters, such as in the "open" filter and the counter. Color is never the only signal.

### Queues by role

- **Each role sees the tabs that make sense for it**, and the server refuses (403) a tab the role does not have, not just a hidden menu. A role that only follows along (management, coordinators) must not open the queue and see nothing: it sees what is at its stage and what has finished.
- **A count per tab** when the API can deliver it cheaply; a tab without a number hides the work.
- **Visible tabs, not hidden ones.** With more tabs than fit, prefer a control that keeps showing all the options and counts (scrolling tabs, side list) over a closed selector, where the person only sees the current option. If you use a selector, the current option and its count are always in view.
- **Default work order**: urgent and returned items first, then the oldest. A sort chosen by the person overrides the default only while they want it, and the preference is stored **per user** (the key includes the person's id), never shared between accounts that use the same browser.

### Columns and data by role

- **A metric that only makes sense for one role stays only with it.** A progress counter that is a work tool for someone checking item by item looks like an error or nagging to someone who approves in bulk. Decide column by column who needs it in order to act.
- **Sensitive data or one role's working data** (tax document, free-text reason, internal note) only goes in the API response for those who have the permission; hiding it on screen is not enough.
- **The administration area** (catalogs, parameters, terms, roles) only appears for administrators, with the same permission required on all its routes, including read routes.

### Highlighting what requires action

- **A returned or blocked item gets emphasis proportional to what it asks**: on opening the item, a large block, before everything else, with who returned it, when and the full reason. A small tag in the list is not enough for someone who needs to act.
- **Urgency is a field of the item**, set by those allowed to, with an optional short reason and a record of who set it and when. In the list, the urgent mark sits with the item's identity; it only counts while the item is in progress (a completed item does not rise to the top because of old urgency).
- **Marks and tags must not change the list layout**: they go on their own line under the name or in a reserved space, never widening the column to the point where the table switches presentation.

### Actions that depend on someone else

- **A request to another party becomes an explicit action** (button in the row and in the detail view) that records who asked and when, notifies the other party and shows on the item that it is waiting. A field that only exists after the request appears to the other party only when the request exists.
- **Hidden bulk activation fails.** If things only work once someone turns items on in bulk (approve all, activate all), the person does not notice and concludes that the system does not work. Prefer a default that already works without activation; if activation is necessary, it is a visible step with its effect explained.

### Acceptances, declarations and identification

- **Acceptance is a single action.** Checking a box and then clicking confirm for the same acceptance is an extra step with no gain; the accept button records the acceptance (with date, time and version of the text).
- **A mandatory declaration is not hidden** behind "show more" or in a small box near the button: it opens in a dialog with the text and the acknowledgment action, and a submission that depends on it leads to that dialog instead of failing silently.
- **Text the client changes often** (terms, declarations, notices) is editable by the administrator, with audience, version and re-acceptance when the version changes; it does not live in the code.
- **A reference to another person or entity is made by a structured identifier** (registration number with its state abbreviation, ID document), not just by a free-text name, because a typed name comes out wrong and cannot be verified.

### Review

In PR or designer review, these are **should-fix**: an item that appears in two tabs, a status name that does not say whose turn it is, a missing final status, a return signaled only by a small tag, one role's metric shown to everyone, a sort preference shared between users and two-step acceptance. These are **must-fix**: an administration area or restricted data protected only on screen, without the permission on the server. The briefing to the designer and to whoever implements queues repeats this reference.
