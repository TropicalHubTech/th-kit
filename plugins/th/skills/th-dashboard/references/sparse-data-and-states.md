# Sparse data and states

A panel designed with the full year breaks in the first month of use, which is when people decide whether it is any good.

## Sparse data

- **One month:** the metrics get the emphasis; the month's composition takes the timeline's place. No lone point on a twelve-month axis.
- **One record:** no total row that repeats the only row. Hide the search only if the list never had more records; an active filter does not count as a small list.
- **Overlapping series** (profit almost equal to revenue): the labels spread apart and the shape changes to one that separates the two, such as a split column.
- **One series much smaller than the others:** it is written as a number. No broken or logarithmic axis.
- **Started in the middle of the period:** the text says since when it has been measured, once, next to what it affects. The same caveat on several cards becomes noise.

## Zero, empty, and unknown

Three different things, three appearances: a measured zero is a mark on the baseline; nothing to measure is a dash; not yet recorded is a marked space with the reason in the tooltip. The line stops at the last known point and never drops to zero for lack of data. A gap in the middle breaks the line.

## Period in progress

- Marked in the chart and in the text. A full month's revenue with cost up to today gives too high a profit: say so next to the profit, or compare up to the same date.
- Projection only with a method the client approved, dashed and named.
- A metric that summarizes the year says up to when it counts.

## Block states

| State | What shows |
|---|---|
| Loading | Skeleton with the final shape and height, on the same grid |
| Updating | The previous data stays; only after a noticeable time, a discreet signal |
| Denied or failed | In the block, with the reason and retry; the other blocks carry on |
| Stale | The last data with its time; never trade good data for empty |
| Truly empty | The reason and what to do to get data |
| Empty because of the filter | See `filters-and-interaction.md` |
| No permission for a part | The page is built only with what the person sees, with no padlock or hole |

All states take up the same box: switching from one to another does not move the neighbor.
