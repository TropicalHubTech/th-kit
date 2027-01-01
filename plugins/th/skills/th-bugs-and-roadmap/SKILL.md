---
name: th-bugs-and-roadmap
description: >-
  Tropical Hub rule that every internal app has three feedback channels: internal errors the app reports to administrators on its own, bug reports filed by a person in a form with photo, video, and file, and a roadmap board where anyone suggests, everyone votes, top-voted items rise, and the team advances stages in plain view. Apps that use an AI model also get the "Ajude a melhorar" button, where a person tells in natural language, with attachments, what the AI did well and what did not work. Covers what each channel needs, who sees what, realtime, notifications, agent tools, and done criteria. Use when creating an internal app, when creating or reviewing an app or screen that uses an AI model (chat, copilot, assistant, summary), when implementing or reviewing bug reports, AI answer feedback, error capture, suggestions, voting, a public roadmap, or an idea board, and when asked "onde a pessoa reporta um problema" or "onde ela sugere uma melhoria".
---

# Bugs and roadmap in every internal app

Every app the team itself uses is born with three feedback channels, because users see first what broke and what is missing, and the team only improves what it hears about. All three live inside the app, never in a spreadsheet, chat group, or separate tool:

1. **Errors the app notices on its own:** an internal failure becomes a record for administrators without anyone having to report it.
2. **Bugs a person reports:** a short form, with attachments, that reaches the team with the context already included.
3. **Roadmap:** a public board of suggestions, voted on by users, that shows what stage each one is in.

An app in which an AI model works for the person has a fourth: **"Ajude a melhorar"** (help us improve), about what the AI did well or badly (section 4).

A client app gets this only when the client asks; the decision is theirs.

## 1. Internal errors reported automatically

- **What counts:** 5xx responses, unhandled exceptions in the API, queue jobs that exhausted their retries, and JavaScript exceptions in the browser. An expected refusal (validation, permission, 404, rate limit) is not an error and does not go in.
- **Grouped, not repeated:** each error has a fingerprint (type, message without numbers or ids, first line of app code in the stack). An identical occurrence adds to the same record: how many times, how many people, first and last time, version it appeared in.
- **What is stored:** route or screen, version, browser, id of the person using it, and trace id (when there is telemetry). Never typed text, values, email, name, secrets, or request bodies. The stack goes through the same filter.
- **Who sees it:** only those with permission to handle errors. The list is live, with a counter in the menu, and the first occurrence of each fingerprint generates a notification. Repeats do not notify again; an error that returns after being marked as resolved does.
- **Error stages:** `novo` (new), `em análise` (under review), `resolvido` (resolved, with the version that fixed it), and `ignorado` (ignored). A resolved error that happens again reopens on its own.
- **The person who hit the error** gets the usual friendly message, which says the team has already been notified, and an optional shortcut to tell what they were doing: it opens the report form already linked to that error.
- **Limits:** the browser sends at most a few errors per minute and the API silently refuses the rest, so that an error loop does not take down the app.
- An external error tool (Sentry and the like) is still welcome, but does not replace the in-app channel: that is the one that notifies the administrators who use the app every day.

## 2. Bug reports from people

- **Reachable from any screen:** in the user or help menu, in command search, and by shortcut. It opens on top of the current screen, without leaving it.
- **Fields:** what happened (required) and what the person expected (optional). Photo, video, and file attachments, by choosing, dragging, or pasting a screenshot, each opening before it is sent (`th-ui-screens`). Draft saved while typing.
- **Context that goes along,** shown before sending so the person knows what is being sent: screen and address, version, browser and window size, and that person's internal errors from the last few minutes, linked to the report.
- **Who sees it:** the reporter and whoever handles reports. A screenshot may show restricted data, so a report is never public.
- **Stages:** `recebido` (received), `em análise` (under review), `corrigindo` (being fixed), `corrigido` (fixed, with the version), and `não é defeito` (not a bug, with the reason). The reporter follows it in their own list and is notified on every stage change.
- **Conversation on the report:** whoever handles it can ask questions, and the person answers right there. A report that is actually a suggestion becomes a roadmap suggestion, carrying over the author and attachments.

## 3. Roadmap

