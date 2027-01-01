# Drafts: nothing the person typed gets lost

The connection drops, the tab closes, the battery dies and the browser reloads. Someone who filled out a long form or wrote a long text and lost it all no longer trusts the system. Every app we build saves what the person types as a draft, from the first version, with or without internet.

## What becomes a draft

- **Every create or edit form** and **every long text**: description, comment, reply, note.
- **Left out:** search and filter, secret fields (password, access code, key, card number, security code) and a chosen file. The file is not saved, but its name is, so the person knows what to choose again.
- **Too small to be worth it:** a one-click choice that already saves right away (checking, dragging, changing status). It does not go through drafts; it follows the optimistic change with undo rule.

## Where it is saved

- **In the browser, always:** IndexedDB, which handles large text and does not freeze the screen. Use `localStorage` only as a fallback, for small things. It saves on every short typing pause (300 to 500 ms) and also when the tab is hidden and on leaving the page (`visibilitychange` and `pagehide`). Works without internet.
- **On the server, when there is a connection:** a table of the person's own drafts, with an expiry (30 days, for example). It lets the draft follow the person to another device or browser and survive a browser cleanup. Save at intervals (every few seconds) and only what changed.
- **When both exist,** the most recent one wins.
- **The draft key:** person + form type + record (the id of the record being edited, or of the parent where it is being created). On the same account, two people never see each other's draft. On signing out, the browser draft is deleted.
- **Restricted data** (salary, contract value) may go into the person's own draft, since they already have permission to type it. It never goes into a real-time channel or a log.

## How it shows up

- **Going back to the form brings back what was there,** without asking. A discreet notice says the draft was recovered and from when, and offers to discard it.
- **A small, calm signal** near the footer states the status: saving, saved on this device, saved to the account. It is never a blinking notice.
- **Closing with a draft does not ask "are you sure?",** because nothing is lost. The list or the button that opens the form shows that there is a draft there.
- **Draft of something that changed in the meantime:** if someone else edited the record after the draft, the screen shows the fields that changed and lets the person choose, field by field, without erasing either.
- **Sent and the server accepted:** the draft disappears from both places. Refused: the draft stays, and the error shows on the field.

## No connection at submit time

- **The form never empties or closes** because of a network failure. It says it is offline and will send on its own when the connection returns.
- **Resending is safe:** the record's id is born in the browser and the server treats the same id as the same submission. So the queue resends when the connection returns without creating duplicates. A project without a browser-generated id uses an idempotency key per submission.
- **The queue of pending submissions** stays in the browser, is visible to the person and survives a page reload. If the server refuses when it returns, the item becomes a draft with the error on the field, and never disappears.

## Base, not screen by screen

Drafts are a recurring capability. They are born as a base (`th-core-capabilities`): a local store, a table and a route for the person's own drafts, and a form hook that connects a form to the base with one declaration (key and excluded fields). A new form gets drafts just by declaring that.

## Verification

- Fill out a large form, turn off the network (DevTools, offline), reload the page and go back: everything is there.
- Still offline, submit: the form stays, says it will send on its own, and when the network is back it sends only once.
- Open the same draft in another browser of the same person, online: it shows up. With another account, it does not.
- Submit successfully and check that the draft disappeared from both sides.

A form that loses what was typed because of a network failure, reload or close is **must-fix**. A form without drafts is **should-fix**.
