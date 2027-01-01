## Where the form lives: decide before you draw

Creating and editing are the moments when people look at the screen the most. Before drawing any form, even a one-field form, decide where it lives and state the reason in your report.

| Situation | Place |
|---|---|
| Create or edit something short from a button on the page (header, empty screen, menu): one to three simple fields, or a confirmation | **Dialog**, with the page intact behind it |
| Create or edit with four fields or more, a list of choices, repeating blocks, or while looking at what is behind | **Side panel** (sheet), with the list in view beside it |
| Add one more item to a series that is already in view (task row, checklist item, option of a field) | **In place**, exactly where the new item will be and shaped like its siblings |
| Change a text that is already on screen (name, title) | **Inline editing**, in the same position, font, and height, with nothing moving |
| Long, with steps or with a large consequence | **Its own page**, in a centered column with steps |

A dialog and a panel come with frame, title, focus, and exit built in: when in doubt between keeping it in place and using one of the two, use one of the two. Between them, the short one is a dialog and the one that breathes better vertically is a panel. Creating and editing the same kind of record open in the same place, on every screen.

**The side panel:** it enters from the right, with full height and width set by the content (28 to 40 rem), fixed header and footer, and only the body scrolling. Nothing behind it changes width. It slides on entry and exit, 200 to 280 ms. Focus is trapped, Esc closes it, and focus returns to the button that opened it. On phones it is a full-height sheet. Leaving with something typed either asks or saves the draft, never loses it silently. The same primitive serves the detail view of a record.

**A dialog or panel never opens another one on top.** The second step becomes a step inside the same one, inline editing, or its own page. The question about discarding what was typed appears inside the dialog or panel itself.

**What every form has, wherever it lives:**
- a title with the verb and what is being created, a visible label on each field (the placeholder is an example, never a label), and buttons in view to confirm and to give up; Enter and Esc are shortcuts, never the only way out;
- one short sentence when a first-time creator would not know what the thing is for;
- focus on the first field, Esc that gives up and returns focus to the button that opened it, and the new record highlighted where it landed.

**Outside a dialog, take more care,** because nothing around the form holds it:
- **never a lone field on the page.** It sits inside a block with its own background or outline, aligned to the content columns, with reading width and equal inner padding on all four sides;
- **it is never the only thing on the screen.** If opening the form erases the empty screen and leaves one field at the top with the rest blank, the right place was a dialog, with the empty screen behind it;
- alone on its own page, it sits in a centered column, with title and context, not glued to the top;
- in the middle of a series, it is born with the same height, margin, and columns as its siblings, and what surrounds it makes room with animation.

**Check:** capture the open form with the screen empty and with the screen full, at 1440, 768, and 390 px. Cover the cursor and ask: can you tell what is being created, where it will go, and how to confirm? Does it look like part of the screen or like something that fell into it? When creating or reviewing an app, list every form, open them one by one, and fill in the case table with the place and the verdict. A lone field, with no title, no label, or no button, is **must-fix**.

## Dialogs and modals: wide, airy, and uncramped

A dialog with a form shipped narrow and with fields glued together (28 rem wide, three rows of fields and a list of roles touching each other, inner scroll right at the start). In every project, when creating or reviewing a dialog, sheet, or modal:

- **Width set by the content, not a single default.** Named sizes on the primitive (`sm` ~ 26 rem for confirmation, `md` ~ 36 rem for a short form, `lg` ~ 46 rem for a form with two columns or a list of choices, `viewer` for a file). A form with more than three fields or with a list of options never uses the smallest one. Fields sit side by side only when each gets at least ~16 rem; if they do not fit, stack them. On phones it remains a bottom sheet at full width.
- **Real breathing room:** inner dialog padding of at least `--space-6` (24 px) on the sides and top, `--space-4` between fields, `--space-6` between groups of fields, `--space-3` between items in a list of choices, and the label `--space-2` from its control. Helper and error messages stay inside the field's reserved strip (form rule), without touching the next label. Title, body, and footer are separated by space or a soft line, never glued together.
- **Height, and a header that never disappears:** the primitive gives the modal three parts, header (title and close button), body, and footer, and **only the body scrolls**. Header and footer are always in view in any modal, sheet, or panel, of any size, with a shadow or soft line on the edge when content is passing underneath. The scrollbar starts below the header, never beside it. The body scrolls only when it exceeds ~85% of the screen height; a form that scrolls within its first fields must get wider, use two columns, or become steps. A title that leaves the screen on scroll is **must-fix**.
- **Screenshot check:** open each dialog at 1440, 768, and 375 px, with an error on one field, and look only at spacing: is any label, field, hint, option, or button less than 12 px from its neighbor in another group? Does the width look like a "balloon"? Redo it. A cramped dialog is **should-fix** (must-fix if it appears in the main flow). The designer briefing repeats this section.

