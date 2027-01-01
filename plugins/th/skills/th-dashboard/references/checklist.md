# Verification

## Cases to capture

All open through the simulation (`references/simulating.md`), by the combination's address.

Data: one record and one month; three months; twelve months; year with no cost or without the main measure; future year; negative value; overrun above 200%; profit almost equal to revenue; a hundred records; long name; values in the millions.

Attention: no item, one, five, more than five.

States: loading, denied, updating, filter with zero rows, search with no result, person who does not see money.

Screen: 1440, 1280, 1024, 768, 390, and 320 px, light and dark, reduced motion, 200% zoom.

## Measure, do not guess

- **Alignment:** blocks in the same row have equal top and bottom (0 px difference); all surfaces share the page's verticals.
- **Hole:** no block has more than a third of its height without content.
- **Emphasis:** the type size of the main value is at least twice the label's and larger than any other number on the page.
- **Filter:** turning each one on and off, with zero rows, moves neither the clicked control nor the scroll.
- **Real time:** new data replaces zero elements of what did not change.
- **Palette:** `check-palette.ts` with no failure in both themes.
- **Math:** the number at the top is the sum of the table, and the tooltip matches the cell.

## Look

Shrink the capture to 25%: is the answer what you see first? Do the blocks form a grid or islands? Cover the titles: can you tell what each block belongs to? Put it next to a product the person admires: which looks unfinished, and why?

## Failing defects

- A lone point on an empty axis; series labels on top of each other.
- Four numbers of equal size, loose between two lines.
- Empty side column next to a full chart.
- Controls that disappear, or a page that gets shorter, on filtering.
- The same caveat repeated on every card.
- A total that repeats the only row.
- Red on something that asks for no action; green on a cost that went up.
- Generic opening sentence that would fit any data.
- Only the full-year version was captured.
- Panel without simulation of the combinations in dev and staging, or with it reachable in production.

The delivery includes the matrix `case | captured | verdict` and the result of each measurement.
