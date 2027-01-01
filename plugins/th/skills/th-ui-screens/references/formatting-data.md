Read this when showing any value on screen, in email, or in an export (number, money, percentage, count, hours, duration, date, relative time, list, plural, file size) and when creating or changing the formatting module. The words around the value: `screen-copy.md`.

# Formatting data: one module, `Intl`, pt-BR, and the São Paulo time zone

The database stores the exact value; the screen shows the shortest form that is still true in that place. When each screen formats its own way, the same thing appears in three forms, the plural is wrong, the date shifts a day near midnight, and the column does not align.

## One module only

- **Every displayed value goes through a formatting module** (one file per app, near `lib/`), which creates the `Intl` formatters once and reuses them. Screens, the `Time` primitive, tables, notices, emails, and reports call that module.
- **Formatting by hand is forbidden:** `toFixed`, `"R$ " + value`, `value + "%"`, `toLocaleString()` with no arguments, `slice` on an ISO date, month names written out in a list, `n > 1 ? "s" : ""`, a loose division by 1024 in a component.
- **Always with an explicit `pt-BR` locale** (and an explicit time zone). A constructor with no locale uses the server's on first paint and the browser's afterward, and the text changes form on hydration. Server and browser call the same module.
- **Creating a formatter costs far more than using it.** `toLocaleString(locale, options)` creates one on every call: the module keeps one per combination of options, never inside a loop or a row render.
- **The machine value travels with the human one:** the `Time` primitive carries the ISO instant in `datetime` and the full date in `title`; a copyable number carries the raw value. To style parts (dimmed currency symbol, smaller unit), use `formatToParts`, never split the formatted text at the comma.
- **Sorting, summing, and comparing use the raw value, never the text.** A name containing a number sorts with `Intl.Collator("pt-BR", { numeric: true })`. Search and paste normalize accents, separators, and quotes before comparing.

## The types

Outputs verified in `pt-BR` (verify again on the engine the app runs on).

| Type | How it shows | API |
|---|---|---|
| Count | 12.345; an integer never has decimals. Year, CEP, order number, and identifier are not grouped: `useGrouping: false` | `NumberFormat` |
| Compact number | 48,2 mil, 1,2 mi, 123 mil: at most 3 significant digits and 1 decimal. Never a handwritten "K" or "M", and 999,950 becomes "1 mi", not "1000 mil" | `notation: "compact"`, `roundingPriority: "lessPrecision"`, `maximumSignificantDigits: 3`, `maximumFractionDigits: 1` |
| Money | R$ 1.234,50; the currency comes from the data, not the locale; dollar outside a single-currency context shows as US$ | `style: "currency"` |
| Percentage | 12,3%; the input is a ratio (0.123), at most 1 decimal place in a highlight and a fixed number of places in a column; below 0.1% it says "<0,1%", never "0%"; progress rounds down (`roundingMode: "floor"`) | `style: "percent"` |
| Change | +8,2%, a sign on every value except zero, never "-0%"; color and arrow add to the sign, never replace it | `signDisplay: "exceptZero"` |
| Unit | 88 km/h, 4,4 MB; `Intl` knows the units | `style: "unit"` |
| Date | "20 de dez.", "20 de dezembro de 2026"; see the dates section | `DateTimeFormat` |
| Range | 14 – 20 de dez. de 2026: writes what repeats only once | `formatRange` (dates and numbers) |
| Relative | "agora", "há 2 horas", "ontem", "amanhã" | `RelativeTimeFormat`, `numeric: "auto"` |
| List | Ana, Bia e Caio (no comma before the `e`, "and"); `ou` ("or") for an alternative | `ListFormat` |
| Plural | one form per category; the number inside the sentence comes out in the same locale | `PluralRules` |
| Duration | the two largest units (2 h e 5 min), or clock form (1:24) in media and stopwatches | `DurationFormat` (see note) |
| Name order | file 9 before file 10 | `Collator` with `numeric: true` |

`Intl.DurationFormat` exists in current engines; where it is missing, the module joins the units through `style: "unit"`, and the two-largest-units rule still holds.

## By surface

The same value is written differently depending on the place. Decide by surface, not by component.

