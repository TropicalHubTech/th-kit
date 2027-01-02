# Visual refinement: 25 rules to get right what the eye feels

Read this when you create, redesign or review any screen, and when you judge one. A screen can have the right layout and still look amateur: nearly equal gaps, a single radius for everything, an icon off the text line, everything bold. Refining means getting this right **without changing the layout**. The numbers here are the default; where the project's design system says a different value, its value wins, and the deviation is told to whoever asked.

The numbering is fixed: `th-judgment` enforces these rules one by one, by number.

## Corners and shapes

1. **Radius follows size.** Four steps the eye can tell apart: 6 px on a tag, 8 on a small control, 12 on a control and on a block inside a card, 16 on a card. Steps of 2 px (10, 12, 14) look like a mistake, not a scale.
2. **The inner radius comes from the outer one:** outer radius minus the space between the two. A 12 menu with 4 of padding calls for an 8 item. When the calculation gives less than 4 (a 16 card with 24 of padding), use the step for the piece's size, always smaller than the outer one.
3. **Pill shape only on what is round by nature:** avatar, count, toggle switch, dot. Buttons, labels and fields are rounded-corner rectangles.
4. **Same type and size, same radius,** on every screen. The selector next to the button has the button's radius.

## Space

5. **Short scale: 4, 8, 12, 16, 24, 32, 48 px.** 6, 10, 14, 20 and 40 go. Only optical adjustments, alignment calculations and touch measurements stay off the scale, with the reason next to them.
6. **Less inside a group than between groups.** Each level goes up at least one step: 8 to 12 within a row, 16 between cards, 24 from the title to the first card, 32 or more between parts of the page. A title sits close to its own block and far from the previous one.
7. **Text never touches the edge.** A single token for every card's padding (24 px, 16 on a phone), never one value per screen.
8. **Empty space has a job.** A box with a minimum height for one sentence, a one-line card with a footer and an empty band on a wide tablet are voids with no purpose: height comes from content. Empty screen: `visual-finish.md`.

## Alignment and layout

9. **One starting line per page.** Title, text, icon, button and card edge start at the same x, and what sits side by side shares the same center, with 1 px tolerance, measured with `getBoundingClientRect`. Where it fails most is in the table below.
10. **One icon family, one stroke, few sizes,** each with its role (16 in a small row, 18 to 20 next to text, 24 for emphasis), in a fixed-width column so the texts start together. Letter spacing is the font's: no spaced capitals in labels.
11. **Level is shown by indentation.** A subitem starts at the parent's text column, with a connector line if there are three or more. A single-level menu gets no indentation. Measurements: `th-sidebar`.
12. **Not everything is a card, and cards are not all alike.** An item with nothing inside is a row in a single card; what has content gets its own card. A wall of identical cards with one sentence each becomes a list.

## Typography and hierarchy

13. **Each area has one focus.** Blur the screenshot: is what remains in each area what matters? The section title is larger than the names in its rows (18 versus 15 px), not just bolder. Secondary content shrinks, moves to the detail or goes.
14. **Bold is the exception.** Semibold on the title and on what asks for action; row name at 500; the rest at 400. The same role has the same weight on every screen, and what asks for nothing never weighs more than what does.
15. **Supporting text recedes without vanishing:** a dimmer tone and a smaller size, with 4.5:1 contrast in both themes and at least 12 px. Supporting text is never stronger than the title of its own row.
16. **Main number large, numbers in a column aligned.** `tabular-nums`, right-aligned in the column, the same number of decimal places, the unit nearby. The change goes in a tag beside it and does not compete. Formats: `formatting-data.md`; indicators: `th-dashboard`.

## Color and decoration

17. **No blue-purple gradient and no glow out of habit.** A gradient only if it belongs to the brand, in one role only.
18. **A generic icon has no background.** A colored background on all of them erases the difference between them. Only what gets confused without it (solid production, dashed test) or is someone's brand gets a background or outline. With the background removed, the icon moves to the starting line, and the column shrinks with it.
19. **One border per separation.** A card inside a card becomes a block with a light background or just space. Where space already separates, the line goes: a line between parts of a page that are already cards is surplus.
20. **Shadow only on what floats** (menu, dialog, item in hand): wide, low and transparent, in the background's color and never black. A static card is separated by plane and a thin line.
21. **Status never by color alone:** an icon with its own shape plus a word. It still reads in grayscale. Where only the icon fits, the normal case keeps just the icon, and what asks for action keeps the word.

