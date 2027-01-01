# Composer: the box where you write

Read when creating or changing the message box. Applies together with `th-ui-screens`: `states-and-keyboard.md` (busy button, focus, IME), `text-editor.md` (menus born from the text, pasting, mentions), and `drafts.md`. Everything here serves chat between people, except stop, queue, tools, and model.

## 1. Shape

A single box, with a thin border and the app's largest surface radius, as wide as the column, fixed at the bottom (in a new conversation on the page it starts in the center: `states.md`). From top to bottom, each strip only when it has content:

1. context chips and attachments;
2. the text;
3. bar: on the left, attach (and the commands menu); on the right, model choice, dictation, and the send button.

- **At most four controls in view.** The rest goes into the attach button's menu. A composer full of buttons makes the person stop to choose before writing.
- **Focus belongs to the whole box:** the border darkens and the ring appears on the box, not on a rectangle inside it. Clicking any free area of the box puts the cursor in the text.
- **The placeholder is short** and says what can be asked in that context. It carries no keyboard instructions and no warnings.
- **No AI label, glow, or gradient on the border.**
- **The box text starts on the same vertical line** as the answer text.
- **Queue, plan, and notices above the box** have its width and margin and appear with motion, without pushing it.
- On mobile the placeholder fits on one line, and a warning icon comes with a word.

## 2. Height

- Starts with one line (a box of about 96 px on the page, counting the bar; 44 px in the single-line form, with the text between the two buttons, in chat between people and on mobile).
- **Grows with the text up to 200 px or 30% of the visible height,** whichever is smaller, and then scrolls inside. Above that the person stops seeing the conversation they are replying to.
- The growth pushes the bottom of the transcript without taking the last line out of view for someone at the end, and does not move someone reading above (`answers-and-tools.md`, scrolling).
- On send, it returns to one line in the same frame.
- **The field is never disabled** because the agent is working, the connection is missing, or a send is in progress: writing is always allowed. Disabled only when the person cannot send in that conversation, and then the box gives way to a sentence with the reason.

## 3. Keyboard

| Key | Does |
|---|---|
| Enter | Sends; with the agent working, adds to the queue |
| Shift+Enter | Line break |
| Ctrl or Cmd+Enter | Sends now, even with the agent working |
| Up arrow, empty box | Edits the last sent message |
| Esc | Closes the menu; otherwise cancels the edit; otherwise, with the agent working, asks for a second Esc to stop; otherwise closes the panel |
| `/` at the start, `@` after a space | Commands menu, mention menu |

- **A single Esc never stops the agent.** It is the key that closes menus, tooltips, and dialogs, and stopping cannot be undone: minutes of work are lost. Four solutions were compared: one Esc, one Esc only with focus in the composer, stop and offer undo, and two Esc. A single one goes wrong even with the right focus; undo does not exist, because what was canceled can only be redone. **Two Esc, with focus in the composer:** the first arms (the stop button gets emphasis and a line in the reserved space says to press again) and disarms after 2 s; a held key does not count. Outside the composer, Esc does not touch the agent. The stop button acts on the first click.
- **On mobile and with any on-screen keyboard (`pointer: coarse`), Enter breaks the line and only the button sends.** There is no Shift+Enter there, and a send mid-sentence cannot be undone. `enterkeyhint` matches what the key does.
- **IME composition never sends:** ignore Enter with `isComposing` or `keyCode` 229 (dead keys and Asian keyboards confirm the syllable with Enter; in Safari the end event arrives before the key, so check both).
- With a menu open, Enter and Tab pick the item, they do not send.
- Inside a code block opened with three backticks, Enter breaks the line.
- Focus goes to the composer when the chat opens, when a new conversation starts, and after sending; on mobile, opening the chat does not raise the keyboard on its own.

## 4. Send, stop, and the queue

There are three known ways to handle someone who writes while the agent works: block sending until it finishes, inject the message right away into the work in progress, and queue it. Blocking wastes the person's time; injecting without being asked changes the course of a job because of a sentence that was the next subject. **The default is the queue, with immediate sending one gesture away.**

- **The button has one place only.** Idle: send, dimmed while the box is empty. Working and box empty: **stop**. Working with text: send (to the queue), and stop moves to a smaller button beside it, always visible.
- **The queue appears right above the box,** one line per message, in the order they will go out, with edit, remove, and **"enviar agora"** (send now). "enviar agora" goes in at the next safe point (after the current tool), without throwing away what has already been done.
- **Editing happens on the line itself:** it becomes a field in place, with save and cancel, and what is in the box is not touched. Returning the text to the box would erase or mix with what the person is already writing there. If the message goes out while it is being edited, the field stays, says it went out as it was, and offers to send the new version or discard it.
- **The queue is stored on the server,** appears in all tabs, and survives reload.
- **Stop acts immediately** (through the button, or the second Esc): the button responds in the same frame, the text already written stays, the turn is marked as interrupted by the person, and **the queue is held**. While the server is still closing the current step, the live line says it is stopping, based on server state, without the response time. Stopping does not undo what already took effect, and the turn says what did happen.
- **A held queue (after stopping, after failing, or because it never got to go out) only goes out through "enviar agora", one message at a time.** A new message, ask again, and regenerate are answered on their own and release none of them. Held messages stay in a group apart from those that will go out on their own, with a pause icon, the word that says they are held, and a labeled send button on each line; with nothing running, the group title offers to send. The title says why they are there: the person stopped, or the message was not sent, with the day and time it was written; with both origins together, each line says which. Undoing the removal of a held message brings it back held, never sends it.
- **Undo lives where the action was.** The removed line says it was removed and offers undo right there for a few seconds, at the same height, without anything changing place; the timer pauses while focus or the pointer is on the button. What the server refuses is also said on the line. What would go out on its own is pulled immediately; if there is no longer a response in progress when the person undoes, the text returns to the box, without being sent.
- **No transient notice covers the writing box:** it sits above it, at whatever height the box has with the queue, attachments, and anything else that grows there.
- **A repeated click does not duplicate:** the message id is created in the browser (`foundation-and-realtime.md`).
- **The message appears in the transcript in the same frame,** with a discreet sending indicator. Refused or offline, it stays there with the reason and the action to retry or edit; it never disappears.