| Surface | Precision |
|---|---|
| Tile, tag, chart axis | Compact, exact value in `title` or tooltip |
| Table cell | Full value with fixed decimal places across the column; currency or unit in the header when every row repeats it |
| Detail, tooltip, confirmation | Exact, with the currency written out when two could meet |
| Sentence, notice, email | Words when they read better (an approximate value spelled out, "há 2 horas") |
| Edit field | Raw editable value; mask from `forms-and-dialogs.md` |
| API, URL, JSON, database | Machine form: decimal point, no grouping, no symbol, ISO 8601, integers in domain units |
| Spreadsheet | Decide and test: a real numeric cell, or CSV with the comma and separator that pt-BR Excel expects, in UTF-8 with a byte order mark. A spreadsheet export does not follow the API's machine form |

## Money, rates, and percentages stored as integers

- **The stored value is an integer in the domain unit** (cents, ten-thousandths, hundredths of a percentage point). Divide by a power of ten only when displaying; the divided result never goes back to be summed, compared, or saved.
- **Decimal places by currency and surface:** reais with 2 places; a rate stored with 4 places shows all 4 where the math is checked and fewer in a tile. Above what a `number` holds without error, pass a decimal string or `BigInt` to `Intl`, never `parseFloat`.
- **Never more precision than the data has.** A survey of 48 people does not show 22,917%.
- **Negative:** pt-BR `Intl` writes the sign in front (-R$ 1.234,50), and the accounting format with parentheses does not exist in this locale; if the product wants parentheses, that is an interface decision, in a single place. Never prefix "-" to already formatted text. Typographic minus sign: `screen-copy.md`.
- **Several currencies on the same screen:** show the code or the long symbol; never sum values in different currencies without converting and saying that you converted.

## Hours: minutes and hundredths of an hour

Hours are stored as **integer minutes** or as **integer hundredths of an hour**, never as a floating-point decimal hour.

- **Three forms, and each column uses only one, stated in the header:**
  - hours and minutes (`8:30`) in timesheets and totals, in tabular figures, with minutes always in two digits;
  - decimal hours (`8,50 h`) in quotes, contracts, and cost, always with 2 places, with the unit in the header or as a suffix with a non-breaking space;
  - the two largest units in a sentence (`2 h 5 min`).
  Never `8,5` and `8:30` in the same table, and never half an hour written as 8,3.
- **A total goes past 24 hours without turning into days:** `130:15`, never "5 d 10 h", because a work hour is not a calendar day.
- **Zero is zero (`0:00`, `0,00 h`); what does not exist yet is a dash.**
- **Conversion between minutes and hundredths is a business rule,** with the rounding rule from the calculation document, done in integer arithmetic in the domain package. The formatter receives the already converted integer and only presents it, never rounds on its own.
- **Balance and difference** carry a sign on every nonzero value, and color follows the sign without replacing it.
- **Hour input:** the field accepts the forms people type (decimal comma, colon, "h" between hours and minutes), normalizes on leaving, and shows how it read the value; the mask is the one in `forms-and-dialogs.md`.

## Dates and time zones

