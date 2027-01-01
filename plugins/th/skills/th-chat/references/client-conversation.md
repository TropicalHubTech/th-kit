# Conversations with outside people: inbox, reply to check, and request

Read when designing the screen where the team talks with a client (Slack, WhatsApp, email, ticket, portal), the reply the agent prepares and a person sends, what goes attached, and the box where someone makes a request. The conversation with the agent itself is in the other references; the message text, which is written in Brazilian Portuguese with correct accents, in `th-client-message`.

The expensive mistake here is sending the wrong thing to the wrong person. Every design decision answers two questions: **who will read this** and **has this already gone out**.

## 1. Conversation list

- **Each row says who is asking, from where, about what, and what is needed from you.** The status is a single one, in words, with color only when it calls for action. The excerpt skips the greeting and shows the request.
- **Separate by who is asking** (client, coworker) and sort by last message. The group count is of what is waiting on the person, not the total.
- **Date and time go together,** in the list and in the conversation. A time alone reads as today.
- **The client's logo helps finding,** small, without covering the speaker's initials or photo. A coworker carries no client logo.
- **List and conversation state the same status,** through the same function in the code. A title on one side and a tag on the other with separate rules end up contradicting each other.

## 2. The conversation

- **Two sides:** whoever asks on the left, the team on the right. Side and surface say who is speaking; name and photo only come in when there are more than two people, at the start of each group.
- **Consecutive messages from the same person are joined** into a group with a single time, and the adjacent corners get smaller.
- **The header is fixed and short:** who it is, from which company, through which channel, who else sees it, and the way out to the source channel. The conversation fades under it instead of being cut off.
- **What came through the channel stays readable:** bold, indented list, code, mention, and link rendered, never with the raw markers. Long text collapses with the read-all action.
- **An image appears in the conversation,** in the space already reserved by its aspect ratio, as a file at the size it is displayed, and opens full screen. Other files are a card with type, name, and size, on the surface of whoever sent them. An image without its own name is called by its author and position.
- **A long conversation opens at the latest messages,** with a button that says how many earlier ones there are. When they are opened, the line the person was reading stays where it was.

## 3. The reply the agent prepared

Three solutions were compared: the draft inside the regular writing box, an agent card separate from the box, and a single sheet with two parts. With the first, nobody knows what came from the agent; with the second, the eyes go back and forth between two places, and a note for the team looks like part of the message. **A single sheet, right after the last message:**

1. **On top, what is for the team only,** on a different color plane: the situation, what the agent checked (collapsed, with the count), what is missing, and the button to ask for an adjustment.
2. **Below, the paper: only what goes out.** It starts with who receives it (logo, name, whether client or team), then the editable text, the attachments, and the actions.

- **No warning, question, or error goes into the paper as if it were a line of the message.** It stays in the top part or next to the buttons.
- **The send button says to whom.** Dismiss sits far from it and can be undone.
- **One primary action per situation.** If the request is work, the primary one is creating the work; if it is unknown whether the message went out, the primary one is checking the channel, and resending is secondary.
- **What the person edited is theirs:** if the agent redoes the reply, the new version is offered, never written over it.
- **With something left to check there is no ready message:** the sheet shows what is missing and takes in what the person knows.
- **A reply that will take a while can have a notice first,** editable, on the same paper, with the action to write the reply in its place. Sending the notice does not close the conversation.
- **Whoever cannot send can still read** the whole reply, with the reason and the button that solves it.

## 4. What goes attached

- **The attachment lives on the paper,** below the text, opens for checking, and is removed right there.
- **A message that promises a file only goes out with the file.** If permission to attach is missing, sending waits, and the screen states the missing permission, how to fix it, and the way out of sending only the text.
- **Show type, name, and size** as the recipient will see them.

## 5. The moment of sending

- **Nothing changes place on click.** The sheet keeps its height, the buttons become status in place, and the paper background does not change color because the field is read-only.
- **The draft is only deleted when the server confirms.** A failure leaves text, attachment, and focus where they were, with the reason next to the buttons and the buttons in view on mobile.
- **Three outcomes, not two:** it went out, it did not go out, and unknown. The third has its own status, title, and action, in the list and on the sheet.
- **Before sending, the server rereads the conversation:** a new message from the other side holds the send and appears to the person.
- **Enter breaks the line; Ctrl or Cmd+Enter sends.** What outside people read does not leave on a stray key.

## 6. Scrolling

- **Whoever is at the end stays at the end** when the reply arrives, the sheet grows, the checked points expand, or the text gets longer. Whoever scrolled up to read is not moved, not even by a send failure.
- **Only the person's scrolling changes that condition.** A height change also fires a scroll event: do not mistake it for someone who left the end.
- **On desktop the sheet is pinned to the bottom;** if the window is short, its text scrolls inside. **On mobile it comes after the conversation,** whole, in a single scroll; if it does not fit, the screen opens at the start of the sheet, with the last message above.
- **Keyboard focus lands between the header and the sheet,** never behind them.

## 7. Request box

Applies to asking the agent for a job, opening a ticket, or describing a demand.

- **One box and one sentence are enough to start.** Client, deadline, and type come in as choices afterward, only if the text does not say, and already filled with what was understood.
- **The box takes the material as it comes:** pasted text, image, file, link.
- **Before creating, show what was understood** in a few editable lines: title, client, what will be done.
- **Once created, the request becomes an object that can be followed:** current stage, who has it, what comes next, and where the answer will arrive. For the client, the stage in their words, with no internal names.
- **A conversation that becomes a request takes the conversation with it,** and the two screens point to each other.

## 8. Privacy

- **Who else sees the conversation is written in the header.** A direct conversation does not appear in another person's list, search, summary, or count.
- **Real conversation data does not become an example,** screenshot, test, or demo text.

## 9. Check

- [ ] Situations: looking up, ready, to be checked, no client defined, conversation only, asks for work, failed, sending, unknown whether it went out, no account, attachment without permission, notice before the reply, resolved by someone else.
- [ ] A one-line text and a forty-line one; huge names; several images; 80 messages.
- [ ] At 320, 390, 820, 1366×768, 1440, and 1920, light and dark, and mobile in landscape.
- [ ] The reply arriving with the conversation open: measure the last message and the top of the sheet before and after, at the end and with the reading position higher up.
- [ ] The send click and the failure: zero pixels of jump on click, someone reading above stays put.
- [ ] Open and close everything from the keyboard, with focus back on the trigger.
- [ ] Blurred, the capture shows the last message, the sheet, and one button.
