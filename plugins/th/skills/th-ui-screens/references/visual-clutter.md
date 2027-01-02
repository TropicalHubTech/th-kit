# Visual clutter: less on screen, everything still reachable

Information does not need to be visible all the time: it needs to be **easy to find when it matters**.

This reference complements the `th-ui-screens` index (how to build). Here is **what to show**. Run the audit in section 4 on every new list, sidebar or toolbar screen, before calling the `designer` and afterwards, on its screenshot.

## 1. Principles (with the why)

1. **Every extra element competes with the relevant ones.** Each unit of information fights for attention with the ones that matter (NN/g, heuristic 8, minimalism). Minimalism here is not a fashion: it means cutting noise without cutting what the task needs. A screen that is too empty also fails.
2. **Extraneous load is pure cost.** Whatever does not help understand or decide only spends working memory (Sweller; NN/g, cognitive load). Repeated text and decoration fall here.
3. **More options, slower decision (Hick's Law).** Every chip, icon and button visible on a row is one more option for the eye to process. Reduce what is visible and suggest the likely path.
4. **Working memory is short (Miller's Law, a heuristic, not a magic number).** Do not require comparing 6 signals per row. Group and summarize.
5. **Clutter is perceptual and measurable.** The more variation in color, contrast and orientation, the harder it is for something new to draw attention (Rosenholtz, feature congestion). If everything shouts, the important signal disappears. Less variety of color and weight makes the rare visible.
6. **Hierarchy comes from text size, weight and color, not from boxes and borders** (Refactoring UI). A border is the last resort for separating; space and a subtle background do the same with less noise.
7. **Proximity groups more strongly than color or shape; common region (border or background) groups more strongly than proximity** (NN/g, Gestalt). Use space to group by default. Too many boxes become noise themselves.
8. **Navigation and orientation recede; the task content stays in focus.** Linear did this in 2024 and 2026: smaller icons, dimmed inactive text, fewer separators, more vertical breathing room.
9. **Ink that carries no data is suspect (Tufte, data-ink ratio).** Erase non-data ink and redundant ink, with common sense: something that organizes stays.
10. **An alert on everything becomes an alert on nothing.** In clinical systems, most alerts are ignored (override rates of 46% to 96% in reviews). An indicator that is always lit stops being read. Reserve badges and alert colors for what requires action.
11. **Hiding has a price.** Progressive disclosure works with at most 2 levels, clear labels and a choice of what is "primary" based on real use, not guesswork (NN/g). Hiding what is needed all the time is a mistake.

## 2. Noise budget (default values; deviating requires a written reason)

**Per list or sidebar row (session item, ticket, file):**
- At most **3 visible elements at rest**: one primary identifier (title), at most one secondary piece of metadata and **one** status signal. Actions only on hover or focus.
- **1 status signal per row**, chosen by priority (error > needs you > running > idle). Never two status chips together.
- **The normal state shows nothing.** Only the deviation appears (error, waiting for you, unread).
- Metadata that changes constantly (elapsed time, tokens, cost) stays off the row: it goes to a tooltip, detail panel or palette.
- **No label that repeats the context.** If the section is already called "Terminal", the row does not say "Terminal". If the group is the client, the row does not repeat the client.
- An icon only if it truly identifies or differentiates. A decorative icon goes.
- **Cutting has a floor.** The logo of a known brand, the photo or logo of who it is about, and the icon that tells one type from another are information: they stay. A screen left with nothing but text was cut too far.

**Per screen, toolbar or panel:**
- At most **2 levels of emphasis** at rest (primary and secondary) plus one "dimmed" level for support. A third level requires justification.
- At most **2 font weights** and **3 text sizes** per component.
- **Color only for meaning** (status, danger, selection). Otherwise, the theme's grayscale plus **one** accent color. At most 1 semantic color visible per row.
- **Borders only when they group** or indicate focus. Between sibling items, use space. Is there already a separator between groups? Do not add another.
- **Numeric badges only on what asks for action**, and they disappear at zero. Never a counter on everything.
- Sidebar sections: at most ~5 visible and open; the rest collapsed with a summary ("3 em andamento").
- Actions visible at rest per row: **0** (or 1, if it is the already obvious primary click).
- **One element dominates the screen,** and there is at most **one filled button** (primary) in view; the other actions are outline or text. An open dialog counts as its own screen.
- **Each fact appears once on the page.** What the title, the breadcrumb or the summary already says does not come back in the card, the row or the footer.
- **Badges only for the exception.** The normal case and common metadata are plain text, including in a table cell that needs to state its value. Statuses and categories with their own marker follow `statuses-and-queues.md`.

## 3. Techniques for "not showing everything"

Order of preference: **eliminate, then summarize, then hide behind a gesture, then move elsewhere.**

| Technique | When | Caveat |
|---|---|---|
| **Status only when it occurs** | Error, waiting, unread | No signal means "normal"; document this in the legend tooltip |
| **Hover and focus** | Row actions, secondary metadata | Must also appear on keyboard focus and have a touch alternative; never the only way to something essential |
| **Summary + detail on demand** | Short row, side panel or popover with everything | At most 2 levels; the summary says what is in the detail |
| **Counter instead of list** | "4 sessões" instead of 4 rows in a collapsed group | The counter must lead to the detail in one click |
| **Group and collapse** | By client, ticket, status | Remember the open/closed state; a group with an alert shows the alert in its header |
| **Section that appears only with content** | Pinned, recent, archived | An empty section disappears |
| **Detail panel** | Time, tokens, branch, cost, history | Sits next to the selection, not inside each row |
| **Search and command palette** | Rare action, long navigation, session switching | Show the shortcut in the tooltip, not a permanent button |
| **Keyboard shortcuts** | Frequent actions of the advanced user | Discovered through tooltips and the palette |
| **Smart defaults** | Sort by relevance (needs you first) | Do not create more visible sorting controls |
| **Truncate with an ellipsis** | Long name | Full name in the tooltip |

Golden rule: every hidden piece of information needs **a predictable path** to reach it (hover, click, search, shortcut). If there is no path, do not hide it: eliminate it or show it.

## 4. Step-by-step audit

1. **Inventory.** List every element of a typical row and of an extreme row (long name, error, 50 items). Count: text, icons, chips, badges, buttons, separators, borders.
2. **Removal question, element by element:** "if I take this out, does someone lose a decision or an action?" If not, remove it. If so: "does it need to be always visible, or only when it occurs, or only on demand?"
3. **Classify** each remaining element: **decide now** (stays), **confirm later** (hover or detail), **rare** (palette or menu), **repeated** (eliminate).
4. **3-second glance test.** Look at the screenshot for 3 s, look away and answer: what requires my attention now? Which item is the active one? If you cannot answer without searching, there is noise. Also do it with the screen blurred (strong blur): does the hierarchy still show?
5. **Count.** Distinct colors (excluding theme grays), weights, font sizes, border types, signals per row. Compare with the budget in section 2.
6. **Full-state test.** Run the screenshot with the heaviest case (all sessions active, errors in several, long names). Noise shows up where there is volume.
7. **Alert test.** If 3 or more visible items draw attention at the same time, none does: reduce.
8. **What leaves the screen leaves entirely.** Along with the element, remove what existed only for it: component, style, message, query, response field. And take the same decision to the sibling screens, so the cleanup does not create two looks.
9. **Fix and measure again.** Do not deliver a list of "remaining imperfections". Repeat 4 and 5 after the adjustment.

The audit summary goes in the delivery as a table `element | decision (stays, hover, detail, removed) | reason`.

## 5. Common antipatterns in sidebars and session lists

- **Several status chips on the same row** ("rodando", "aguardando", "novo"). One signal only.
- **A label repeated on every row** ("Terminal", "Sessão", the client name already present in the group).
- **Time + tokens + branch + status on the same row.** Detail data in a scanning spot. Move it to the panel or tooltip.
- **A decorative icon** next to each item that differentiates nothing.
- **Duplicate separator**: section border plus line between items plus underlined title.
- **A counter on everything**: a number on the group, on the section, on the tab. Only where it asks for action.
- **Actions on every row at rest** (close, more, pin). Show them on hover and focus.
- **Color as decoration** (each client with a color, status with 5 shades). Color is meaning.
- **Everything bold or every size different.** Without emphasis contrast, nothing stands out.
- **Box within box** (a card in the sidebar inside a boxed section).
- **A colored stripe on the left edge** of a card, alert or quote. Status is stated with icon and text; selection, with the background.
- **A sparkle, wand or shine to say "AI"**, decorative halos and pulsing dots. The icon says what the action does.
- **Permanent help text** where a tooltip would do.
- **An empty section or a "nenhum" (none) state taking up fixed space.**
- **Hiding the essential** behind hover, with no keyboard or touch alternative (the opposite mistake, equally forbidden).

## 6. Final checklist (all "yes" before delivering)

- [ ] Does a row at rest have at most 3 elements and 1 status signal?
- [ ] Is the normal state silent, with only the deviation showing?
- [ ] Does no label repeat the context (section, group, client)?
- [ ] At most 2 levels of emphasis, 2 weights, 3 sizes?
- [ ] Color only for meaning; at most 1 semantic color per row?
- [ ] A border only where it groups; separation by space everywhere else?
- [ ] Badges and counters only where they ask for action, and gone at zero?
- [ ] Does one element dominate, with at most one filled button in view, and no fact repeated on the page?
- [ ] Does everything hidden have a clear path (hover and focus, click, search, shortcut)?
- [ ] Did the 3-second test and the full-state screenshot pass?
- [ ] Is the audit table attached to the delivery?
