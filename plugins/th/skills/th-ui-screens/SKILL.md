---
name: th-ui-screens
description: >-
  Tropical Hub UI: primitives without raw HTML, Name.Root, SCSS and Next.js, designer, states, animation, per-field form errors, dialogs, side panel, breadcrumbs, table or card lists, empty screens, tabs, page transitions, calendar, client or project context, first use and help, offline drafts, statuses and role queues, custom pickers and dates, scrollbar, 25-rule visual refinement, clutter, art direction, frame-by-frame animation review, Kanban, drag and select, keyboard, perceived speed, responsive, Portuguese screen copy and typography, data formatting, text editor. Use when creating or editing a screen, component, form, table, dialog, CSS or SCSS, briefing the designer, reviewing whether a screen is cluttered or an animation is wrong, or when the user says cluttered, crowded, confusing, heavy, too dense, generic, or AI-looking ("poluído", "cheio", "confuso", "carregado", "denso demais", "genérico", "com cara de IA").
---

# Tropical Hub UI (index)

This skill is the index of the UI rules. The full text of each rule is in `references/`. **Read the reference file before acting on that subject** (do not decide from memory). When in doubt, read `screens-and-primitives.md` and `components.md` first.

Also load the `hugeicons` skill as the first action, before opening any visual file (screen, component, site, HTML, CSS, SCSS, email).

| About to do... | Read first |
|---|---|
| Any new screen or component; HTML tags, primitives, designer, states, icons | `references/screens-and-primitives.md` and `references/components.md` |
| Animation, transition, duration and easing, an object that rotates or opens (door, drawer, card), a drawing that traces itself, abrupt or slow motion, a field or block that appears and disappears (conditional, optional), hover, content entrance, background art, gradients between sections; a list that gains, loses, or reorders rows, menus and tooltips with hover intent, a surface that opens from its trigger, numbers and text that change, toast | `references/motion-and-transitions.md` |
| Dragging (sheet, swipe to dismiss, reordering), box selection and multiple selection, a divider that resizes a panel | `references/drag-and-select.md` |
| Column board, Kanban, funnel, column roadmap, a card that changes stage; when someone says the board is loose or flat, or that nobody finds out cards can be dragged | `references/kanban-board.md` and `references/drag-and-select.md` |
| Control states (hover, press, focus, busy, disabled, selected, touch target), where focus goes, keyboard shortcuts | `references/states-and-keyboard.md` |
| Loading: skeleton, spinner, progress, optimistic updates and undo, prefetch, layout shift | `references/perceived-speed.md` (script in `scripts/hold.ts`: what a button does while the answer is slow, fails and fails again) |
| Breakpoints, container queries, fluid type and spacing, screen height, virtual keyboard, safe area, touch | `references/responsive.md` |
| Screen copy: button, error, empty state, confirmation, notice, label, capitalization, quotes, dashes, non-breaking spaces | `references/screen-copy.md` |
| Showing numbers, money, percentages, hours, durations, dates, relative time, lists, plurals, file sizes, time zones | `references/formatting-data.md` |
| Rich text editor: bar menu, Markdown shortcuts, paste, mentions, undo | `references/text-editor.md` |
| Creating or editing anything: where the form lives (dialog, in place, panel, page), fields, validation, value masks (money, CPF, CNPJ, phone, date), placeholders, required fields, dialog or modal | `references/forms-and-dialogs.md` |
| Any record list, table, cards, sorting, table behavior (sticky header, selection, clickable row, keyboard) | `references/pickers-and-tables.md` |
| Pages within pages, app with or without a sidebar, back, page header, "where am I" | `references/breadcrumbs.md` |
| Forms or long text a person types; offline, reload, closing without losing work; a submission that waits for the connection to return | `references/drafts.md` |
| Emails the system sends (code, invitation, notice, digest): brand, colors, typography, button, dark mode, proof | `references/emails.md` |
| Data from several clients, projects, stores, or spaces; choosing which context is in view; a list that grows in the sidebar | `references/context-and-scope.md` |
| Onboarding, welcome, first steps, tutorial, in-app help, the "i" (info button) that explains a term, what's new, user questions, "is this intuitive?" | `references/first-use-and-help.md` |
| New screen, redesign, visual review or judgment: corners, spacing, alignment, icons, weight, shadow, the 25 rules with pictures on computer, tablet, and phone | `references/visual-refinement.md` (script in `scripts/screens.ts`) |
| Empty screen, no results, no permission, line drawing, centering the page | `references/visual-finish.md` |
| Page transitions, tabs, segmented control | `references/motion-and-transitions.md` |
| Work queue, item state or status, a category the user creates (status, field, option, tag) with icon and color, tabs by role, sending back, urgency, a request to the other party, accepting a term or declaration | `references/statuses-and-queues.md` |
| Select, combobox, calendar, date (including typed in natural language), day range, time, number, file | `references/pickers-and-tables.md` |
| Scrollbar, phantom scroll, native colors, alignment, designer captures | `references/visual-finish.md` |
| Any screen that updates itself (list, chip, button, clock, stream), hover that reveals actions, entrance animation, "blinking" or "flicker" | `references/render-stability.md` |
| Screen, list, sidebar, card, bar, chip, badge, or panel: what to show, noise budget, progressive disclosure, audit (including when someone says "poluído" (cluttered), "cheio" (crowded), "confuso" (confusing), "genérico" (generic), "cara de IA" (AI-looking)) | `references/visual-clutter.md` |
| Sidebar or side menu: geometry, regions, collapse, drawer | `th-sidebar` skill |
| Dashboard, panel, indicator (KPI), chart, gauge | `th-dashboard` skill |
| Chat or conversation with an AI agent: transcript, composer, streaming, tools, proposal, conversation panel | `th-chat` skill |
| Distinctive art direction when creating new UI or redesigning: typography, palette, structure, avoiding the generic-template look | `references/visual-direction.md` |
| Reviewing or delivering any animation (CSS, WAAPI, SVG, timers, requestAnimationFrame) or investigating a strange or stuttering one | `references/watching-animation.md` (script in `scripts/frames.ts`) |

