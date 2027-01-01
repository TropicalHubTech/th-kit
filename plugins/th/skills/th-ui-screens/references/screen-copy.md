Read this when writing, reviewing, or translating any word the person reads on screen (button, label, error, empty screen, confirmation, notice, system email) and when deciding capitalization, quotation marks, dashes, and spaces. The text itself is written in Brazilian Portuguese (pt-BR) with correct accents. Number, money, and date formats: `formatting-data.md`.

# Screen copy: words, capitalization, and typography in pt-BR

Screen text is usually written last, by whoever wrote the code, with the code's words. The person reads `Erro`, `Inválido`, `Enviar`, `Sim` and does not know what is going to happen. Every sentence on screen says what happens, in the words of the people who use it, before they need to ask.

## Where the text lives

- **One messages module per app** holds all screen text. A component calls the message by key; it never writes a sentence in JSX mixed with a variable.
- **The server returns a code, the screen chooses the text.** An API error carries code and field (see `forms-and-dialogs.md`); the text the person reads is never `error.message`, an exception name, an HTTP status, or raw server text.
- **Each message is a whole sentence with placeholders** (name, number, date), never concatenated pieces: word order and agreement change with the data. A count that changes the sentence (one or many) uses the plural from `formatting-data.md`, and agreement applies to every word in the sentence (noun, adjective, participle), never `(s)` or `(a)`.
- **Project glossary** (`docs/glossary.md`, when it exists): each concept has a single name, the same on screen, in email, in help, and in documentation. A new name for a business term goes in there before it goes on screen.

## What each text contains

| Moment | The text contains | Reference size |
|---|---|---|
| Button, link, menu item, tab | The verb and the object. A link says the destination. `Cancelar`, `Fechar`, `Voltar`, and `Avançar` (cancel, close, back, next) need no object | 1 to 4 words, up to about 28 characters |
| Field error | What is missing or the expected format, with the way out; never the word `inválido` ("invalid") or the field name repeated | 1 sentence |
| Action error | What did not happen (and with what), the reason when it helps, what to do now. The code goes on a discreet second line, for support | up to 2 sentences, about 160 characters |
| Truly empty | What the screen is for, why it is worth having the first item, and the action that creates it, inside the empty screen itself | title up to 6 words, 1 to 2 sentences |
| Search or filter with no results | What did not match, in quotes, and the way out (clear the filter) | title and 1 sentence |
| Destructive confirmation | A title that names the action and the object, a body that says what goes with it and for whom, and whether it can be undone; the button repeats the title's verb | title up to 10 words |
| Undoable action | No dialog: do it, and a notice with `Desfazer` (undo) for 5 to 8 seconds | notice up to 10 words |
| Completion notice | The object first, then the verb in the past tense and, if it fits, where | 1 short sentence |
| Waiting | What is happening and how much is done, with a real number; without a number, only what is happening | 1 line |
| Placeholder | A realistic example of the format, never an instruction or a repeat of the label | 1 line |

The sizes are a reference: pt-BR takes 20 to 30% more room than English, so the button and the column must handle the longer text without clipping. A sentence over about 20 words becomes two.

## Style

