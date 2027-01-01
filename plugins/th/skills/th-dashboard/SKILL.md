---
name: th-dashboard
description: How to design and build dashboards, number panels, and charts at Tropical Hub, from the metric card to the whole page. Covers page anatomy, the opening piece that joins numbers and chart, choosing the chart by question and amount of data, handling a single month, a partial period, or no data, filters that do not shift the screen, simulating combinations in dev and staging, script-checked colors, and a checklist. Use to create, redesign, polish, audit, or review a dashboard, panel, overview, control desk, report with charts, KPI, metric, number card, sparkline, line, bar, column, area, donut, heat map, or meter, in an app, artifact, or document, and when someone says the panel is ugly ("feio"), scattered ("espalhado"), misaligned ("desalinhado"), empty ("vazio"), has nothing standing out ("sem destaque"), or is generic, that the chart is ugly ("o gráfico está feio"), or that the screen jumps when filtering ("a tela pula").
---

# Dashboard (index)

A dashboard answers one question from someone who is going to act. It opens with the answer, shows the number that supports it, the evolution that explains it, and the list of where to act, in that order, as a single piece.

It applies together with `th-ui-screens` (primitives, SCSS, states, stability, table, text, and number format). A new screen or redesign goes through the `designer`, with this skill in the briefing. Document and deck: also `th-documents`.

| About to... | Read first |
|---|---|
| Decide what goes in; order, grid, heights, surface; side panel; "espalhado" (scattered), "desalinhado" (misaligned) | `references/anatomy.md` |
| Headline number, metric card, comparison, target, sparkline; "sem destaque" (nothing stands out) | `references/metrics.md` |
| Any chart: which to use, axis, color, legend, tooltip, motion; "gráfico feio" (ugly chart) | `references/charts.md` |
| A single month, period in progress, gap, zero, nothing to show, loading, denied, stale | `references/sparse-data-and-states.md` |
| Filter, period, search, drill-down click, export, address, phone, keyboard; "a tela pula" (the screen jumps) | `references/filters-and-interaction.md` |
| See the panel under any condition, in dev, test, or staging; prepare a demo or review | `references/simulating.md` with `th-simulator` |
| Deliver or review | `references/checklist.md` |

## Non-negotiables

1. **One page, one audience, one question.** A metric that changes no decision goes.
2. **The answer comes in words, before the numbers,** and changes with the data.
3. **One metric dominates.** Equal sizes for everything is the absence of a decision.
4. **Numbers and chart of the same story live on the same surface.** A loose block on the background, separated only by a thin line, reads as scattered.
5. **Side-by-side blocks have the same top and the same bottom,** with any amount of data. If one lacks content for the height, the grid changes; the hole does not stay.
6. **The chart's shape depends on how many points have data.** A line with one point is a defect.
7. **Design with little data first,** then with the full year. The first day of use is what the person sees.
8. **Nothing moves when filtering:** title, search, filters, header, and export stay where they were; the empty state takes only the body of the list.
9. **Columns start at zero,** never two value axes, never 3D, never smoothing that invents values.
10. **A period in progress is marked as such** and is never compared with a full period without saying so.
11. **Color follows the thing, not the position;** risk and overrun have their own color and a second signal.
12. **Every number has a unit, period, and comparison base, or says why it does not.** An invented comparison is worse than none.
13. **Every number leads somewhere:** to what makes it up, with the same period and filter.
14. **The chart has a table version** and can be read with the keyboard.
15. **Restricted data never reaches the browser of someone who cannot see it;** that person's page is designed, it is not the other one with holes.
16. **In dev, test, and staging the panel is simulated:** the person combines months, quantity, situation, role, and state and sees the real screen under that condition. In production, never.

## Path

1. Write down who reads, the question, and the action of each block (`anatomy.md`). What the calculation means is a business rule: do not invent a target, comparison, or limit.
2. List the real quantities: one record, few, many; one month, three, twelve; negative; long name.
3. Choose the shape of each block (`charts.md`) and what it turns into with little data (`sparse-data-and-states.md`).
4. Define the series palette and run `scripts/check-palette.ts` in light and in dark.
5. Build the simulation of the combinations (`simulating.md`) before polishing: it is what you design, capture, and approve with.
6. Design, capture the cases in `checklist.md`, and fix until they all pass.