## Identity

22. **The first screen is not everyone else's.** Four indicators on top, a chart in the middle and a table below is the stock template: start with what the person comes there to do.
23. **Style comes from use.** An all-day work tool is dense and quiet; a page visited once can be expressive. Direction: `visual-direction.md`.
24. **Only real content.** No data, feature, button or sentence the product does not have. A demo uses made-up data that looks real, never a client's.
25. **One house.** Brand, typography, controls and gestures are the same on every screen: if you change one, carry it to its siblings in the same delivery. A change that stops halfway fails.

## Care: what the 25 rules do not see

The rules above take away what is wrong. A screen can pass all of them and still feel cold: white rectangles with nothing but text. Before delivering, list the answers, screen by screen:

- **Brands:** every known product, service, company, operating system and file type named on the screen, and whether it shows its own logo. One in text alone, or with a generic glyph while an official logo exists, is must-fix (`screens-and-primitives.md`).
- **Recognition:** what the person looks for there (type, status, channel, section, who it is about) is found by its shape before it is read. Sibling sections with different subjects do not look like the same box with other words.
- **People and companies** show their photo or logo wherever there is room for it, not just the name.
- **The moment something ends well** (sent, approved, connected, published) has an answer of its own, short and proportional to what it cost the person. It is not the same notice as a saved field.
- **The words** sound like somebody who knows what the person is going through, without jokes in an error or in something urgent.

Care is choosing well, not adding everywhere: an icon that is the same on every row, or that stands for nothing, still goes.

**When the brand and a rule disagree, the brand wins** (at Tropical Hub, `th-2027`: orange and magenta gradient on the primary button, green bar). List the conflict for whoever asked, instead of deciding silently.

## Where alignment fails most

| Place | Wrong | Right |
|---|---|---|
| Buttons next to the page title | Centered on their own height, about 4 px above the title | The title row and the button row have the same minimum height |
| Borderless button, back arrow | The button padding pushes the text 12 to 16 px inward | A negative indent the size of the padding: the text is what aligns |
| Dialog title and "close" | Centers differ by 2 to 3 px | The title has the button's minimum height |
| Avatar in a column of icons | Larger than the column, pushes the text off the line | Avatar the size of the column |
| Status and action on different rows | Each row starts at an x, depending on the action text | Same columns on every row, the action column with a fixed width |
| Card on a phone | Wider than the title | The same margin as the title |
| Brand mark next to the name, on a phone | The icon drops alone to the line below | A non-breaking space between the last word and it |
| Tablet width | Half the screens with one margin, half with another | A single margin in that range |

## Step by step

1. **Photograph before touching anything,** all the screens, with the same data you will use at the end:
   ```bash
   bun <this skill's folder>/scripts/screens.ts <address> / /pessoas /ajustes --state=<login.json> --out=<folder>
   ```
   Run it from the project root, which needs to have `playwright`; `--state` is its saved session. You get each screen at 1440 × 900, 820 × 1180 and 390 × 844, light, dark and full-page, the same at 320 px, and a count of radii, off-scale spaces, weights, icons with backgrounds, shadows, cards inside cards, cards with only text, known brands with no logo beside them, errors of the page, focus with no mark, small touch targets, covered controls and, with `axe-core` in the folder, accessibility. `"/clientes/1 > Conectar"` opens the path and presses the button, for panels and dialogs; `--brand=<name>` adds a brand of the project. The count is a clue and the eye decides, except for a brand with no logo, which ends the script with an error.
2. **Fix from the base:** token, then primitive, then screen. One token for card padding and one radius scale solve most of it without touching any screen.
3. **Photograph again and open the images,** on computer, tablet and phone. Also look at 320 px, a long name, an open dialog and menu, empty and error. If you find something, fix it and photograph again: reading code does not prove a screen.
4. **Fill in the table** `rule | computer | tablet | phone | what was seen`, with all 25 rows.
5. **Show before and after** with the measured value and the same screen, size and data, with numbered marks. Say what was already right and what barely changed: a rule that was already met is not an improvement.