- **The button is what happens on click.** Verb in the infinitive (`Salvar`, `Criar tarefa`, `Convidar pessoas`), never the imperative, and the same mood across the whole app. Forbidden as a standalone label: `OK`, `Sim`, `Não`, `Enviar`, `Confirmar`, `Prosseguir`, `Aceitar`, `Clique aqui`, `Saiba mais` with no destination. In a dialog, the confirming button repeats the title's verb: question and answer read as one sentence.
- **Never `Tem certeza?` ("Are you sure?").** It asks for doubt and informs nothing. Ask the real question, say what is lost and whether it can be recovered. Confirm only what is destructive and permanent; the rest gets undo. A confirmation for something the person does twenty times a day becomes noise they learn to skip.
- **An error says what happened and the way out, without blaming.** Forbidden: `Algo deu errado`, `Erro`, `Erro inesperado` on their own, `Inválido`, `Ops`, jokes, exclamation marks, a code or `error.message` as the message, and verbs that put the fault on the person (`você esqueceu`, `você deve`, `ilegal`, `errado`). Say what is needed. When the failure is not the field's (network, session, service down), say what the person can do now.
- **Empty points forward.** Forbidden: `Nenhum dado`, `Nada aqui`, a blank panel. The action and the drawn piece are in `visual-finish.md`.
- **A notice says what was done to what.** Forbidden: `Sucesso!`, `Pronto`, `Operação concluída`, `Salvo com sucesso`: the person goes on checking whether it worked. It may add `Desfazer` when undo is possible. The text of a notice that disappears on its own is never the only source of necessary information.
- **Verbs with their own meaning, across the whole app:** `excluir` is permanent; `remover` takes something out of a container that still exists; `arquivar` hides it and it can come back; `cancelar` gives up on what is in progress; `fechar` leaves a window without touching data. `Entrar` and `Sair` for the account, never `logar` or `login` as a verb. `E-mail` with a hyphen, everywhere.
- **Voice:** `você` for the person, `a gente` and `nós` sparingly and only for the product. Call whoever uses it `pessoa` or by their role, never `usuário` on screen. No gender inflection the screen cannot know: no `bem-vindo(a)`, `o(a)`; rewrite the sentence neutrally.
- **Start with what matters.** The first two or three words of the line carry the meaning, because people scanning a list or menu read the start. Cut filler openings (`por favor`, `note que`, `infelizmente`, `é possível`). `Por favor` does not exist in a control; in a flow, at most one, when asking a real favor.
- **A verb that does not depend on the device:** `selecionar`, `escolher`, or the object's name; `clicar` and `tocar` only when the instruction exists on a single device.
- **Numbers are digits** (`3 convites pendentes`). `Um` is spelled out when it is an article or part of a fixed expression. Whenever the sentence changes with the quantity, it is a message with a plural (`formatting-data.md`). An ordinal uses the indicator that agrees with the gender (1º, 2ª), never the degree sign or a superscript letter.
- **At most one exclamation mark per screen, only on success.** Never on an error, a risk warning, or anything destructive.
- **Tone changes with the moment, voice does not.** Success, brief and warm; routine, neutral; waiting, honest about progress and time; error, calm and specific, with `desculpe` (sorry) only when the failure is ours; destructive, serious and exact, naming the object; first use, encouraging, one idea per screen.
- **A foreign word** only when it is the name the team and the client already use (`Backup`, `PDF`, `link`); the rest in Portuguese.
- **Internal terms never appear:** table names, field names, technical role names, service names, and identifiers are not screen text.
- **Literal, no slogans.** Title and description say what the thing is or does. Forbidden in the product interface: catchphrases, cute titles, and the construction that denies one thing only to assert another.
- **A showcase number only with a source.** Client counts, percentage gains, ratings, and testimonials are real data that someone on the project has confirmed; without that, show the product itself. Never invent one to fill the layout.
- **Neighboring data is separated by layout, not by a character.** No joining information with a middle dot, vertical bar, or dash: use space, a column, or its own line. The breadcrumb separator and the signs that are part of a format (date, range, path) stay.
- **Monospace font only for machine text** (code, command, identifier), never in a label, date, menu option, or highlighted number.
- **Legal, brand, and contract text** has its own wording: flag it, do not rewrite it.

## Capitalization

A single convention for all interface text: **only the first word capitalized** (sentence case), in buttons, titles, headers, tabs, menus, labels, columns, placeholders, options, and hints.

- **These keep their own case:** proper names of people, companies, products, and features treated as names; acronyms (PDF, CPF, CNPJ, CEP, ID, API); brand names with their own casing. The project lists the product names in the glossary so nobody lowercases them by mistake.
- **In pt-BR these stay lowercase,** even in the middle of a label: days of the week, months, language names, and nationality adjectives. Capitalized only at the start of the sentence or label.
- **Punctuation follows the casing:** button, tab, title, label, and column without a final period; a full sentence (notice, error, description, empty-state body) with a period.
- **All caps only when the project's brand uses it,** and only on small meta text (tag). An eyebrow above every title is decoration: remove it. When it exists, it is done in CSS (`text-transform: uppercase`, with letter spacing), with the text written in sentence case and `lang="pt-BR"` on the page so accents are preserved. Never `capitalize` (it capitalizes every word, even `de` and `da`), never text typed in all caps.
- **Accents are mandatory** on every screen, including placeholder, aria-label, and email. Text without accents is a defect.
- **A full sentence used as a label** follows the same sentence case. Content the person typed, legal text, identifiers, and logs are not altered.

## Typography in pt-BR

Type the right character directly into the messages module (UTF-8), once. Do not rely on a runtime normalizer, and never rewrite what the person types.

