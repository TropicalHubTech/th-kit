---
name: th-chat
description: >-
  How to design and build conversations in an app: with an AI agent, with a client (Slack, WhatsApp, email, ticket), between people, message sending, and requests. Each project gets its own look, no ready-made layout. Use to create, redesign, polish, audit, or review chat, AI chat, agent chat, assistant, copilot, conversation screen, conversation side panel, composer, message box, chat attachments, response streaming, chat scrolling, tool calls, "thinking", proposal to approve, conversation history, multiple agents, teaching the agent, memory or learned rule, task started from chat, inbox, prepared reply for a person to send, attachment on a reply, request box, or when someone says the conversation or chat is ugly, loose, generic, repetitive, the same as another project's, cluttered, confusing, jumping, freezing, or flickering ("o chat está feio", "tela de conversa", "caixa de mensagem", "está pulando", "piscando").
---

# Conversations and chat (index)

**Every conversation screen is born with its own look:** this skill gives behavior and criteria, never a layout to copy. Start with `references/own-identity.md`.

A good chat reads like a document and writes like an editor. The conversation is the center; what the agent does appears in the person's words; anything that changes data goes through a visible decision.

Applies together with `th-ui-screens` (primitives, SCSS, states, stability, motion, screen copy), `th-sidebar` (conversation list), `th-core-capabilities` (the foundation for AI, real time, and queue), and `th-agent-ready-app` (what the agent does comes from the same declaration of app operations). A new screen goes through the `designer`, with this skill in the briefing.

| You are about to... | Read first |
|---|---|
| Design any conversation, sending, or request screen | `references/own-identity.md` |
| Conversation with a client or coworker, inbox, reply to check and send, attachments, request box | `references/client-conversation.md` |
| Decide whether it is a chat; page or panel; context; list, header, transcript, bubble, turns | `references/anatomy.md` |
| Design or redesign the visuals; "está feio" (it looks ugly) | `references/chat-visual-direction.md` |
| Message box, keyboard, stop and queue, attachments, commands, model, draft | `references/composer.md` |
| Scrolling, streaming, Markdown, long answer, sources, tools, long work, proposal | `references/answers-and-tools.md` |
| More than one agent and handoffs between them; the person corrects or teaches; the chat starts a task or run | `references/teaching-and-work-agents.md` |
| First conversation, failures and limits, agent voice, privacy, pasted secret | `references/states.md` |
| Data model, API, events, resuming, performance | `references/foundation-and-realtime.md` |
| Screen reader, focus, shortcuts, mobile | `references/access-and-mobile.md` |
| What goes into the first delivery; capturing, measuring, and classifying defects | `references/checklist.md` |

## Non-negotiables

1. **Chat only for what has no known path;** a known action is a button, a known field is a form, and nothing exists only in chat.
2. **Panel and page are the same conversation,** with draft, read position, and response preserved.
3. **The context being sent is visible and removable.**
4. **With an agent, the request goes in a discreet bubble and the answer in unboxed text,** in a column up to 46rem, without repeated avatars and times.
5. **The composer never locks,** and with a queue, what is written during the work goes into it; stop is always visible, keeps the partial output, and a single Esc never stops.
6. **Sending anchors the request at the top;** the screen only follows whoever is at the end, and nothing moves what the person is reading.
7. **Nothing typed is lost and nothing is sent or applied twice.**
8. **The agent's work says what it is doing and for how long,** collapsed, with no internal names or JSON; a result is an app component.
9. **Anything that leaves the app, deletes, or touches money or access happens only through a click on a card** with before and after.
10. **Every failure appears where it happened,** with what was preserved and the way out.
11. **The turn runs on the server:** reloading, or switching tabs and coming back, resumes it.
12. **A screen reader hears finished sentences,** never text in fragments.
13. **The state of a piece of work lives in one place only;** the conversation shows it live and brings the result back.
14. **The agent keeps only what the person told it to keep,** saying where it applies, and everything can be seen and removed.
15. **No button for what the product does not do yet.**
16. **Who will read appears before the text,** and what is for the team only is never confused with what goes out.
17. **No conversation screen repeats another project's:** its idea fits in one sentence and serves only it.

## Path

1. Find the project's idea and axes (`own-identity.md`).
2. Decide the interface and where it lives (`anatomy.md`), and what the agent reads, changes, and never does on its own (a business decision).
3. Check what the foundation already provides (`foundation-and-realtime.md`); without a client-generated id, stop, and resume, start there.
4. Design every state, not just the full conversation.
5. Cut by the first delivery in `checklist.md`, and deliver with its list and the captures.
