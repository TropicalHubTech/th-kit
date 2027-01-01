# Metrics

## Anatomy

From top to bottom, with the same left alignment:

1. **Label:** the name the person uses, 13 to 14 px, legible secondary color. No letter-spaced capitals.
2. **Value:** 28 to 36 px on ordinary ones, 40 to 56 px on the main one, heavy weight or the brand's title font, fixed-width figures (`tabular-nums`), line height near 1. A ratio of at least 2 to 1 over the label; below that the number does not stand out.
3. **Context:** one line, 13 px. The comparison, the share of the whole, or the target. Only one of the three, the one that changes the decision.
4. **Small shape, when it helps:** sparkline, proportion bar, or meter, at the card's width.

Unit and symbol smaller or lighter than the figures, without wrapping. All cards in the row have the same four lines reserved: a card without context does not raise the base of the others.

## How many

3 to 5 in the band. A sixth indicates there are two questions on the page. A metric that is simple math on another (profit and margin) goes with it, as context, unless people track it by name.

## Show the relationship

When the numbers form a calculation, the screen shows the calculation: revenue splits into cost and profit. A single bar with the parts, or the metrics in the order of the calculation, is worth more than four equal boxes.

## Value

- Round to decide: compact in the metric, exact in the tooltip and table. Same precision across the row.
- Compact only from the order of magnitude at which the exact value gets in the way; a small value shows in full.
- Negative with sign and alert color. A true zero is "0"; unknown is "sem registro" (no record), never zero.
- Percentage with at most one decimal place. A ratio that goes over 100% is not capped at 100.
- Formats: `formatting-data.md` of `th-ui-screens`.

## Comparison

- Says against what, in a few words: previous month, same period last year, contracted, registered target.
- **Compare only like with like:** a period in progress against the same days of the previous one, or do not compare.
- A change carries sign, arrow, and color; the color follows what is good for that metric, and a cost that goes up is not green. With no known good direction, it stays neutral.
- A zero or nonexistent base does not become a percentage: show the absolute difference or nothing.
- With no history, the context line carries another truth (share of the whole, since when it has been measured), never an empty change.

## Sparkline

Shows the shape, not values: no axis, grid, or tooltip, with the last point marked. Only with five points or more. With fewer, the card uses a proportion bar or nothing.

## Limit meter

- Horizontal bar with the limit marked. Went over: the excess shows in the overrun color and the scale grows to fit it, with the limit still visible.
- Bands (safe, close, over) are a business rule: use the product's and say where they start.
- Text of consumption and total next to the bar. The bar alone does not inform.
- No needle gauge or speedometer: they spend area on one number.
