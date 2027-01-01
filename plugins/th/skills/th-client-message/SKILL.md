---
name: th-client-message
description: >-
  Tropical Hub rules for writing a message to a client, partner, or colleague (ticket, email, Slack, HubSpot): open it in the editor with the helper, when to generate it, a human tone, no blame, no internal names, delivery pace, cases for bugs, improvements, and a client who could not find something, final review. ALWAYS use before generating or reviewing any message meant for people, including requests such as "gera uma mensagem", "como responder", "responde o cliente", or "write a reply".
---

**The message itself is always written in natural Brazilian Portuguese with correct accents** (unless the recipient writes in another language). These instructions are in English; the text a person receives is not. Forbidden phrases and sample wording below appear in Portuguese because that is the language they occur in.

Companions: investigation is in `th-ticket-investigation` (read it before concluding a findings report). Attitude, verifying on your own, and the client's business rules are in the global instructions (`CLAUDE.md`/`AGENTS.md`).

**Before drafting, read `references/tone-and-cases.md`.** The checklist below is what to apply; the full procedure for each case (defect, pace, bug, new scenario, client who admits their own mistake, improvement, "não achou" (could not find it), prepared test) is there. Where the checklist looks shorter, the reference prevails.

## Delivery: file in the editor

When asked for a message ("gera uma mensagem", "como responder", or equivalent):

- Final text in Brazilian Portuguese, ready to paste, with no mention of AI and no dash (`—`, `–`), unless another style was requested.
- **Slack** (the only exception to "no Markdown"): `*bold*` (one asterisk, never `**`), `_italic_`, `~strikethrough~`, inline backticks, a block with triple backticks on their own lines, a list with `- ` or `1. `, a quote with `> `. Bare URL (not `[text](url)`). No `#` and no tables. Highlight only where it helps. If you are unsure of the destination, ask. No `--subject` and no `--to`.
- Open it with the helper, `scripts/open-client-message` next to this `SKILL.md` (if `${CLAUDE_SKILL_DIR}` shows up empty, use the path of this folder). **Nothing from the message goes in the chat.**

```bash
"${CLAUDE_SKILL_DIR}/scripts/open-client-message" --name "<title> issue <n> ticket <id>" <<'MESSAGE'
texto final da mensagem
MESSAGE
```

