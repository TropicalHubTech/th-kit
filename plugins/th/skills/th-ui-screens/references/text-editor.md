Read this when you create or change a rich text editor (comment, description, note, help): slash menu, Markdown shortcuts, pasting, mentions, selection toolbar, keyboard and undo. Mouse selection that goes past the edge: "Text editor" section of `forms-and-dialogs.md`; saving drafts: `drafts.md`.

# Text editor: behavior that feels like a product, not a demo

A `contenteditable` with a toolbar glued on top fails in the details: the toolbar shows up where the mouse was released instead of where the selection is; clicking Bold drops the selection and nothing happens; the command menu slides with every letter; "##" stays written in the text; pasting brings in another program's formatting. Every floating element is born from the text (the character that opened it, the selection, the first line of the block), nothing mounts twice or touches the selection, and every conversion goes from what was there to what is there now.

## There is one format

- **The content lives in a single schema, shared by the API and the screen:** block types, marks, mention nodes and limits are declared once, and the editor (Tiptap extensions or equivalent), API validation, the read-only component and export all derive from it. A new block or mark is born in the schema and in the extension, and a test proves that both accept the same thing.
- **HTML is never stored or rendered.** What gets saved is the schema document; the editor's HTML is presentation only. Reading a document the API would not accept is a defect.
- **The editor owns the document.** Do not re-render the editable area from state on every keystroke; external state receives the document through an event (with a short delay) and the editor is reset only when the open record changes. Another person's update never erases what is being typed or moves the cursor.
- **The editor's screen copy** (command labels, hints, block names, warnings) comes from the messages module (`screen-copy.md`).

## Menus that open from the text

- **They anchor to the character that opened them** (the slash or the at sign), measured from the rectangle of the selection range itself, never from the mouse position or from the element around the selection (the whole paragraph). In an empty block, where the rectangle comes back zeroed, the editor uses the edge of the last character or the node's rectangle.
- **The menu stays where it opened.** Its x is the trigger's, and it does not follow the cursor while the person types the search. It decides once between below and above, based on the room in the scrolling container (not the window), and keeps that side while the list shrinks. At most 8 visible rows, with the next one cut off to signal scrolling; the active row scrolls into view without animation.
- **It opens only where it makes sense:** at the start of a block or after a space, never in the middle of a word, a URL or inside a code block. It closes on Esc (leaving the typed text as text), when the person leaves the trigger, after a three-character search with no results, or when the cursor moves away.
- **Focus never leaves the text.** The menu is a list the editor points to; the mouse over the menu does not steal the active row from a keyboard user (the row changes only when the pointer actually moves), and clicking the menu does not take the cursor out of the editor.

## Search ranking (command and mention menus)

- A contiguous match beats a scattered one; the start of the text or of a word beats the middle of a word; one or two letters must open a word; keywords and aliases (English name, Markdown shortcut) rank just below the title and highlight nothing; ties keep the declared order, or recency.
- **Compare ignoring accents and case** (normalization that separates the letter from the accent), so that typing without accents finds the accented word. The highlight on matched letters is a light tint, never bold that changes the width.
- With no results yet, the list says so and does not disappear.
- Every command has a label in Portuguese, an icon from the app's set, a Markdown shortcut hint when one exists, and a group. A command the person cannot use (permission) does not appear.

## Markdown shortcuts

- **Blocks** convert when the space (or the closing character) is typed at the start of the block: headings, list, numbered list, task list, quote, code block and divider. Never on paste and never inside code.
- **Marks** (bold, italic, code, strikethrough) apply when the closing character is typed, with a non-space character right inside the markers.
- **The conversion takes the marker with it:** the typed text disappears, the block changes type and the cursor keeps its position. **A Backspace right after brings back the literal characters**, so that someone who wanted to type the characters does not have to fight the editor.
- What the schema does not have does not become a shortcut. Standard keyboard shortcuts (Ctrl or Cmd B, I, K, Z, Shift Z) work and appear in the button tooltips.

## Pasting

- **Everything goes through the schema.** Pasted HTML is read by parse rules and only what the schema has survives (blocks, marks, links, valid mentions); style, class, color, font, size, script, event attributes, embedded images and the rest are discarded. Text coming from third-party document editors arrives with fake marks (a normal-weight bold wrapper around everything, empty paragraphs, repeated non-breaking spaces, leftover line breaks): normalize before accepting.
- **Paste as plain text** (Ctrl or Cmd + Shift + V) exists and ignores all formatting. Plain text with blank lines becomes paragraphs; a single break becomes a line break.
- **A lone address pasted over a selected passage becomes that passage's link.** Pasted without a selection, it goes in as a link right away, usable. If the editor resolves the address into a card and the response arrives quickly, the card replaces the address; if it arrives after the person has kept typing, it stays a link, because a card that shows up late pushes the text. Backspace right after brings back the address.
- **Pasted or dropped files and images** go through the project's file upload (the upload base, one declaration per type), with the type rule and permission checked, never embedded in the document.
- **Limit:** a paste larger than the field's limit is cut with a per-field warning, not silently accepted halfway.

