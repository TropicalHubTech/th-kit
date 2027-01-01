# Answers, the agent's work, and actions with effects

Read when showing the answer, scrolling, tools, long-running work, or an action that changes data. Animation and stability: `th-ui-screens` (`motion-and-transitions.md`, `render-stability.md`, `perceived-speed.md`).

## 1. Scrolling while the answer arrives

Three solutions were compared: stick to the end and follow the text, anchor the request at the top and let the answer grow downward, and never scroll. Sticking to the end makes the reader chase the text and, when it finishes, scroll up looking for the beginning. Not scrolling leaves the just-sent request out of view. **With an agent, anchor the request.**

- **On send,** the transcript scrolls once until the request is near the top (about 24 px of slack); the last turn reserves a minimum height equal to the visible area minus the request, and the answer fills that space without moving anything.
- **From then on the screen does not move on its own.** Whoever scrolls to the end starts following; scrolling up more than 24 px releases.
- **Between people** the anchor is the end: a new message only scrolls someone who is already at the end.
- **Opening a conversation** goes straight to the end, without animation, with the latest messages rendered and a button for earlier ones; with unread messages, to the unread divider; coming from search, to the matched message.
- **Jump-to-end button:** appears when the end goes out of view, centered above the composer, and says what is down there (response in progress, how many new, decision waiting). It does not cover text in the panel column and disappears on arrival.
- **Nothing above the reading position pushes the line the person is reading:** a loaded old message, an arriving image, a block that expands or collapses correct the scroll position or have their box reserved.

## 2. Text in progress

- **A signal within 100 ms** of sending: a dot or status line where the answer will appear, which turns into the text without a jump.
- **Whole words, at most one update per frame,** appended without redrawing what is already there. No decorative letter-by-letter and no delaying text that has already arrived.
- **Markdown never appears raw:** an open marker is rendered as if it were going to close; a code block is born as a block at the first backtick; an incomplete link shows only the text; a table appears whole, with a status line while it is being built, because each new row would change the column widths. A finished block is not rendered again.
- **The height does not shrink** during the answer.
- **A short or structured answer arrives whole.** Streaming is for long text from a slow model.
- No `text-wrap: balance` or `pretty` on the paragraph that is growing.

## 3. Formats

- **A closed subset:** headings (at most three levels, 18, 16, and 15 px), bold, italic, lists, quotes, code, tables, links. No HTML from the model.
- **Images and external resources do not load on their own.** An address built by the model can carry data away. Images only from the app's storage; an external link shows the domain before the click and opens in another tab.
- **Code:** a bar with the language and copy; scrolls horizontally, with the option to wrap lines; highlighting when the block closes; above about 400 px, collapses with see-all. Copy takes exactly the content, without line numbers or terminal prompt symbols.
- **Table:** scrolls inside its own box, fixed header, numbers right-aligned with `tabular-nums`, copy in spreadsheet format; above 10 rows it shows 10 and opens the rest on the side. **A list of app records is not a Markdown table:** it is the app component.
- **Dates, money, and numbers** in the format of `formatting-data.md`, including inside the agent's text (its instructions say so).

## 4. Long answers

Three solutions were compared: everything in the conversation, truncating with "see more", and moving the deliverable to a piece on the side. **The answer is not truncated:** what is hidden is not read, and the top anchor already takes care of the beginning. **A deliverable the person is going to edit, copy, or reuse** (document, message, report, spreadsheet) becomes a card that opens on the side, with versions; the conversation keeps the summary of what changed. The agent's instructions ask for the conclusion first and the length of the request.

## 5. Sources and records

- **A cited record is a clickable chip** with its name, and opens on the side without leaving the conversation. The chip shows the record's current state, live.
- **The source sits next to the sentence it supports,** as a numbered mark with the real title in the tooltip; at the end, the source count that opens the list. Never the generic label "source".
- **Only a reference the server has verified goes in** (it exists and the person can see it). An unverified source mark gives a confidence nobody gave.

## 6. Message actions

- **On the last turn they stay visible; on earlier ones they appear on hover and focus;** on touch, long press or a more button. They disappear while the answer is arriving. The strip already has reserved space.
- **Copy** copies the turn as plain text and rich format, and confirms on the button itself.
- **Regenerate, and edit and resend, create a version,** with the "1 de 2" (1 of 2) stepper in place; nothing is deleted. **Question and answer switch together:** the version belongs to the pair, with a single stepper at the end of the answer; switching the question without the answer shows a conversation that never existed. Overwriting, versions, and a new conversation were compared: a version does not lose the answer that may have been better and does not scatter conversations.
- **Regenerating never repeats or undoes what already took effect:** say so when the previous turn applied something, and the action is proposed again.
- **Rating:** positive and negative; on negative, one-tap reasons and optional text. It records the whole turn for review and says so.