## Forms: real-time validation, per-field errors, no layout shift

This applies to every form on every screen, in any project. The error appears next to the field that failed, right away, and is never a single notice at the top or bottom of the form listing "what might be wrong".

- **Real-time validation, field by field.** Each field validates while the person types or on leaving it (`blur`), with the same rules as the server (the server remains the authority and returns a per-field error when only it knows the rule). Do not wait for submit to warn. Do not show an error on a field the person has not touched yet, and do not shout while they are still typing something that only needs to be finished (validate on leaving, then on every keystroke while the field is invalid). A rule the server decides (e.g. common password, CPF already registered) must have the same check in the browser whenever possible, otherwise the indicator stays stuck on "neutral" and never confirms anything.
- **Own component for the field error message** (`Field.Error`, inside `Field.Root`), in the `Name.Root` pattern: it appears **below the field**, with a soft animation (150 to 250 ms, `ease-out`, fade and a shift of a few pixels), disappears the same way when the field becomes valid, has an `id` tied to the field by `aria-describedby`, `aria-invalid` on the control and `aria-live="polite"`, respects `prefers-reduced-motion`, and uses a Huge Icons icon with text (never color alone).
- **The message MUST NOT move anything.** No field, label, button, or block may move, grow, or misalign when an error appears or disappears. The case that matters: two fields side by side, the left one with an error and the right one without; both must stay on the same row and at the same height. That is why the message space is **permanently reserved** below each field (the field's height already includes the error strip; the message enters that strip with opacity and offset, never pushing the content after it). Short, one-line message; on a narrow screen, the reserved strip holds the wrapped text without pushing anything. Verify with screenshots: a field alone, two fields side by side with an error on only one, a 320 px phone, the longest message.
- **Useful placeholder on every field:** no field goes without a placeholder, and the placeholder never repeats the label or says something empty (`Digite aqui`, `Nome`). It is a **realistic example of the expected format**, in the language of the screen: `000.000.000-00` only helps if it shows the format; better still, a human example (`Ex.: Maria da Silva Souza`, `nome@clinica.com.br`, `(11) 91234-5678`, `Mínimo de 10 caracteres`). A rule hint (minimum length, what is not allowed) goes in the placeholder only when it fits on one line; the rest goes in helper text or in the list of rules. A placeholder **does not replace a label** (the label is always visible and tied to the field), has readable contrast (lighter than typed text, but within the accessibility minimum), and disappears on typing. A password field with show/hide and a code field follow the same rule (`6 dígitos`). Review (PR, designer): a field with no placeholder or with a generic one is **should-fix**.
- **Validate while typing, not only on leaving:** a field with a known format (CPF, CNPJ, email, phone, CEP, date, password) shows the error **as the person types**, as soon as the value reaches its full length or can no longer be valid (a CPF with 11 digits and a wrong check digit fails the moment the 11th digit is typed; an email without `@` or a valid domain fails when the person stops typing, with a short delay of about 400 ms; an impossible date fails on completion). Never leave a format error to surface only on clicking `Continuar`. What requires a server lookup (already registered, availability) waits for the step advance, with loading on the button, unless the lookup is safe against enumeration and rate limited; never query the server with personal data (CPF, email) on every keystroke.
- **The hint disappears when the error appears:** the helper text below the field (`Use um e-mail que você acessa sempre`) leaves when the error message of the same field appears, so hint and error are not stacked, and returns when the error goes away. Only on fields where it makes sense: if the hint carries the rule the error explains (e.g. minimum password length), keep it; if it is a generic reminder, hide it. This lives in the field primitive (Field), with the same reserved height, without moving the layout.
- **Never a generic message when you can say what is wrong:** `Confira os dados informados e tente de novo` and the like must not appear if the server or the validation knows which field and which problem. Every server validation error (422) is **mapped to the right field**, with specific text and the way out (`Esse e-mail não parece válido. Confira se não há vírgula ou espaço sobrando.`), and the browser validation uses the **same rule** as the server (single source) so the error appears before submitting. The generic alert is only for failures that truly belong to no field (network, session, service down), and even then it says what the person can do. Review (PR, designer): a generic message where the field is known is **should-fix**; browser validation looser than the server's is **should-fix**.
- **Errors that do not belong to a field** (network down, account locked, session expired) stay in their own alert, outside the field list, and also without pushing the form.
- **A large form does not scroll: split it into steps.** Past about five or six fields, or past the height of a phone screen, it becomes short steps with a progress indicator. Each step validates its fields before advancing, the `Voltar` (back) button does not lose what was typed, and focus goes to the first field or error of the new step.
- **Test and verification:** rule tests only (the validation function), never of text or animation; the layout is verified by screenshot (the designer delivers the state matrix with the case "error only on the left field").

## A mask on every value field: the person thinks as little as possible

Whoever fills it in should not have to think about format. Every value field with a known shape formats itself while the person types: they type only the digits, and the field puts periods, comma, slashes, hyphens, and parentheses in the right places.

- **It applies to every value field:** money, CPF, CNPJ, phone, CEP, date, time, percentage, fractional hours, license plate, card, and large number. One primitive per type in `components/ui`, used on every screen; never a hand-built mask inside a form.
- **Money:** the thousands separator appears with each digit (typing 10000 shows 10.000). The comma separates the cents, accepts either a typed comma or period as the decimal, and stops at two places. On leaving the field, it completes the cents (10.000,00). The currency symbol stays outside the editable text, as a fixed prefix. The stored value is an integer in cents, never text or a fractional number.
- **Document and phone:** CPF becomes `000.000.000-00`, CNPJ `00.000.000/0000-00`, CEP `00000-000`, phone with area code and ninth digit when present. A field that accepts CPF or CNPJ picks the mask by the number of digits. The check digit is verified on completion (see validation while typing).
- **Typed date and time:** slashes and colons are inserted automatically (`dd/mm/aaaa`, `hh:mm`), alongside our own picker.
- **The mask never gets in the way:**
  - the cursor stays where the person was, also when deleting and editing in the middle;
  - deleting a period or a comma deletes the neighboring digit, and does not get stuck;
  - pasting a value with or without formatting (`R$ 1.234,56`, `1234.56`, `123.456.789-09`) gives the same result;
  - letters and symbols that do not fit the type are silently ignored;
  - the phone keyboard is numeric (`inputMode`);
  - the screen reader reads the formatted value.
- **Proof:** one rule test per mask, covering typing, deleting, pasting, editing in the middle, and the stored value. A value field with no mask is **should-fix**. A mask that moves the cursor or loses a digit is **must-fix**.

## Text editor: selecting never loses a piece

People who drag to select almost always overshoot the edge of the field a little. The browser stops the selection at the last point where the mouse was still inside the text, and the first or last words are left out without the person understanding why.

- **On crossing the edge,** the selection follows up to it: sideways, it goes to the end of that line; upward, to the start of the text; downward, to the end. This applies to every editor built on `contenteditable` (ProseMirror, Tiptap, Lexical, and similar), which does not do this by itself.
- **Everything else stays native:** double and triple click, Shift-click, Ctrl+A, and dragging an already selected range to move it.
- **Proof:** drag fast, in few steps, from outside the right end to past the left one, and the reverse, and check that the whole text is selected. One rule test of the function that decides how far the selection goes.

## Forms: required fields are always marked

Every required field of any form has a **visible indication next to the label**, so the person knows what they must fill in before trying to submit. How to do it is up to the agent (the most common is a red asterisk after the label, but another solution is fine if it fits the screen better), as long as:
- it is the **same pattern across the whole app**, coming from the `Field.Label` primitive (prop `required`), never drawn by hand on each screen;
- it **does not depend on color alone** (asterisk or the text `obrigatório` with `aria-hidden` on the symbol, and `required`/`aria-required` on the control; the screen reader reads `obrigatório`, "required");
- there is a **legend** when the symbol is used (`* obrigatório`) at the top of the form or step;
- the **optional** field is the unmarked case (or `opcional` in discreet text when most fields are required);
- real-time validation (section above) handles an empty required field **on leaving it**, not on screen load.
Review (PR, designer): a required field with no indication is **should-fix**.

## Reserved error strip: the designer always judges the size

Reserving space for the message prevents shifting, but the strip must not turn into a void between fields. On every new or reviewed form, the designer looks at the screenshot **without errors** and **with errors** and decides, case by case:
- **Gap between a field and the next label:** it should look like a single, deliberate rhythm. If the sum of the reserved strip and the space between fields makes the fields look loose, reduce it: a one-line strip (not two), less space between fields, or error and hint sharing the same strip. Keep a two-line strip only when the error text really wraps at narrow width.
- **Error message versus the next action:** the last error message of the form never touches the primary button. Between the error text (even wrapped onto two lines, at 320 px) and the button there is at least `--space-4` of space, verified with the error shown on the last field.
- **Measure, do not assume:** measure the visual distance between fields with and without errors, at 390 and 320 px. If the assessment concludes there is nothing to improve, leave it as is and record the verdict `ok` in the case table.

## An entry row must not be mistaken for a filter

Inline fields above a list are read as a filter. When they are meant to create a record:
- the block has a title with the verb for what it creates, its own background or outline, and a visible label on each field, not just a placeholder;
- the action sits inside the block and says what it does; a field that depends on another explains what still needs to be chosen;
- filter and search sit in another strip, with the list they filter, and only when there are records;
- after creating, the new record appears right below, highlighted for a moment, and focus returns to the first field.
If someone who has never seen the screen asks whether it filters or creates, redo it. It is **should-fix**.
