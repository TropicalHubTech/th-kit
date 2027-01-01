# Anatomy: where the chat lives and what each part does

Read when deciding whether something is a chat and where it goes, and when building the conversation list, header, and transcript. The composer is in `composer.md`; the answer, the agent's work, and the proposal, in `answers-and-tools.md`; color, type, and motion, in `chat-visual-direction.md`. Applies to conversations with an agent; anything marked "between people" serves chat without AI.

## 1. Chat or another interface

Conversation costs typing, reading, and guessing what to ask. It only wins when the path is not known in advance.

| The person wants to | Interface |
|---|---|
| Perform a known action on a record (approve, assign, change status) | Button or menu on the record itself |
| Fill in fields the system already knows | Form, with the agent filling it in if that helps |
| Adjust a record while looking at the list | Side panel or inline editing |
| View, compare, filter many records | Table or cards |
| Ask, investigate, gather data from several places, write, a multi-step job where the next step depends on the previous one | Chat |

- **Nothing exists only in chat.** What the agent does also has a path through the screen: the connection to the model drops, and finding a button is faster than writing.
- **The entry point is born where the work is:** a button on the record opens the chat with that record already in context.
- **One agent as the default door.** Several assistants scattered around with different names and places cause confusion. Talking directly to a specialist, who is speaking, and handoffs between agents: `teaching-and-work-agents.md`.
- **A conversation that needs a field becomes a field:** when the agent needs a date, a person, or a choice among a few options, it shows the app's picker in the transcript itself instead of asking the person to type.

## 2. Page and side panel, the same conversation

- **Page** for long work and for finding old conversations. **Side panel** to use the agent without leaving what you are doing.
- **It is the same component and the same conversation.** Switching keeps draft, attachments, read position, and the response in progress; nothing restarts. The page has its own address per conversation, and the panel remembers open or closed, width, and conversation across navigation and reload.
- **Panel:** 400 px initial width, resizable from 360 to 640 px (`th-ui-screens/references/drag-and-select.md`), width saved per person. From a window of about 1200 px it pushes the content so nothing stays hidden behind it; below that it becomes a sheet on top; on mobile, full screen.
- **No fixed conversation list in the panel:** a history button in the header opens the list in place of the transcript and goes back. Two columns do not fit in 400 px.
- **Opening and closing has a visible button and a declared shortcut** that does not collide with the browser; Esc closes the panel when there is no menu and no response to stop (Esc order in `composer.md`), and focus returns to the trigger.

## 3. Visible, removable context

- **Everything the agent receives about the screen appears** as a chip inside the composer box, above the text: type icon, record name, and a remove button. Hidden context makes the answer look like guesswork, or leaks what the person did not want to send.
- **The chip for the current screen is added automatically** and follows navigation, applying to the next message. One the person attached by hand stays until they remove it. Once the automatic one is removed, it does not come back on that page.
- **The sent message keeps the chips** it went with: whoever rereads it knows what was asked about. A chip leads to the record; a record the person can no longer see shows that, without the name.
- **More than 3 chips become one** with the count, which opens the list.

## 4. Conversation list

Width, tokens, and alignment come from the `th-sidebar` skill.

- **Order:** pinned, then by recency in groups (today, yesterday, last 7 days, last 30, by month). Three solutions were compared: grouped recency with pins, folders or projects, and conversation tied to a record. Recency is the base, because people search for a conversation by "when did I talk about that" and it requires no tidying; folders only when the person asks; and a conversation born from a record also appears on it, which is where people will look.
- **One line per conversation:** the title, and a single signal when something deviates, in this order: waiting on your decision, failed, working, unread response. No preview of the last message, no time, no avatar.
- **The title comes from the first request,** short and stating the subject, and the person renames it in place. A title that changes on its own later makes the person lose the conversation: generate it once.
- **Search at the top** looks in title and text, and opens the conversation at the matched message, highlighted.
- **Actions on hover and focus:** rename, pin, archive, delete. Delete can be undone for a few seconds.
- **New conversation** is the list's primary button, with a shortcut; in a conversation that is still empty it only focuses the composer, without creating another.