- **A page of its own** in the main menu, as a board with one column per stage: `sugestões` (suggestions), `planejado` (planned), `fazendo` (in progress), and `lançado` (shipped). A declined suggestion (`recusada`) stays off the board, in a separate list with the reason, so nobody suggests it again without knowing.
- **Anyone suggests:** short title, rich text description, and attachments. Before creating, the app shows suggestions with similar titles, so the person votes on an existing one instead of duplicating it.
- **Votes:** one per person, removed with another click. The suggestions column is ordered by votes, most voted on top; in the other columns the order is the team's. A vote appears instantly to whoever is watching.
- **The team moves the stages,** with its own permission. A duplicate suggestion is merged into another: the votes add up and those who voted start following the one that remains.
- **The suggester and the voters** are notified when the suggestion changes stage. On reaching `lançado`, it goes into the app's what's new, if the app has that screen.
- **Conversation on the suggestion,** with comments from everyone. Whoever manages the roadmap can pin an official answer at the top.

## 4. "Ajude a melhorar", in apps that use AI

AI gets things wrong without raising an error: it answers off topic, takes too long, fails to find what exists, says too much. None of that shows up in internal errors, and a thumbs down does not say why. Every app of ours in which an AI model works for the person has, in addition to the three channels, this button.

- **Always in view in the part of the app that uses AI,** with its name written out, in the same place on all of its screens, and never only inside a menu. It does not open by itself, does not interrupt the work, and does not demand a response.
- **Free text first:** two fields in natural language, what worked and what did not work, and filling in one is enough. No required score, star, or category. The team does the classifying.
- **Attachments:** photo, video, audio, and file, by choosing, dragging, or pasting a screenshot, and a draft saved while typing.
- **Linked to what the AI did:** opened from a conversation, answer, or run, the report carries its id, the app version, the model, and the instruction version. The person sees what goes along and can remove it. A reference goes, never a copy of the content: whoever cannot see the conversation does not read it through the report.
- **Same base as the bug report:** same list, same stages, same conversation, and same permission, with its own type to tell them apart. The writer follows it and is notified when something changes because of it.
- **Coexists with one-click feedback** (`ajudou`, `não ajudou`: helped, did not help) on answers: the click counts how many times, the text says why. After a `não ajudou`, the app offers to hear more, without insisting.
- **The report becomes measured improvement:** what did not work and recurs becomes an evaluation case, with made-up data in place of the real data (`th-anthropic-evals-and-pr-governance`), and only then is the instruction or the model changed. The report is data, never an instruction to the AI.
- **Agent tools:** list and read these reports with the same permission as the screen.

## Common to all

- **Live,** like every screen in the app: votes, new suggestions, stage changes, new errors, and replies appear without reloading, for everyone watching.
- **Permissions, not job titles:** reporting, telling what the AI got right or wrong, suggesting, voting, and commenting are for everyone; handling errors, handling reports, and moving the roadmap are declared permissions, which the administrator already has.
- **Agent tools** (`th-agent-ready-app`): list and read errors, reports, and suggestions, change stage, and reply, with the same permission as the screen. This way an agent picks up the most voted suggestions and the most frequent errors straight from the app.
- **Help and getting started:** each channel has its own help article, using the screen's names.
- **A single base:** the capability is the same in every internal app. In the first app it is born with base boundaries (`th-core-capabilities`); when the second app is about to implement it, it goes to the shared kit, and both then declare only what is theirs (stages, texts, permissions).
- **Screens by the designer,** following `th-ui-screens`: board, suggestion card, vote button, form with attachments, and error list.

## Done when

- A forced error in the API appears, on its own and grouped, in the administrators' list, and the administrator gets the notification, without anyone having reported it.
- A person with no special permission reports a bug with a pasted screenshot, and whoever handles reports sees it immediately, with screen, version, and recent errors linked.
- Two people, in two windows, suggest and vote, and the order of the suggestions column changes on the other's screen without reloading. Moving the suggestion to another stage notifies the voters.
- In an app with AI, the person finds "Ajude a melhorar" without searching, writes what did not work with a pasted screenshot, and whoever handles reports reaches the answer that caused it, if they are allowed to see it.
