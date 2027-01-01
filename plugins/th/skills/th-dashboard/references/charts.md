# Charts

## Which one

| Question | Shape |
|---|---|
| How it evolved, with many points | Line, up to 4 series |
| How much it was each month, with few points | Columns |
| What each month's total is made of | Stacked columns, up to 4 parts |
| Each month's total and result | Columns with a line on top, same unit and same axis |
| Who is biggest | Horizontal bars in order, with the value at the tip |
| How much of the limit is used | Bar meter |
| Part of a whole, up to 4 parts, once | Single split bar; donut only with the total in the center |
| Many items across many months | Heat map with the value written |
| Relationship between two measures | Scatter plot |

Pie with more than four slices, radar, speedometer, 3D, and two value axes are not used. Two units are two charts aligned on the same time axis.

A series that is the math of others (profit = revenue − cost) can be shown as the space between them instead of one more line. If the user asked for the lines, they stay, with one highlighted and the others receded.

## Shape by number of points with data

| Points | Timeline |
|---|---|
| 0 | No chart: a sentence with the reason and the next step, in the same frame |
| 1 | The number and its composition, at full width; no twelve-month axis |
| 2 to 5 | Columns, only for the stretch with data and the following period as a marked space |
| 6 or more | Line or area |

- The axis covers the useful stretch: from the first point with data to today. Months without measurement before the start do not take up the screen; the text says since when it has been measured.
- A person who looks at the whole year and needs to see the missing months gets all twelve, with future ones in a faded shade and labeled.
- The change of shape comes from the data, in the same component and the same frame, and legend, color, tooltip, and table do not change.

## Axis and grid

- Columns, bars, and areas start at zero. A line may start at another value only when the small variation is the question, with the start of the axis written.
- 3 to 5 ticks at round values, 12 px text, on the left; the unit compact and only once. The scale has 5 to 10% headroom above the largest value.
- Only horizontal lines, 1 px, almost invisible; the zero line a bit stronger. No frame or vertical line, except that of the point under the cursor.
- Time labels are never tilted: skip labels until they fit.

## Marks

- Line of 2 to 2.5 px, rounded ends, straight segments or a monotone curve that does not overshoot the value. Points only on the last one, the chosen one, when there are few, and on every value isolated between two gaps, which cannot be seen without the point.
- Area: fill in the series color, from 12 to 18% at the top to zero at the base, only on the highlighted series. Two overlapping areas turn to mud.
- Column: width of 45 to 65% of the period's space, 56 px at most, 4 px corner only at the value end, 2 px gap between stacked parts.
- Period in progress: the same color with hatching, outline, or a dashed stretch, and the word that identifies it.
- Reference (contracted, target, average): thin dashed line with the name at the end, only one.

## Color

- **Category:** distinct hues in a fixed order; the same series has the same color on every page, in the card, table, and tooltip. Removing a series does not repaint the others.
- **Intensity:** a single hue, light to dark. **Two sides of a zero:** two hues with a neutral in the middle.
- **Situation:** green, amber, and red only for situation, with an icon, text, or mark. Do not use them as series.
- One highlighted series in full color and the rest receded reads better than three strong colors competing.
- The palette comes from the design system tokens. Check it with `bun scripts/check-palette.ts --surface "#fff" "#2a6fdb" "#d9741a"`, in light and in dark. The dark theme has its own steps, not the inversion.
- Text uses text color; the series color stays in the mark beside it.

## Label, legend, and tooltip

- One series: the title is enough. Up to four lines: name at the end, spread apart when they touch. When overlapping, legend at the top, in the same order as the series.
- A value written on the chart only where it matters: last, largest, the one that went over. With up to six columns, on all of them.
- **Tooltip:** one per period, with the period's name, all series in chart order, exact value aligned right, and the math when there is any. It follows the nearest point horizontally, the hit area is the whole column, and it does not cover the point or leave the screen.
- The tooltip repeats what the table has; nothing exists only on hover.

## Motion

- One entrance, up to 500 ms: the line draws itself, the column grows from the base. Reloading the data does not repeat it.
- New data moves the mark from the old value to the new one, in 200 to 300 ms, keyed by series and period. Axis and marks change together.
- With reduced motion, swap directly.

## Construction

- An own SVG primitive or a library already in the project; do not add one for one chart. The primitive takes series, period, unit, and the point in progress, and decides the shape.
- Width measured by the container, with height fixed by token; text never scales with the SVG.
- Long list (more than 2 points per pixel): downsample preserving peaks.
