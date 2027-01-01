---
name: th-weekly-canva
description: >-
  Tropical Hub rules for the weekly alignment Canva with the client: Productive is always the source of truth, update order (Productive first, Canva second), legend of the status dots and how to edit the design through the Canva connector. Use when updating, fixing or checking a client's Canva of pending items.
---

# Weekly alignment Canva

The slide text is written in Brazilian Portuguese.

## 1. Source of truth: Productive

Productive is the source of truth. The Canva is only the display window for pending items; it never decides the status, deadline or existence of a task.

- **Fixed order:** update Productive first, only then the Canva. Never the reverse.
- **Item that is in the Canva and not in Productive:** do not leave it that way. Search the project for an identical or similar task (including closed ones). If it exists, update that task. If it does not, create the task in Productive and only then keep the item in the Canva. Creating and updating tasks follows `th-productive-tasks`: duplicate search, table and user approval before creating.
- **Status or deadline mismatch between the two:** Productive wins; fix the Canva to mirror it. If the Canva is right and Productive is outdated, fix Productive first (with approval) and then the Canva.
- Before editing the Canva, read the real status of each item in Productive right then; do not trust the last reading or what is already written on the slide.

## 2. Dot legend

- Purple: with the client (Productive: Aguardando retorno cliente, Aprovação Cliente).
- Yellow: with us, in progress (Em andamento, Revisão Interna, Backlog).
- Green: finished (Completo).

Each line has only one dot, the one that matches the task's current status.

## 3. How to edit through the Canva connector

- Use the Canva connector tools (`read-design` opening a transaction, then `edit-design`). **Do not edit through the browser with keyboard and clicks**: cursor position in long text is imprecise and has already corrupted lines.
- Change the dot with `find_and_replace_text` using a unique snippet of the line (the end of the text, the dot and the date). Check that the snippet is unique first.
- Apply with `keep_open`, reread the returned text and the thumbnail (no other line changed, the layout is the same), show the user what changes and then save (`commit`), without asking permission again: when Productive has already been updated with the user's approval, the Canva only mirrors that source of truth and saving is authorized. Before saving, check the thumbnail and the returned text; if anything differs from Productive, fix it and only then save.
- Hidden slides are also part of the check.
- Title date and slide date: do not change them unless asked; tell the user if they are outdated.

## 4. When to update: after every call with the client, only with the user's ok

- **Every alignment call with the client ends with the Canva update.** After the call (and the transcript, when there is one), the agent works out what changed and **asks the user whether it may update the Canva**. Without the user's explicit ok in the conversation, nothing is edited, not even to "just keep it current".
- **The question comes with the proposal ready:** what goes in as new (what was agreed on the call and what came up or was done after it), which dots change, what comes out and what stays. A short table, for the user to approve or adjust in one go.
- **Goes into the Canva:** a new pending item born on the call, work we did since the last update that the client needs to see, an item that moved to the client or came back to us.
- **What was in progress before the call stays in the Canva**, including what ended up turning green after it: green shows the client what moved. A finished item only comes out when the user says it has served its purpose (for example, after a round in which the client has already seen it green).
- **Order:** Productive is updated first (section 1), then the Canva, and the Canva is saved without a new permission request, because the user's approval already covered the Productive update (section 3).

## 5. Always the first page

- **Page 1 is the one the client reads.** Every pending item, new or old, goes there first, with the rest of the list. A continuation on another page exists only when page 1 is truly full, and never with an important item (with the client, due this week, news after the call) off page 1.
- Order within the page: what is with the client first, then what is with us, and the green ones last.
- When updating, check the thumbnail of page 1 before the others: the title date, the content and the space left. If there is spare space on page 1 and an item on page 2, bring the item to page 1.