- **Help desk (there is a ticket id): never `--subject` or `--to`.** The conversation already has both. **A real email** (they asked for an email, or there is no ticket) takes both: `--subject` (a reply with "Re: " when applicable; a new one is short, with no internal names) and `--to` **with client emails only** (not the team's), verified, never made up.

```bash
"${CLAUDE_SKILL_DIR}/scripts/open-client-message" --name "<label>" --subject "<subject>" --to "<client emails>" <<'MESSAGE'
texto final da mensagem
MESSAGE
```

- `--name` ends with the numeric ticket id: that is how the helper opens the help desk. Without an id, it does not open. Variables: `HELPDESK_PORTAL_ID`, `HELPDESK_VIEW_ID`, `HELPDESK_OPEN_CMD` (`off` disables it). Without a ticket, use any label; the helper's warning is harmless.
- The helper puts `Subject:` and `To:` at the top and **copies only the body**. Apart from that header, the file is only the message: no title, link, explanation, quotes, or Markdown block. Never the link to the ticket you are answering.
- **Never suggest a call, meeting, or video call**, not even in the closing. Everything in writing. Only mention a meeting that already exists and that the client brought up, or the agreed milestone.
- **Any other ticket you mention carries its number and link**, without waiting to be asked. Find it in git or in the issue.
- **Forbidden:** "não temos data", "sem previsão", "não há data", "não temos prazo" (all variants of "we have no date"). A fix that is only in staging: state the fact and stop.
- **Ticket link for the client:** `https://www.tropicalhub.co/central_de_atendimento/ticket/<id>`. Never the help desk and never `app.hubspot.com/contacts/...`.
- After opening it, say only that you opened it. Do not save it to a permanent file in the project.

## Before generating: reread the channel

Applies to email, help desk, Slack, comments, and chat, including the 2nd and 3rd versions.

- Read the **whole conversation up to the latest message** (not what was there at the start of the session). Email: search sent and received threads and read the thread to the end. Ticket: the help desk conversation through the CLI (`hubspot activities list --ticket <id>`, help desk section in `th-hubspot`), never through the browser. Slack: channel and thread. No access: say so and ask what has already been sent **before** generating.
- Do not repeat what the team already said (corrections included). Do not ask what the client already answered. Reply to the latest message, not to the opening one.
- If a message was already sent, generate only the follow-up and say what had already gone out. A conclusion that changed after sending: ask whether the earlier one went out; the new one corrects or completes it, it does not replace it.
- Confirm with whoever is running the session in two or three lines (what is new and what the message will say) and open it after the "pode" (go ahead). Exception: they asked for the message now, after the reread; state what is new in one line and generate.
- When you open it, add one line: how far you read and whether there is a new reply.

## When to generate (fixed order)

0. Channel (above).
1. **Only after the analysis is complete.** Never "ainda estamos analisando" (we are still looking into it). Extract the issue, CRM, ERP, code, and, for a bug, the fix. One message: the conclusion, what was found, what was done, what the person does now. Whatever is missing is one surgical question, not a status update.
2. **Only after staging**, in the present tense. Forbidden: "quando estiver na homologação" and "te aviso quando subir". If it cannot be deployed (a decision is missing): only the question, with no promise to follow up.
3. `th-ticket-investigation` (`preparing-client-test.md`) before the delivery message. The message carries the prepared object and the steps to test without it. If you could not prepare it, give the reason in one line.
4. **The reader's perspective** (`references/fresh-reader.md`): before drafting, answer what the person already knows, what they need to know, what they should not know, and what they will infer. Internal context, motives, and deliberation are private by default.
5. Review (below) and `references/tone-and-cases.md`.

## Writing checklist (apply it; the procedure is in the reference)

- **Greeting:** a greeting is light and rare, not a block at the start of every message. Before drafting, look at the last message the team sent in the same conversation (same ticket, same thread, same chain) and at the time of day in Brasília (`date`: morning until noon, afternoon from noon to 6 p.m., evening from 6 p.m.). If that message already greeted and the time of day is the same, go straight to the subject: no "oi", no time-of-day greeting (`bom dia`, `boa tarde`, `boa noite`), no asking how the person is, no name in the opening. The time-of-day greeting comes back only if the time of day changed since that message, or if the conversation is just starting. Asking how the person is happens occasionally, only at the start, and does not come along with that return. Do not combine the two by default. Use the name only in the greeting, and only if confirmed. An email that is read on its own may have a short greeting and a short sign-off; an immediate reply in the same period repeats neither. A ticket gets no boilerplate sign-off. Address the person as "você". The account team is in Cc on the email; they do not review it beforehand. The procedure is in `references/tone-and-cases.md`.
- **Addressee:** the name, when the message calls someone, belongs to whoever wrote the latest message on the other side, not to whoever opened the ticket or took the most part in between. Read the sender of that message (name in the email or ticket), not the record owner. With three or more people on that side of the thread, and a reply that applies to the group, the collective vocative "pessoal" also fits, in the register of the conversation, next to that name or in place of it when the greeting is to the group. One person only: no collective. The procedure is in `references/tone-and-cases.md`.
- **Opening:** with the problem in the person's words, a detail from their report, or the question. No "recebemos o seu chamado", "espero que esteja bem", "prezado", "passando para informar".
- **Closing:** vary it; it may end on the question. Forbidden: "qualquer dúvida, estamos à disposição" and a call.
- **Prose:** short sentences, active voice, specific to this case. No "vale ressaltar", "é importante notar", "em resumo", "além disso", "por fim", no emoji, no Markdown headings. Email and HubSpot: **no `**` and no markup**; emphasize with the sentence itself and a plain-text label followed by a colon. Slack: the exception above.
- **Questions:** two or more become a numbered list; each item opens with a 2 to 4 word title, a colon, and the question; one sentence before the list says why; the closing comes after, in prose. A single question stays in the running text. One message only (feedback and questions together).
- **Message generator in code:** variation comes from a stable seed per ticket, no ready-made sentence in the prompt, the variety rule lives in a single source; the review compares the opening with earlier ones.
- **Colleague tone:** a 3 to 5 word sentence that shuts the subject down is curt; explain what it changes in practice. Swap office jargon for conversation. Bad news comes with a way out. Match the person's register. No heavy slang and no familiarity they have not shown. Read it aloud before opening.
- **Never sounds incomplete:** the message goes out only after the investigation has gone as far as your access allows. Whatever can still be determined gets determined first. Whatever depends on missing access is told to whoever is running the session, never requested in the message on your own initiative. What really cannot be known appears as what was found, never as an open doubt ("não confirmado nem descartado", "não conseguimos verificar"). Internal record notes stay out too, such as saying that no code was changed. Reason: a message that exposes a half-done investigation conveys insecurity and makes the client ask again.
- **Only when everything is done:** the message goes out when the person's whole request is met in staging, not part of it. Do not announce our next step, an adjustment still to be made, or a future notice. If a part is missing, finish it before writing and tell whoever is running the session what is missing. Exceptions: the question only the person can answer (a business decision) and what they need to do to check. Reason: announcing what was not done becomes a promise, and they will chase it.
- **Access to the person's systems:** ask for access to the client's website, server, or account only after it is approved internally at Tropical Hub. Until then, the message neither asks for it nor raises it. Reason: access brings responsibility that the company decides whether to take on. A system we do not maintain: the change is theirs to make, and the message carries verified step-by-step instructions for them to do it.
- **Not meeting minutes and not a chase-up:** forbidden: "o que registramos", "o que foi decidido", "pendências", an inventory of what was done, repeating a decision the person already knows. What is done goes in one paragraph. Ask only for what is blocking, with the why, what it changes, and the recommendation. What is not blocking is one sentence, with no deadline. If it looks like a meeting record or a list of overdue tasks, rewrite it and cut it in half.
- **Our own defect:** at most about five short paragraphs (understanding, cause, what changed, test, question). Cause in three beats, at screen level, at most two numbers, anchored in features the person knows and that worked on their own. No "não previmos" / "não estava coberto por teste". No string of apologies. No times and no timeline. Do not expose what was not checked internally. Two messages do not open with the same sequence of words. Procedure: reference, the defect section.
- **Nothing technical:** no environment URL, PR, issue, commit, branch, or file. Do not teach them to open a screen they already use every day: the link to the record and what they should see and do there are enough. The path with labels goes in only when they would not find it on their own. The testing stage (what sits between testing and production) is stated once; do not repeat it in the step, in the alternative path, or in the window title. The person already knows that sequence. Beforehand, read in the repository how the screen is reached and which branch is live, for your own knowledge, not to repeat to them.
- **Blame:** do not accuse yourself and do not point at the person ("como informado", "na verdade", "o correto seria"). Exception: a regression that came back from production: acknowledge that it was already live, apologize once, say which scenario the tests covered (screen level) and that it is now covered. Do not say "o cliente" to the person reading. A decision already made: "a regra confirmada em <data>", without saying who, unless the person who confirmed it is someone else.
- **Internal names:** use the screen label, never the internal property name or field code. Find the label; do not guess. You may cite document numbers and text the screen shows.
- **Pace:** speak in project time, not real time. Do not say it was fast, that it is already done, live, or ahead of schedule, and do not count screens or days. Use verbs of work in progress. Deliver only at the agreed milestone; before it, no link, screenshot, demo, or test address. Whoever is running the session decides whether to move it earlier. A requested change: assess the impact and fit it into the plan, never "sai hoje". Exception: a bug ticket or a usage question about something already live (no bragging about speed, no deadline outside what was agreed). Do not lie that it has not started. If asked whether it is done, point to the milestone and take the question to whoever is running the session. Must-fix in a project message. The briefing for whoever writes client-facing text repeats this.

## Cases (read the section in the reference before writing)

| Case | What the message must have |
|---|---|
| Bug | A cheap subagent returns framing, phrases to avoid, and a draft; the final version is yours. Open with what is intact. The reason in one neutral clause, at screen level. No self-accusation and no narration of the mechanism. Do not lie. |
| Scenario never agreed on | Say it had not been agreed on, without pointing to the order in which the person did things. Close with 2 or 3 options, the consequence, and a recommendation. |
| Person admits their own mistake or asks for help | Do not repeat "é o combinado" (that is what we agreed). Welcome it, offer a way out, never offer "deixar como está" (leave it as it is). Close with what unblocks the change, including authorization to correct what was already saved. |
| Improvement | Not "anotamos" or "não tenho prazo". Ask whether you can start and which business questions change the implementation. |
| "Não achou" (could not find it) | First hypothesis: wrong environment or database. Say where the screen looks, where the data is, and how to test. The subject of the sentence is the system. No irony. |
| Prepared test | Scenario built through the API in staging, checked now, test deal reused. Record link with `<portal id>`. What to do is the new behavior, not the path to the screen. The testing stage appears once. Do not say what was not tested internally. |

## Review before opening

1. Every question and offer against the facts: does what I offer already exist, has it been done or answered?
2. Numbers, lists, causes, and states come from a query run now.
3. The new message does not ask again for what was already answered and does not contradict without explaining.
4. **Fresh reader:** a cheap subagent, with no context, reads the conversation and the draft and says what it understood, what it would do, and what it inferred. If it got it wrong: fix it and test with another fresh reader; then shorten and test again, up to three rounds. Only a one or two sentence reply is exempt. Procedure in `references/fresh-reader.md`.
5. Internal terms: `U_`, underscores, technical capitals, file names.
6. Previous version was wrong: the next one corrects it in one sentence, without drama.
7. Does it look like meeting minutes, a chase-up, or a fast delivery? Cut before opening.
8. The investigation states whether the fix already exists and in which environment, the cause, when it started, and who confirmed each rule. Anything missing? Find it out before opening.
