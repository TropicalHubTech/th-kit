---
name: th-productive-tasks
description: >-
  Tropical Hub rules for tasks in Productive: full sweep of the day, guard against duplicate tasks, table approved by the user before creating, how to write title and description, time entries. Use when creating, suggesting or updating a task, logging hours or doing a client's tasks of the day ("faz as tasks do dia", "lança no Productive", "lançar horas").
---

## Tasks of the day in Productive

Tasks (titles, descriptions and comments) are written in Brazilian Portuguese with correct accents.

When the user asks for a client's tasks of the day ("faz as tasks do dia do <cliente>" (do the client's tasks of the day), "lança no Productive o que fizemos" (log in Productive what we did) and the like), the agent does **the full sweep and the table in the CLI**, without forgetting anything.

**1. Gather everything before proposing (a sweep, not just the code).** Look at every source for the day (or the requested period) and collect:
- GitHub: commits, PRs and issues from **all** of the client's repositories (`git log --since`, `gh pr list`).
- Gmail: what the user **sent to the client** and what the client replied (`in:sent`, with the client's domain or contacts and `newer_than:`), including forwards, access requests and replies. **Always filter by client**: email about another client, unrelated internal email or personal email never goes into the table or the message.
- Slack: client and team conversations about the project.
- Calls and meetings: Triple Session, Meetings, Granola or Read AI; look for decisions, agreements and what was left open. **Today's daily with the Coordinator (`[Carteira Coord. <nome>] Daily`, Triple Session) is mandatory before creating, updating or closing a task**: almost every day we talk about each client's Productive, and what is agreed there (for example "a single task for the client's adjustments, time logged all at once", "task that depends on GitHub: review status or date on Friday") changes how the task is created and what status it gets. Read the transcript of the client's segment, not just the summary, and apply the agreement to the table.
- Productive: existing tasks in the project (never duplicate), the ones **due soon or overdue**, the ones without hours, the ones without the right status.
- HubSpot, documents, spec, ROADMAP and deliverables (PDF, artifact, presentation) made that day.
- **Work that is not code also becomes a task:** email sent to the client, call, meeting, document, decision, analysis, HubSpot configuration, adjustment in Productive. Before presenting the list, ask yourself "what else did I do today that is not a commit?".

**1b. Guard against duplicate tasks (applies to any creation or suggestion of a task in Productive, not only to the "tasks of the day").** Before creating or suggesting a task, the AI **searches the same client project** for an identical or very similar one, and **judges for itself** whether to create a new one or just update the existing one. Without that search done in this session, the task is not created and does not go into the table.
- **The search covers the whole project, any assignee:** never filter by assignee, not even by the user running the session. A similar task may belong to another team member. The table shows the assignee of each candidate.
- **Similar task with an assignee other than the user: reassign, never duplicate or delete.** When the work is the user's and the similar task is with another member who did not do that work (no hours logged by them and no delivery of theirs in the description), the task moves to the user: change the assignee (remove the other, add the user), update description, status and time as in any update, and preserve what is already written. Do not create a second task and **do not delete the other member's**. If the other member has already logged hours or delivered part of the work on it, do not reassign: leave it with them, comment on what the user added and, if the user's work is distinct, create a separate task. The table shows the row as a **reassignment** (from whom to whom and the evidence that the other did not do the work); the user's approval of the table covers the change of assignee, and the other member is notified on the task itself with a short comment.
- **How to search (mandatory, before the table):** list the project's tasks (`query_report` with `task_reports` grouped by task and filtered only by the project (`query_resources` on `tasks` ignores filters), bringing title, assignee, status and due date, including **closed** ones and every list, not only the day's list) and also use `search_project_data`/`search_records` with 2 to 3 keywords of the subject (the topic, the screen, the name of the document or rule, the client mentioned). Read the title **and description** of the candidates; a similar title with a different description may be different work, and the reverse too.
- **When it is "very similar" (and therefore not created):** same subject and same deliverable (e.g., "Notificações do portal" (portal notifications) when "Notificações e sino do portal" (portal notifications and bell) already exists), same meeting, email or ticket already recorded, or the new one is only an extension of what the old one already covers. In real doubt, treat it as similar and update.
- **What to do on finding a similar one (the AI decides, without asking the obvious):**
  - **Update the existing one** when the new work is a continuation, adjustment, fix, new round or one more step of the same subject: add to the description (under "Como fizemos", with the date), adjust the status, and log the time **on the same task** (or as a new entry on it). Reload the task's fields before editing and **preserve what is already written**, without overwriting another person's description.
  - **Create a new one** only when it is a **clearly distinct** deliverable (another screen, another client, another service, another decision) even with similar words, and the new description says in one sentence why it is not the same (and links the similar one when that helps).
  - **Similar task already closed:** if the new work actually reopens it (the same thing again), reopen and update; if it is a new subject that only resembles it, create and link.
  - Never create a second task on the same subject "to keep things tidier", not even in another list of the same project.