## 7. The agent's work

Three solutions were compared: logging every call in view, a collapsible block with a live line, and just a spinner. A raw log buries the answer; a mute spinner looks frozen. **A collapsible block per turn.**

- **While it works,** one line says what it is doing now, in the person's words, with the action and its object, and swaps in place. From 10 s on, it shows elapsed time.
- **Steps are born collapsed** under the live line. When it finishes, the line says, in the same place and at the same height, what was done and how long it took; what the person opened stays open, and nothing collapses in front of them, because the answer would jump. Opening shows the steps, each with a status icon, and each one's result. Identical consecutive steps are merged with a count.
- **A failed step is not hidden:** the collapsed line says there was a failure.
- **Reasoning,** when the model provides a summary, stays collapsed and muted, separate from the answer.
- **Never an internal tool name, argument, or JSON.** Each tool declares its in-progress label, its done label, its icon, and its result component (`th-core-capabilities`). A tool without a declaration is a defect.
- **A result is an app component:** record chip, compact list, chart, comparison. The same component as on other screens, in the version that fits the column.
- **A question from the agent** comes with the options as buttons (2 to 5) and the way out of answering in writing; one at a time. While it waits, the conversation state is waiting on the person, and nothing pretends to be working.
- **Long work** with several steps shows the plan as a list (to do, doing, done, canceled), summarized above the composer with the real count; it continues if the person closes the chat and notifies when done.
- **Subagents** are lines inside the plan, each with what it is doing, status, and time; one or all can be stopped.
- **Work that changed something ends with a short summary:** what changed, with the chips, what was left out, and why. Shorter than the account of the steps.

## 8. Actions with effects: the proposal

Three solutions were compared: a confirmation dialog, the agent asking in text, and a card in the transcript itself. The dialog takes the conversation out of view and interrupts whoever is writing; typed consent is ambiguous and does not say about what. **A card in the transcript,** and when it goes out of view, a line above the composer says a decision is waiting and takes you to it.

The card only appears with its complete content: while the agent is still assembling the data, there is the live line, never buttons over half-filled values.

### The card contains

1. verb and object in the title, with the record chip;
2. **before and after** for only the fields that change, the old one muted and the new one highlighted; long text as a comparison;
3. what happens outside the record (who is notified, what is sent and to whom, with the text);
4. whether it can be undone;
5. three ways out: the primary button repeats the verb, **"ajustar"** (adjust), and **"recusar"** (decline).

- **"ajustar"** opens the fields in the card itself, with the same validation as the app form; what is on screen is what gets approved.
- **"recusar"** accepts an optional reason, which goes back to the agent.
- **Reassurance is a neutral line:** saying that nothing changes before approval, who approves, or that the network is missing takes no triangle and no alert color. The alert mark is only for real risk, or it stops being seen when it matters.
- **Approval is the click,** bound to the exact content shown. Text in the conversation does not approve.
- **More than one decision waiting with some out of view:** the line above the composer counts only those not on screen, says whether they are above or below, and takes you to the next one. Only the first pending one has the primary button; the others get it when their turn comes.
- **Several proposals** are a list with per-item selection and the total of what will happen; never approve all without seeing.

### After the decision

The buttons give way, in the same card and without a jump, to a status: applying, applied (who, when, and undo if it fits), declined (with the reason), adjusted and applied, expired, outdated (the record changed: shows the new before and after and asks again), failed (what was applied and what was not), no permission (who can approve). The card keeps a snapshot of what was decided, even if the record changes later. Approving twice, or in two tabs, applies once. A proposal is valid until the record changes or the declared deadline passes, whichever comes first; once expired, the button is "pedir de novo" (ask again).

### What requires approval

- **Reversible and internal** can be applied directly, with undo and a record of what changed, if the assistant declares it so.
- **The agent never does on its own** what leaves the app (message, email, publication), deletes, touches money, permission, or access, or affects many records at once.
- Which actions fall in each group is a business decision, declared in the assistant. "Não perguntar de novo" (don't ask again) only for reversible ones, visible and switchable off in the access panel.