| Mark | Character | Rule |
|---|---|---|
| Quotation marks | “ ” | Primary pair. Quotes inside quotes, ‘ ’. Never straight " or « » |
| Apostrophe | ’ (U+2019) | Always the curly one, the same sign that closes a single quote. Rare in pt-BR (d’água) |
| Range of numbers, hours, and days | 10–20, 9:00–17:30, seg.–sex. | En dash (U+2013), no spaces. With `de` and `a` ("from" and "to") written out, no dash |
| Minus sign | −12 | U+2212 only in a number meant for reading (tile, sentence, title), which has the width of the plus sign. In a table cell and in anything someone copies into a spreadsheet, keep the hyphen that `Intl` delivers |
| Ellipsis | … | One character. In progress text and truncation; never three periods |
| Multiplication | × | Between numbers and after a factor (2×, 1920×1080), never the letter x |
| Non-breaking space | U+00A0 | Between the number and the unit (10 kg, 8 h, 15 min), between R$ and the amount, between "nº" and the number, and between an abbreviated month and the day when the line could break between them. A line never breaks between a number and what it measures |
| Ordinals | º ª (U+00BA, U+00AA) | 1º, 2ª, nº 5. Never a degree sign (°) or superscript |
| Degree, minute, second | °, ′, ″ | For temperature, angle, and coordinates; ′ and ″ also for feet and inches |
| Percentage | 12,3% | No space, as pt-BR `Intl` delivers |
| Money | R$ 10 | With a non-breaking space, as `Intl` delivers |
| Arrows and symbols | → ± | The real characters, never "->" or "+/-" |

**Which rule applies where.** A message that a person copies and sends to a client, partner, or colleague (`th-client-message`) has no em dash and no Markdown. The product's own text (screen, notice, system email, help) follows this table, which uses the range en dash, the minus sign, and the empty cell mark because they are characters of their own, not sentence dashes. The em dash as a pause inside a sentence also stays out of screen text, for style: use a comma, colon, or period.

**Watch out for `Intl` in pt-BR:** currency and compact counts already come out with a non-breaking space, but units (4,4 MB) come out with a regular space. The formatting module replaces it with U+00A0, or the element gets `white-space: nowrap`.

**Global CSS, once:**
- title, caption, and dialog with `text-wrap: balance`; paragraph and list item with `text-wrap: pretty`; text being typed or counted with `text-wrap: wrap`, because balancing reflows the lines on every change;
- `hyphens: manual` on title, button, label, link, table header; `hyphens: auto` only in running text in a narrow column, with `lang="pt-BR"` and limits (words of 6 letters or more). Justified text without hyphenation creates rivers: keep it left-aligned;
- URL, hash, email, and token in user content with `overflow-wrap: anywhere`;
- `font-variant-numeric: tabular-nums` on tables, totals, clocks, counters, and progress; proportional on an isolated highlighted number and in running text, never on `body`;
- `font-synthesis: none` and load every weight and style used, because browser-invented bold and italic look ugly;
- superscript and subscript with `line-height: 0`.

**Code and data stay as they are:** code, commands, identifiers, ISO dates, phone numbers, CEP, and values in CSV get no curly quotes or typographic minus. Search and paste normalize quotes, apostrophes, en dashes, minus signs, and accents before comparing, so that "d’água" and "d'água" find the same thing.

## How to verify

- **Mechanical search of the messages module and emails:** straight quotes, `...`, ` - ` and `--` in text, `(s)` and `(a)`, "R$" glued to the number, `Erro`, `Inválido`, `Ops`, `Sucesso`, `OK`, `Tem certeza`. Each finding is fixed or justified in one line.
- **Read every screen aloud in full:** each button completes `eu quero…` ("I want to…"); each error answers "what happened?" and "what do I do?".
- **Trigger every error you can** (wrong field, no network, expired session, server rejection): none shows a code, `error.message`, or a generic sentence when the field is known.
- **Empty the data and filter until nothing is left:** both states have their own text and way out.
- **Slack test:** stretch every text by 35% (or run with long words): no button clips and no label wraps under the field.
- **Terms:** search for the glossary terms on screen, in email, and in help; the same concept with two names is a defect.
- **Screenshots:** titles without a one-word last line, numeric columns with the decimal comma aligned, no line broken between number and unit, no horizontal scrollbar from long text.
- **State what you did not verify:** text that comes from the server, email in a real client, screen reader.
- **Automated tests for rules only:** the function that chooses the text from the error code and the one that decides agreement. Never a test that compares the finished sentence.
