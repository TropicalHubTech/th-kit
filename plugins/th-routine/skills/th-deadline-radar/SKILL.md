---
name: th-deadline-radar
description: Tropical Hub deadline radar. Takes a client name or ALL and gathers from Productive the user's tasks due this week and next, cross-checking with Gmail, calls and Slack, to say which statuses can change, what can be done, what is with the client and what needs an email (and whether it was already sent). Use when the user asks for the radar, the deadline summary or what is due ("o que vence") for a client.
---

# Deadline radar

Usage: `/th-deadline-radar <client>` or `/th-deadline-radar ALL`. The argument is the client; without an argument, ask once which one. Read only: **nothing is changed** in Productive, Gmail or Slack. Status changes, emails and messages only go out after the user's "ok" (rule from `th-productive-tasks` and `th-client-message`).

The report, and any message that comes out of it, is written in Brazilian Portuguese.

## 1. Window and scope
- `date` first. Window = Monday of the current week through Sunday of the following week (includes what already came due on that Monday). Times always in Brasília time.
- Tasks with `assignee` = the user and `due_date` in the window. Show how many came back, how many are already Completo (left out of the table) and how many are open.
- **Local map:** person, project and status ids, email domains and each client's Coordinator are in `~/.config/tropical-hub/clientes.md`, outside the repository, because this package is public. Read that file first. If it does not exist or a client is missing, find the ids with `query_resources` (`projects`, `workflow_statuses`, `people`) and the domains through Gmail, use them and offer to save them in the file; never write them in this skill.
- `ALL` = every project where the user has a task in the window; group the output by client.
- Status, by name: Completo (closed), Em andamento, Revisão Interna, Backlog, Aguardando retorno cliente, Aprovação Cliente. Filters that work: `assignee`, `due_date`, `project`, `workflow_status` (`not_eq` Completo). The `status` field is a filter only; it is never read.

## 2. Gather (in parallel when ALL: one `scout` or `executor` subagent per client, briefed with this skill)
1. **Productive:** list for the window with title, due date, status, list and project; then the description of the open ones (ticket tasks carry the HubSpot ticket number and the issue). A description can be long: load only the ones you need.
2. **Gmail:** what the user **sent** to the client (`in:sent` with the domains and `newer_than:21d`) and what the client replied. For each item pending with the client, find the email that asked for it, **open the thread** (`get_thread`) to see the date and whether there is a reply; a single-message thread = no reply in that email (it may have come through another channel). Also look for third-party emails addressed to the user that are still awaiting a reply.
3. **Calls and meetings (the daily with the Coordinator comes first):** every day there is a daily with each Coordinator, and we almost always talk about the Productive tasks of each client in their portfolio. It is the most recent source of status and agreements, so **read today's daily (and yesterday's, if today's does not exist) before classifying any task**.
   - Find it with Triple Session's `list_calls` (`date_from` = `date_to` = today); the title is `[Carteira Coord. <nome>] Daily`. One portfolio per Coordinator: read the daily of the requested client's Coordinator; in `ALL`, read all of the day's. Without access to Meetings (missing permission), Triple Session is enough.
   - `get_call` returns summary, action items, decisions and open items; **the transcript is the source**: read the `get_call_transcript` pages until you find the client's segment (the beginning is small talk; the summary gets names wrong and mixes up clients). Quote what was said about each task (who promised what and for when).
   - Each agreement becomes a row in the table: status change, rescheduled deadline, task to create or merge (for example "a single task for the client's adjustments"), item pending with the client, time logging. An agreement from the daily **beats** the assumption drawn from the Productive state, but does not authorize changing anything on its own: it waits for the user's "ok".
   - After the daily, also look at the client's other calls in the last 14 days (`search_calls`): decisions and agreements that change a task's status or deadline.
4. **Slack:** recent client and team conversations about each pending item (the request may have gone there and not by email).
5. **Repositories and CRM** only when the status depends on it (open PR, fix in staging, property in HubSpot): use `gh`/`hubspot` read-only.

## 3. Classify each open task (one category only)
- **"Mudar de status agora"** (change status now): the fact is already in another source (client replied, question sent and awaiting, meeting took place, fix in staging). Say from which status to which, and the evidence.
- **"Fazer agora"** (do now): the ball is in our court; sort by due date.
- **"Com o cliente"** (with the client): awaiting a reply; say what was asked, when (email date in Brasília time) and whether they have replied.
- **"Precisa de e-mail"** (needs an email): the task depends on asking the client for something and I **did not find** the request sent. Cite what you searched and did not find. If it was sent, move it to "Com o cliente".
- **"Ritual recorrente"** (recurring ritual: alignments, dailies, plannings, reviews): group into a single row, noting that it only becomes Completo after it happens.
- **"Verificar"** (verify): when the sources are not enough (email not opened). Never fill in with a guess.

## 4. Output (CLI, Markdown tables, no file and no editor)
1. Header: client, window (dates) and count (total, Completo, open).
2. **"Combinado na daily de hoje"** (agreed in today's daily): what the Coordinator said and asked about the client, one line per agreement, with the resulting action (covers what the status table does not: create or merge a task, log hours, reschedule a deadline).
3. **"Mudar de status"** (status changes): `task (link) | hoje | sugestão | evidência` (today, suggestion, evidence).
4. **"Com o cliente"** (with the client): `task | o que pedimos | quando | respondeu?` (what we asked, when, replied?).
5. **"E-mail: já enviei / falta enviar"** (email: already sent / still to send): two lists, with subject and date for the sent ones; the missing ones say to whom and what. If the user asks, the message goes through `th-client-message`.
6. **"Fazer agora, por prazo"** (do now, by deadline).
7. **"Limites"** (limits): what I could not check and why (source down, email not opened). No list of defects that I could have resolved myself: try to close the gap before delivering.
- Task link: `https://app.productive.io/<organization>/tasks/<id>` (the format with `/projects/<id>/` does not open).
- No internal field names, no em dash, no manufactured urgency: this is a conversation with the user, but what goes from here to the client follows `th-client-message`.
- Closing: offer to apply the status changes and prepare the pending messages; execute only after the "ok".
