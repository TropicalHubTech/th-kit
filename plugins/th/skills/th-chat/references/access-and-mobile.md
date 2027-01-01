# Accessibility, keyboard, and mobile

Read when building the transcript, the announcement of what arrives, and the touch version. Base: `th-ui-screens/references/states-and-keyboard.md` and `responsive.md`.

## 1. Screen reader

- The transcript is `role="log"` with a name, and **`aria-live="off"`**: `log` announces by default, and text that grows inside it is read in fragments, several times.
- **A separate announcement,** `role="status"` outside the transcript, created together with the screen: says it started answering, the stage when it changes (never every step in rapid sequence), and, on finishing, the answer by finished blocks or sentences. A very long answer announces that it is ready and its beginning.
- **Proposal, question from the agent, and error** are announced when they appear, without stealing focus.
- Each message is an `article` with a hidden heading saying who is speaking, for navigation by headings. Collapsed steps are buttons with `aria-expanded`; the spinner is decorative.
- Icon buttons have a name; the source mark says the source title; the attachment says name and state.

## 2. Focus

- Sending keeps focus in the composer. Nothing that arrives (answer, card, suggestion) moves focus.
- Deciding a proposal takes focus to the status line of the same card. Removing from the queue or removing a chip takes it to the next one, otherwise to the composer.
- Regenerating, asking again, saving, or canceling an edit remove from the screen the button that had focus: focus goes to the composer. On touch, it stays where it is, so the keyboard does not come up.
- The browser's back button opens the conversation that was on screen. A conversation the person opens is a history entry; an address that only follows the screen is not.
- Opening the panel focuses the composer; closing returns focus to the trigger.
- The transcript is reachable by keyboard and scrolls with the arrows and Page Up.

## 3. Keyboard map

| Where | Keys |
|---|---|
| Composer | those in `composer.md` |
| Outside a field | the conventions in `states-and-keyboard.md` (`/` searches conversations, `?` shows the shortcuts) |
| App | one declared shortcut to open the panel and one for a new conversation, without taking the browser's |
| Conversation list | arrows, Enter opens, row menu by keyboard |
| Transcript | Tab reaches actions, chips, and cards in reading order |

## 4. Mobile

- **Full screen,** with a one-line header (back, title, menu) and the conversation list as its own screen. The device back button closes in this order: open sheet, conversation, chat.
- **On-screen keyboard:** the composer sits on top of it and the last message stays visible (`dvh`, `visualViewport`, `interactive-widget`: `responsive.md`). Only the transcript scrolls; the page behind does not (`overscroll-behavior: contain`).
- **Safe area** below the composer. Field at 16 px, otherwise iOS zooms the screen.
- 44 px targets; Enter breaks the line; attach offers camera, photos, and files through the system picker.
- A long press on a message opens the actions in a sheet, and does not prevent selecting text through the "selecionar" (select) menu.
- Tables and code scroll inside their own box; the page never scrolls sideways.
- Leaving the app does not interrupt the turn; on return, the screen resumes from where the server is.
