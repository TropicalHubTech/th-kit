# Filters and interaction

## Nothing jumps

The person turns on a filter while looking at the list. If the page gets shorter, the scroll leaps and they lose their place.

- **Stays in place, with any result:** title, search, filters, columns, export, and the table header. Export with no rows is disabled, it does not disappear.
- **Zero rows:** the empty state goes in the table body, with a sentence that names the filter and the action to clear it. No full-page illustration.
- **The height does not collapse:** the body keeps the height it had before the filter while the person is there, up to the screen limit, and the scroll does not change. The height is released when they leave the block or change the period.
- Total and count say how many out of how many, and add up only what is in view.
- Prove it by measuring: the position of the clicked filter and the scroll are the same before and after, with zero, one, and many rows.

There are only two cases in which the controls do not exist: when there has never been a record, and while the whole page is without permission.

## Filter

- A filter that would yield zero says so before the click, with the count next to the name.
- A switch serves to turn a rule on; choosing a slice among alternatives is a selection button. Several slices in the same row have the same control.
- What a filter reaches is understood from its position: next to the table it filters the table; in the header, the whole page. A block's filter does not silently change another.
- Period, filter, order, measure, and search go in the address: reload, back, and share keep the view.

## Drill down

- Metric, chart column, cell, and row lead to what makes them up, with the same period and filter. The sum there is the number here.
- Hovering shows; clicking chooses or opens. The same mark does not do both without warning.
- Choosing a series or a period highlights it and dims the rest without removing it. Esc and a second click undo.

## Real time

- A changing number goes from old to new without blinking and without changing width. The block is not rebuilt.
- List order does not change under the cursor.
- The time of the calculation is in sight, and the data is redone by event.

## Phone

- One column: answer, main metric, what asks for action, chart, list. The other metrics in two columns.
- The chart keeps its height and text size; labels and points drop, not the letters. A tap on a column pins the tooltip; dragging horizontally walks through the periods.
- A wide matrix becomes a list of what matters or scrolls with name and total pinned.

## Keyboard and screen reader

- The chart is a single tab stop; arrows move through the periods, with the same tooltip as the mouse. Esc exits.
- It has a name and a one-sentence summary, and the equivalent table one button away.
- Contrast of 4.5 on text and 3 on marks that carry meaning.