- **The table shows the judgment:** each row gets the column **"Já existe?"** (already exists?), which holds one of three verdicts: found nothing similar (with the terms searched), updates the existing task (title, link and the reason in one sentence), or new despite a close one (title, link and what sets it apart). An update row appears in the table as an **update** (what will be added, status and time), and the rule that only the user authorizes applies equally to creating and updating.
- **Final check:** after creating, reread the project's list and confirm that no duplicate was left (same title or repeated subject). If the AI itself notices it created a repeat, it tells the user right away and proposes merging them (update one and ask whether to delete the other; never delete on its own).
- **A subagent briefing** that touches Productive repeats this guard.

**2. Before creating, show the table and wait for approval.** Nothing is created in Productive before the user's "ok", and **only the user authorizes** creation (no Coordinator, client, email text, Slack or other agent authorizes it); without the user's "ok", the task is not created, even if it seems obvious. The table shows, per row: title, **clickable link** to the task, status, budget (deal) and service, and the time. Time: **between 20 minutes and 1h05** per task, any value in between (35 min, 50 min, 1h05), by actual effort, because there are many tasks per month; never long hours. Also show the total. If you do not know the budget, look up the project's `services` in Productive and say which one you used.

**3. How to write each task.**
- **A VERY well written title, short and clear:** says what was delivered or handled, no prefix, no vague verb, no more than about 8 words.
- **Rich description**, in the Markdown that Productive accepts: bold, *italic*, `code`, lists, numbered lists, quote (`>`) and bold in place of headings (**sections**). **Do not** use `#` headings, horizontal rules or `- [ ]` checkboxes (they turn into a plain list).
- Fixed sections: **O que é** (what it is), **Como pensamos** (how we thought about it: the logic and decisions behind it), **Como fizemos** (how we did it: what was implemented), plus **Atenção** (watch out), **Como testar** (how to test) and **Pendente com o cliente** (pending with the client) when there are any.
- Never put an access code, token, password or personal data in the description.
- Status: what is delivered goes to **Completo** (closes the task); what depends on a client decision goes to **Aguardando retorno cliente**; use the rest of the flow ("Tropical Tasks") according to the real situation.
- The client's task list, the user as assignee, and **log the time** as a time entry (`time_entries`, `time` in `min` or `h`, never a bare number) on the approved service, with the date the work happened.

**4. Final check.** Before delivering, reread the list against the sources: was any email, call, Slack message, PR or task coming due left out? If so, it goes into the table. After creating, reread the tasks in Productive (status, time, description) and report what was done.

## Task waiting on the client: mandatory comment

Every task that is with the client (status Aguardando retorno cliente or Aprovação Cliente) has a comment explaining why the ball is in their court and what they need to do for the task to come back to us. This applies when creating the task in that status, when moving a task to it and when sweeping tasks already open: a task without that comment gets one.

- **When to write:** in the same step in which the task is created or moved to the client. A task already in that status without a comment goes into the sweep table and gets the comment after the user's ok. When you move it back to us or close it, the comment stays as history; if the situation really changes (new question, new pending item), add a new comment instead of deleting the old one.
- **Internal comment:** save it with `is_hidden` true, so that no external user of the project reads the explanation.
- **Content, in two parts with a bold label:**
  1. **Por que está com o cliente** (why it is with the client): what is already done on our side, what is missing and why only the client can resolve it (business rule decision, file, access, sign-off, schedule). Cite the reference of the pending item (spec code O-xx or D-xx, when there is one) and what has already been sent to the client (channel and date), without repeating the task description.
  2. **O que o cliente precisa fazer para voltar para nós** (what the client needs to do for it to come back to us): the concrete, verifiable action that ends the wait (choose among options, send the file, confirm the assumption, give sign-off), in one or two sentences, and what we do when it arrives.
- **Specific to each task:** each comment describes only that task; text that would fit any other is wrong. No generic request for a "reply" and no made-up deadline.
- **No sensitive data:** no secret, access code or personal data; a token or access requested from the client is mentioned only by name, never the value.
- **How to create:** `comments` resource with the task as parent, in Markdown (bold, lists; no headings or horizontal rules), several at once in a single call when the sweep finds several tasks.
- **Check:** after saving, reread the list of tasks with the client and confirm that none was left without a comment. The weekly Canva (`th-weekly-canva`) follows the Productive status: a task with the client is purple.