## Mentions

- **A mention is an atom that reads as the name:** the cursor never goes inside it, Backspace deletes it whole, and a normal space follows it. It stores the person's **id**, never the name: someone who changes their name shows up with the new one, and someone who is deactivated stays readable.
- **The list only includes people who can see that item,** with recent people first while the search is empty; then first-name prefix, last-name prefix and letters in order. Mentioning someone who cannot see the item is not an option, and the notification to the mentioned person follows the same rule.
- A mention in a private item only sees those who take part in it.
- Link to the profile when one exists, and the chip has readable text; avatar and icon are decorative.

## Selection toolbar

- **One toolbar only, mounted once,** that appears when the mouse is released (never during the drag) or when a keyboard selection stays put for about 300 ms. It sits 8 px above the first line, centered on the selection box and clamped 8 px inside the container; it goes below if it does not fit above. While the selection changes, it slides to the new center with `translate`; it is not unmounted and does not fade out and back in on every selection change. It disappears when the selection collapses, on Esc and while typing.
- **The buttons never take the selection:** the `mousedown` on the toolbar is canceled (or the command returns focus to the editor), the mark button has `aria-pressed` read from the selection (all bold, pressed) and shows the state immediately, before the document confirms.
- **Keyboard:** `role="toolbar"`, one tab stop, arrows between buttons, Alt+F10 moves focus to the toolbar and Esc returns to the text with the selection intact. Every toolbar command also exists as a shortcut.
- **Link:** opens a field next to the toolbar, with address validation and a remove button; no dialog that steals focus from the text.

## Undo and redo

- **One action is one step.** Block conversion, inserted mention, pasted link, address card, paste and formatting a selection undo all at once; continuous typing groups by pause (about 500 ms) and a change of action type (typing, deleting, formatting) closes the group.
- **Undo restores the selection** to where it was, and the shortcut also works with focus on the toolbar.
- **Another person's update does not enter the stack of whoever is undoing,** so that Ctrl Z never undoes what someone else wrote.
- **Resetting the editor** (switching records) clears the stack: undo never brings back the previous record's content.

## Placeholder, blocks and accessibility

- **Only the empty block that has the cursor shows a hint,** and it says the block type; an empty document shows a hint on the first line even without focus. Drawn with a pseudo-element, without capturing clicks and with the cursor before it; `aria-placeholder` informs the screen reader.
- **Roles:** the editable area is `role="textbox"` with `aria-multiline` and `aria-label`; the menu is a list (`role="listbox"` with a label and `role="option"` on the rows, `aria-selected`); while it is open, the editor points to the menu (`aria-controls`) and the active row (`aria-activedescendant`), and focus does not leave the text.
- **Announcements in a polite region, once:** the number of commands when the menu opens, the block after a conversion, the person mentioned. Never per search keystroke.
- **Block drag handle,** if there is one: a single handle, on the first line of the block under the pointer, with an accessible name and a keyboard equivalent.

## Motion

- Menu and toolbar appear with a short fade (120 to 200 ms) and a shift of a few pixels; the active row change and block conversion are brief. Nothing blinks or remounts. With reduced motion, everything changes in place, without sliding, and announcements continue. The rules in `motion-and-transitions.md` and `render-stability.md` apply.

## How to verify

- **Keyboard:** type the slash and the whole search without letting go of the keyboard; Esc, arrows, Enter and Tab; open the selection toolbar from the keyboard; change the block with a Markdown shortcut and undo with one Backspace.
- **Selection:** select with a slow drag, a fast drag and the keyboard; the toolbar appears once and follows. Click Bold: the selection stays and the mark applies.
- **Pasting:** paste from a document editor, a web page, a spreadsheet and plain text; no style, color or font gets in and no fake mark wraps the whole text.
- **Mention and permission:** with two accounts, one that sees the item and one that does not; the one that does not is not offered.
- **Undo:** a sequence of typing, conversion, mention and paste undoes in coherent steps.
- **Automated tests for rules only:** the schema accepts and rejects what it should (the same suite for screen and API), search ranking and the paste rule. Never a test that compares a menu's pixel position.