## 5. Header

One line, the height of the app bar. On the left, the agent signal and the conversation title (the agent's name, if it is new). On the right, at most four icon buttons: in the panel, history, new conversation, expand, and close; on the page, new conversation and the conversation menu.

- **Who it is:** a name and a single, constant sign that it is AI, never a name or photo that passes for a person.
- **What it reaches:** the agent signal is a button (the access button) that opens a short list, in the person's words, of what the agent reads, what it can change, and what always asks for approval. It comes from the assistant declaration (`th-core-capabilities`), never written by hand.
- **Status only on deviation:** offline, turned off, at the limit. On and normal is not shown.
- **The model name is not a title.** Model choice lives in the composer, when it exists.

## 6. Transcript

### Column and rhythm

| Measure | Page | Panel and mobile |
|---|---|---|
| Maximum column width | 46rem (736 px), centered | the panel's |
| Minimum side margin | 24 px | 16 px |
| Body text | 16 px, line height 1.6 | 15 px in the panel, 16 px on mobile; line height 1.55 |
| Between paragraphs and blocks of the same answer | 12 px | 12 px |
| Between the request and its answer | 24 px | 20 px |
| Between one turn and the next request | 40 px | 32 px |

- **Running text stays between 60 and 80 characters per line.** Tables and code may go past the column up to the container width; text may not.
- **The composer is as wide as the column** and sits at the bottom, with the transcript scrolling behind it over an opaque background and a short fade at the edge.
- **A short conversation starts at the top,** not stuck to the bottom: the reader starts from the top, and the answer grows downward without pushing what is already there.

### Bubble and unboxed text

Compared: bubbles on both sides (messengers), everything in rows with avatar and name (team channels), and a bubble only on the request with an unboxed answer (assistants). With an agent, the third: the answer is long, has headings, tables, and code, and a bubble squeezes and decorates it; the request is short and the bubble is the landmark the person finds while scrolling.

- **The person's request:** a discreet bubble, on the right, at most 80% of the column, a neutral tone one step above the background, no border, no shadow, not the solid brand color. Line breaks preserved. Above about 12 lines, it collapses with a see-all button.
- **The agent's answer:** unboxed text across the whole column, no bubble, no box, no background. Boxes are for things that are objects: a proposal, a tool result, a file, code.
- **Between two people:** bubbles, yours on the right, and the brand color may be the team's side when it is what says who is speaking (`client-conversation.md`). **In a group:** rows on the left, avatar and name only at the start of each group; messages from the same author within 5 minutes are joined, with 2 px between them and 16 px between groups.

### Turn, dates, and who is speaking

- **A turn** is the request and everything the agent did until it finished: work, text, cards. The actions (copy, regenerate, rate) appear once per turn, at the end.
- **No repeated avatar or name in a two-party conversation:** position and shape already say who spoke. With more than one participant or more than one agent, avatar and name at the start of each group. Each message carries a screen-reader-only label with the speaker's name.
- **Several people and the agent:** it answers only when called, and what it brings respects what everyone there can see; a result built with one person's access only goes into the group after that person confirms.
- **With an agent, a day divider** when the day changes, centered and muted, and the **time** only on hover, on focus, and on tapping the message, without shifting layout, always in the person's time zone (`th-ui-screens/references/formatting-data.md`). **With a client or coworker,** day and time together at the start of each group, instead of the divider.
- **Conversation events** (agent switched, context summarized, stopped by the person) are a muted line in the transcript, at the point where they happened.

### Between people only

- **Who is typing** is a line in the reserved space above the composer, without pushing the list.
- **Read** appears once, on the last read message, never on all of them; unread messages start at a divider.
- **Quote reply** shows the excerpt above the reply and leads to the original. An edited message carries the edited mark; a deleted one leaves its place saying it was deleted.

### What does not go in

A card around the conversation, lines between messages, alternating backgrounds, gradients, glow, or an AI icon on every answer, repeated badges, an "a IA pode errar" (the AI can make mistakes) notice under every answer (one small one next to the composer is enough), an action bar visible on all old messages, a time on all of them.
