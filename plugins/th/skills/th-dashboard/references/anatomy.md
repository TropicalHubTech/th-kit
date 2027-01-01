# Page anatomy

## Before designing

For each block, one line: the question, who asks it, what the person does with the answer. With no action, the block goes away or moves to the detail view.

- **Decision view** (leadership): 3 to 5 metrics, long trend, what went off plan.
- **Operations view** (who acts today): the queue of what asks for action first, with the deadline or limit in sight; the numbers come smaller.
- **Analysis:** filters and table lead; the chart responds to the slice.

Mixing the three on one page is the most common cause of a confusing panel. Three levels at most: overview, item, records.

## Order

1. **Header:** page name and period, with the period control on the right. One period applies to the whole page; a block that uses another says which.
2. **Answer:** a sentence that changes with the data and names what requires attention. Below it, in smaller text, the caveat that prevents a wrong reading and the time of the calculation.
3. **Opening piece:** the metrics and the chart that explains them, on the same surface.
4. **Where to act:** the list of what went off plan, worst first, five at most, with a way to the rest.
5. **Everything:** the full table, with search, filters, and export.

Answer, main metric, and the start of the chart fit on the first screen of an ordinary notebook (about 800 px of usable height).

## Opening piece

- A single surface: metric band on top, chart below, with no page space between them. A thin internal divider separates one metric from another.
- **The band is the legend:** the metric carries the color mark of its series, and choosing a metric highlights the series in the chart. What is chosen is visible, and undoing it is clicking again.
- The metric that answers the question takes more width and a larger size; the others split the rest evenly.

## Surface

- A panel has its own surface over the page background: card color, 1 px border or short shadow, design system radius, inner padding of 20 to 28 px. A single treatment for all panels.
- No card inside a card. Inside the panel, separation is space and thin lines.
- A wide table may sit straight on the background, because its own grid already bounds it, as long as its edges align with the panels above.
- No decorative gradient, icon in a colored circle next to each number, or a different shadow per card.

## Grid

- **Twelve columns.** Combinations: 12; 8 + 4; 6 + 6; 4 + 4 + 4. Three charts per row at most.
- **Same row, same height:** top and bottom of neighboring blocks coincide, and so does the baseline of the titles. Height comes from the grid, never from hand-tuned margins.
- Equal space between blocks in both directions. All left and right edges of the page fall on the same two verticals.
- Chart height: 280 to 340 px on the main one, 160 to 200 px on the secondary, 32 to 48 px on a sparkline.

## The side block that can be empty

An empty "needs attention" list is good news and the common case: it cannot cost a third of the screen.

- **With items:** a column of 4 beside the main block, same height, the list fills from top to bottom.
- **Without items:** the column ceases to exist and the main block takes all 12; the good news is already in the answer sentence. If the person needs to know who is closest to the limit, the column stays and shows the closest ones, with the title saying so.
- **Few items:** the leftover space gets the next useful data on the same subject, never an illustration.
- Changed while the person is looking: the grid swap waits for the next visit or the end of the interaction; nothing moves under the cursor.
- An empty screen illustration is for an empty page. Inside a panel, one line of text.
