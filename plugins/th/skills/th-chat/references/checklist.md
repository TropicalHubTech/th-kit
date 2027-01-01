# Checking a chat

Run it on the real app, with the scripted fake provider. Capture and look; measure whatever has a number.

## 0. First delivery and later

The first delivery is a small, complete chat. **What the product does not do yet does not appear:** no grayed-out, coming-soon, or decorative button, and no agent text promising it. Each later item comes in with its foundation.

| Part | First delivery | Later |
|---|---|---|
| Place and list | page or panel (whichever the work calls for), list by recency, new, delete | the other place, search, pin, rename, archive, share |
| Transcript | measurements, bubble and unboxed text, safe Markdown, anchored request, jump to end | answer in a side piece, numbered sources, versions |
| Composer | text, Enter and IME, stop, draft in the browser; you can write during the work and Enter waits for it to finish | queue with "enviar agora" (send now), attachments, `@` and `/`, dictation, model |
| Agent | live line of what it is doing, collapsed when done, result as a component | plan, subagents, several agents with direct conversation |
| Effect | proposal card on every action with an effect (without a card, the agent does not act) | adjust on the card, batch, apply directly with undo |
| States | loading, offline, no model, limit, mid-way failure, stopped | long-conversation summary, someone else's conversation, handoff to a person |
| Foundation | idempotent send, turn on the server, stop, reload shows what already went out | live resume of the text, draft in the account, multiple tabs |
| Access | keyboard, focus, separate announcement, mobile | shortcuts, long-press actions |
| Other | visible context when the agent receives it, visuals in both themes | teaching, rating, virtualization |

- What already exists in the app moves up to the first delivery: if a request through chat starts a run, its live card is mandatory; if there are two agents with direct conversation, who is speaking is too.
- The list of cases and measurements below applies to what the delivery has; note the rest as out of scope.

## 1. Cases to capture

Each one on the page, in the panel, and at 375 px; those marked * also in the dark theme.

- new conversation with real suggestions *; short conversation; long conversation with heading, list, code, and table *
- two agents in the same conversation with the handoff; offer to keep a rule and the list of what was learned; run card running, finished, and without permission
- request sent (anchored at the top); answer mid-streaming; user scrolled up with the jump-to-end button
- tools in progress and collapsed; failed step; long work plan; question from the agent
- proposal pending *, applied, declined, outdated, without permission
- composer with several lines, chips, attachment uploading and with an error, queue with two messages, removed line with undo, held queue with and without a response in progress, `@` and `/` menus
- offline with a waiting message and with a pending proposal, earlier unsent message, alone and together with a held one, conversation that did not open, password in the text, no model, limit, mid-way failure, stopped, summarized conversation, someone else's conversation
- huge names, an address without spaces, 30 attachments, 50 conversations in the list

## 2. What to measure

- [ ] Column up to 736 px; lines of 60 to 80 characters; body at the measurements in `anatomy.md`.
- [ ] From the Enter key to the message on screen: same frame. Agent signal within 100 ms.
- [ ] During streaming: zero layout shift, zero replaced elements, height that never shrinks, scroll still for anyone not at the end.
- [ ] Composer grows up to the cap and returns to one line on send, without moving the reading position.
- [ ] Reloading mid-answer resumes; a second tab shows the same; two clicks on send and on approve produce a single effect.
- [ ] With 500 messages and 4× CPU: the targets in `foundation-and-realtime.md`.
- [ ] A single Esc does not stop the agent; a run's card and its screen show the same state at the same time.
- [ ] No control on screen without real function behind it.
- [ ] Keyboard only: write, send, stop, edit the queue, decide a proposal, switch conversations, close.
- [ ] Screen reader: nothing read letter by letter; answer, proposal, and error announced. Say what you did not test on a real reader and device.
- [ ] IME with dead keys and Asian composition does not send; on touch, Enter breaks the line.
- [ ] No internal name, identifier, JSON, or raw error message on screen.
- [ ] The visual check in `chat-visual-direction.md`.

## 3. Common defects

| Defect | Severity |
|---|---|
| Action with an effect without a card, or applied twice | must-fix |
| A stray Esc stopping the agent | must-fix |
| Button that does nothing, or a promise of something that does not exist | must-fix |
| Conversation and run screen with different states | must-fix |
| Rule kept without the person knowing, or that cannot be found to remove | must-fix |
| Typed input lost or altered (reload, failure, conversation switch, masked draft) | must-fix |
| Held message that goes out without the person sending it, or that looks like it will go out | must-fix |
| Duplicate send; closing the tab cancels the work | must-fix |
| The screen pulls the reader down; text jumps or flickers during streaming | must-fix |
| Enter sends in the middle of IME composition or on mobile | must-fix |
| Failure that vanishes, spins forever, or turns into an agent answer | must-fix |
| Another person's data in a chip, source, or conversation; external image loaded | must-fix |
| Screen reader reading every fragment, or nothing | must-fix |
| Internal name, JSON, or raw Markdown on screen | must-fix |
| Keyboard covering the composer; horizontal scroll on mobile | must-fix |
| Transient notice covering the composer; undo far from the action | should-fix |
| Alert mark on something that only reassures | should-fix |
| Composer locked while the agent works; no stop | should-fix |
| Work that does not say what it is doing; tool without a label | should-fix |
| Context sent without appearing | should-fix |
| Lines too long, surplus boxes and avatars, template look | should-fix |
| Actions on every message; generic suggestions | should-fix |