- **Two types, stored differently.** A *day* (due date, birthday, accounting period) is `YYYY-MM-DD` text, with no time and no zone, compared as text. An *instant* (time entry, message, log) is ISO in UTC, shown in the company's zone (`America/Sao_Paulo`) or the person's.
- **Never `new Date("2026-12-24")`** for a day: it becomes midnight UTC and shows up as the previous day in Brazil. To show a day, format with `timeZone: "UTC"` from `T00:00:00Z`, or use the text directly.
- **"Today" is the day in São Paulo,** taken from the zone's formatter, never from `toISOString()` (after 9 p.m. it would give tomorrow). Every clock on the page reads the same `now` function, injectable in tests.
- **Days are added by the calendar, not by 86,400,000 ms;** months are added by the calendar and, on a day that does not exist in the new month, land on the last day. Do not assume a fixed -03:00 offset in code: use the zone name, because the time rules can change.
- **First day of the week:** Brazil's civil calendar starts on Sunday, and many work apps start on Monday. The app decides once and uses the same one in every picker, schedule, report, and grouping.
- **The month is written out in a sentence** (day, `de`, month, and the year only when it is not the current one). A numeric `dd/mm/aaaa` date is allowed in a table column and in a typed field, because in Brazil the day comes first and there is no ambiguous reading; never `mm/dd`. Day of the week when it helps planning; time only when it matters, in 24-hour form (`14:32`), without forcing `hour12`.
- **Composing "when it happened":** day label (`hoje`, `ontem`, or the date), connector, and the time; the year is added when it is not the current one. The text comes from a single helper.
- **Relative time has thresholds:** "agora" up to about 45 seconds, minutes up to about 45 minutes, hours up to about 22 hours, calendar days within the week (counted in the viewer's zone, not in 24-hour blocks), then the date. Every relative time carries the exact date and time in `<time datetime>` and in `title`.
- **A relative label stays true on its own:** one timer for the whole page, which updates each label only when it would change, pauses with the tab hidden, and does not animate the swap. On a live screen, the server event brings the instant, and the screen recalculates the text.
- **A range of days includes both ends** in the count (`19 dias` between 21/12 and 8/1). An API that wants an exclusive end receives `end + 1 day`, converted at the boundary and never on the screen.
- **Someone else's time states the zone** when the reader may be in another one (meeting, deadline, time entry). With the whole company in the same zone, it stays implicit and is written once in the settings.

## Counts, plurals, and lists

- **The plural comes from `Intl.PluralRules("pt-BR")`, not from an "s".** In pt-BR zero counts as "one" (0 and 1.5 give `one`), so **zero always has its own message** (the empty one). Round numbers of a million and above give `many`, which requires `de` before the noun; test 0, 1, 2, and 1,000,000 in every count that can reach that.
- **One message per form, with the number inside** formatted by the same locale. The participle, adjective, and article in the sentence change together, and go in the same message.
- **A list of people stops at two.** `ListFormat` joins with commas and `e`; past two, show the two and the count of the rest as a plural message; never `e mais 1` ("and 1 more"): when only one would be left over, show the name.
- **Names truncate in the middle, text at the end.** File name, path, URL, email, and identifier keep the beginning, the end, and the whole extension, cut at a word boundary, measured with the element's font; a person's name, title, and sentence are cut at the end with `text-overflow: ellipsis`. The full value remains for screen readers and copying, and the tooltip shows only when there was truncation.

## File size

- **One base for the whole app, the same as the upload limit.** What is rejected can never look allowed: if the limit is 10 MB counted in 1,024, the displayed size counts in 1,024; if the limit is decimal, in 1,000. Choose once and write it in the module.
- **Labels KB, MB, GB, with 3 significant digits and at most 1 decimal;** below the first unit, `bytes` spelled out with the correct singular. The unit is attached to the number with a non-breaking space.

## Missing, zero, and tables

- **Missing is a single dash, the same across the whole app,** with an accessible name (`sem valor`, "no value"), in a calm tone. Never 0, `NaN`, `null`, `undefined`, "N/A", or an empty cell. A real zero is "0", "R$ 0,00", "0%". `value ?? 0` before formatting swaps "I don't know" for "nothing".
- **Numeric column:** right-aligned (header included), `tabular-nums`, the same number of decimal places across the column, the unit in the header. Text and dates align left. Sign, currency, and unit stay on a fixed side or in their own column; otherwise the decimal comma goes out of line.

## How to verify

- **Search the code:** `toFixed(`, `toLocaleString(` without a locale, concatenated `"R$ "`, `* 100` followed by "%", `new Date(` with date-only text, `toISOString().slice(0, 10)`, `% 24`, `/ 1024` outside the module. Each finding moves to the module or is justified.
- **Edge values in every function:** null, zero, a small negative, 999,950, 1,000,000, a value above 2^53, 23:59 and 00:01 in São Paulo, Sunday and Monday at the week boundary. Missing shows a dash, zero shows zero, nothing says "-0%", `NaN`, or "1000 mil".
- **Screen with the server in another language:** load the server-rendered page with the browser in English: no hydration warning and no text that changes after loading.
- **Tables:** each numeric column has the decimal comma on a single vertical line; reduce the width and check the middle truncation on file names.
- **Copy and export:** paste a value from the table into a spreadsheet and open an export in Excel and in Sheets in pt-BR; the numbers arrive as numbers.
- **Rule tests only, in the domain module:** today's date at 11:30 p.m. in São Paulo, a text day that does not shift, the conversion between minutes and hundredths, the hour total above 24, the plural of 0, 1, and 1,000,000. Never a test that compares a format's text with the expected text across all screens.