## 5. Attachments and pasting

- **They come in three ways:** button, drag (the whole chat area is the target, and it announces itself during the drag), and paste. A pasted image becomes an attachment, with a thumbnail.
- **Each attachment shows its own state:** thumbnail or type, name, size, progress, and on error the reason with retry and remove. The chip's box is born at its final size.
- **Looked at before it is sent:** a click or Enter on the thumbnail opens the file large, the picture shown, video and audio ready to play, a PDF open. Esc, the close button, or a click around closes it and focus goes back to the thumbnail; the upload goes on behind and what was written stays. Removing from there only if it costs no extra rule. What cannot be shown says so by not being clickable. The kind and the address come from `useFilePreview` of `@tropicalhub/kit-upload/react`.
- **Type, size, and count** are refused at selection time, stating the limit, not after sending.
- **Sending with an upload in progress is accepted:** the message goes out when the files finish, says it is waiting, and offers to hold; changing the text also holds it. A file cut off by the network uploads again on its own and the message keeps waiting for it. An attachment refused for another reason holds the send and points out which one.
- **Very large pasted text** (above about 5,000 characters or 60 lines) becomes a text attachment with the first lines, with the action to open it and the one to paste as text. In the middle of the box it hides the request; as an attachment, request and material stay separate for the agent too, which treats it as data.
- **A pasted secret** (key, token, password, card) is flagged before it leaves, with the excerpt selected in the field so that typing already removes it, and a "send anyway" button (`"enviar mesmo assim"`). The same Enter again does not send (`states.md`).

## 6. Mentions, commands, and dictation

- Menus anchored at the character that opened them, without stealing focus, with accent-insensitive search, as in `text-editor.md`.
- **`@` brings up records and people** the writer can see; the choice becomes an atom in the text, stored by id, and enters the message context.
- **`/` brings up ready-made tasks** in the users' words, each with what it does. A command the person cannot use does not appear. Every command has a visible path, in the attach button's menu.
- **Dictation** only where the browser or app can handle it: it writes into the box, never sends on its own, and shows that it is listening.

## 7. Model and effort

Only when the person has a choice that changes what they get. Compared: a selector in the header, a selector inside the composer, and no selector. **Inside the composer bar,** because the choice applies to the message being written.

- A muted text button with the name of the current choice; the default is automatic.
- In the menu, at most three or four options described by their effect (faster, more careful), and effort in the same menu, never a second button.
- The choice is saved per conversation. An option without permission or without balance states the reason.
- An app that chooses on its own shows nothing.

## 8. Drafts and offline

- **Text, attachments already uploaded to the server, and chips are a per-conversation draft** (`drafts.md`): switching conversations, closing the panel, reloading, and changing devices lose nothing. A new conversation has its own draft.
- **What is typed before the account responds already stays on the device,** and goes to the account when it responds.
- **A draft that looks like it has a password or key stays only in the tab,** with the text exactly as typed and a discreet line saying so. It never goes to disk (`localStorage`, IndexedDB): it lives in `sessionStorage`, survives reload, no other tab or person sees it, and it disappears when the tab is closed or the account signed out. An already saved draft that starts to look like a secret has its old record deleted from the device and the server at that moment. The server stores neither the text nor a masked version of it: giving back different text is losing what the person wrote. The warning and the draft use the same detector.
- **Offline,** the box keeps accepting writing and the sent message waits in view, above the box, saying what it is waiting for. **It waits only in the tab where it was written** and goes out on its own, exactly once and in order, for at most 30 minutes. After that, or with the tab closed or reloaded, nothing goes out on its own: when that conversation is opened, it appears in the held group as not sent, with the date, to send, change, or remove. An old message that goes out without the person seeing it arrives at the wrong time, and a queue split across tabs opens the way to sending twice. What the browser says about being online only picks the words; what says whether the message went out is the server's response. There is a single notice that the app is offline, the app's; the chat only says what happens to the message. A proposal decision never enters this queue: offline, the buttons are unavailable with the reason beside them.
- A quick action tapped on screen (suggestion, a card button) does not erase what has been typed.