## Non-negotiables (they apply even before you read the reference)

1. Screens and screen components compose only our own primitives; raw HTML tags appear only inside `components/ui/**`, and that folder holds only generic primitives: page structure goes in `components/layout/**`, and whatever belongs to a feature stays in `features/<feature>/components/**`.
2. Styling is always SCSS (CSS Modules), never Tailwind; pages are always Server Components; icons are Huge Icons only, with the name always resolved through the `hugeicons` MCP (never from memory), and a well-known brand (product, service, company) always gets that brand's own logo, never a generic glyph.
3. A new screen or visual component goes through the `designer` from the first version. The designer applies `references/visual-direction.md` for taste, without breaking the repository's tokens, primitives, and rules.
4. Every element that changes state has a token-based `transition`, never `transition: all`, and respects `prefers-reduced-motion`.
5. Form errors appear per field, in real time, without moving the layout; never a generic message when the field is known. Every value field (money, CPF, CNPJ, phone, date, percentage) formats itself while the person types, so they think as little as possible.
6. No native browser control (`select`, `input date`, `table`) on display: use our own component.
7. Nothing blinks: never recreate what is already on screen because of a state update (reconcile by key), run an entrance animation only when the item truly arrives, never let a label fall back to "default" because data is momentarily missing, and a control the user changes shows the new value immediately. Prove it by measurement (elements replaced per second = 0 in whatever did not change).
8. Server data is read with TanStack Query (a key per resource, with revalidation and invalidation driven by real-time events), behind a single data boundary that uses the contract's typed client; a screen never calls `fetch` by hand or keeps its own copy of what the server already delivers.
9. Before delivering a new list, sidebar, or bar screen, and any animation, run the audit in `references/visual-clutter.md` and the review in `references/watching-animation.md`; fix every defect found and capture it again before delivering.
10. A record list has a table and cards, with the table as default; if a row does not fit entirely in its container, use cards, with no sideways scrolling.
11. An empty screen sits centered on both axes of the area under the title, in the same place on every page of the app, with its own piece and the action inside it. The page component guarantees it at any depth; measure sibling pages side by side. The style is the person's choice: the first time in a project, show 5 visual directions on one page and wait for the choice before applying one; search, filter, sort, and export exist only when there are records.
12. The scrollbar is always the design system's, in both directions; in every modal only the body scrolls, and the header never disappears.
13. Changing page or tab has a short transition, with the tab indicator traveling to the chosen tab; whatever was clicked shows as selected immediately.
14. In every calendar, clicking the month picks the month and clicking the year picks the year.
15. No form is a loose field on the page. Before drawing it, decide whether it lives in a dialog (short), in a side panel (medium, with the screen in view), in place (one more item in a series), or on its own page (long); all of them have a title, labels, and buttons in view.
16. A decorative entrance animation runs only the first time it is seen; it comes back only when the page reloads or the browser reopens.
17. Every app or site with pages inside pages, with or without a sidebar, has breadcrumbs on every page from the second level down: the path of the data, each level a link, the same primitive everywhere.
18. A table column is never blank: every cell states its value, including the normal case.
19. A system with data from several clients, projects, or spaces decides at the start whether it has a context switcher (`references/context-and-scope.md`); a record list that grows never lives in the sidebar.
20. Every new screen answers "how does a person find out this exists and what to do here" without depending on whoever built it; an internal or team app decides at the start on first use, first steps per role, and in-app help (`references/first-use-and-help.md`).
21. Nothing a person types is lost: every form and long text keeps a draft in the browser (offline) and in the account (online), and a submission made offline waits for the connection to return without duplicating (`references/drafts.md`).
22. Every email the system sends is born with the app's design system and a very polished finish, at any stage (MVP and testing included): logo as an image, the app's colors, heading font, and button, readable body, proven with light, dark, and phone captures (`references/emails.md`).
23. The app processes people's photos and company logos before they appear (`th-photos`): the person sends the image as they have it, and the screen offers no cropping and asks for no aspect ratio, format, or size.
24. A new or changed screen is photographed on computer, tablet, and phone, light and dark, and checked against the 25 rules of `references/visual-refinement.md` before delivery. Reading the code does not prove the screen.
25. Every app has a light and a dark theme, with light as the default even on a device set to dark; the person switches in their account and reloading never flashes (`th-2027`).
