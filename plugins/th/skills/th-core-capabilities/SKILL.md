---
name: th-core-capabilities
description: >-
  Tropical Hub rule for capabilities that repeat (AI and assistants, realtime, queues and jobs, email, login, roles and permissions, drafts, uploads, payments, search). First, look for a published `@tropicalhub/*` kit that already does the job, instead of writing by hand what a kit gives. Without one, the capability is born as a declarative base package in the monorepo, and the first use is a declaration on top of it. Covers the second-appearance test, the shape of the base (provider interface, tool registry, declared channel, mandatory fake), what the base gives for free, and the client SDK for web and mobile. Use when implementing AI, an assistant, a model tool, realtime, live notifications or an external integration; before writing login, drafts, an offline send queue, uploads, permissions, audit, approval or other plumbing another project would also need; and before considering a new package in the shared kit.
---

# A capability that repeats becomes a base package

A capability is something the system will do in more than one place: talk to an AI model, push events to the browser, run work in a queue, send email, charge, quote shipping, save a draft of what the person types, request an unblock from whoever can grant it. The first delivery does not write "the feature"; it writes the **base** in `packages/<capability>` and then the feature as a declaration on top of it. Whoever implements the second AI, the second live channel, or the second provider must not need to copy or rewrite the first.

## First, look for a kit

Before writing anything that another project of ours would also need, look for a published kit that does it. Login, permissions, drafts, a send that waits for the connection, uploads, queue, realtime, email, AI, tools, MCP, chat, approval, audit: most of it already exists, tested and measured.

1. **Look:** the list, one line per package, is in `https://raw.githubusercontent.com/TropicalHubTech/th-kit/main/llms.txt`. Read the `AGENTS.md` of the package before deciding; its name rarely tells everything it does. Look also inside the kits the project already uses: what is missing may be a subpath nobody imported.
2. **It exists and fits:** use it. Writing by hand what a kit gives is a defect, even when it is short and it works.
3. **It exists and falls short:** improve the kit ("Base improvement loop", below), and use the new version. Never a workaround in the project.
4. **It exists and is the wrong tool:** say why to the person, in one sentence, before writing your own.
5. **It does not exist:** go on with the rules below, and with "When not to create a package".

Showing a chosen file before it is sent belongs to uploads (`useFilePreview` of `@tropicalhub/kit-upload/react`), never to a map of object URLs in the app.

Already wrote it by hand and found the kit later: replace it now, while there is a single use. The same check is part of reviewing someone else's work.

## The second-appearance test

Before considering the base done, ask what the next feature of the same capability would look like. If the answer is "copy the file and swap things", the base failed: what changed between the two becomes a declaration (data), and what did not change stays in the base (code). When you deliver the first feature, write in the base's document, in a few lines, what a second feature would need to declare. When the second one actually appears, it proves the base; if it requires editing the base beyond declaring, go back and adjust the base before moving on.

## Shape of the base

1. **Its own package** in the monorepo (`packages/<capability>`), project scope, with no dependency on `apps/*`. Consumers (API, worker, web) import the package; never the other way around.
2. A narrow **provider interface** with one real implementation plus a deterministic **fake** (scriptable in tests). Switching vendors is configuration. The fake is mandatory and refused in deployed environments.
3. **Declaration instead of code**: the feature is an object with a key, input and output schema, permissions, limits, and rules; the base validates the declaration at startup and fails loudly if it is incomplete.
4. **Registry**: tools, channels, templates, and jobs go into a registry with unique names; the registry rejects duplicates and requires declared authorization, never implicit.
5. **Shared contract**: types, validators, error codes, and event names live in the contract package, used by both sides.
6. **What the base gives every feature for free**: authorization, usage limits, cost or quota where applicable, idempotency, audit, friendly failure for the user (never a technical error), observability with fixed log keys, reusable abuse and concurrency tests, and "how to declare the next one" documentation. Email also has the app's visual theme declared once in the base (visual rule in `th-ui-screens/references/emails.md`).
7. **External services only in the worker**; the request writes and enqueues, and the result reaches the browser through the live channel, resumable without loss.

## The other side: a client SDK for the same base

Every base has two ends, and the front end (web or mobile) never talks to the base by hand (loose fetch, raw socket, response parsing on every screen). Each capability ships, in the same package or a sibling, a **client SDK**:

1. A **framework-free core** in plain TypeScript (no React, no required DOM) that runs the same in the browser, on mobile, and in tests: it receives the transport by injection (fetch, WebSocket, storage), uses the contract's types and validators, and returns explicit states (loading, pending, ready, failed with a friendly code).
2. **Thin adapters** per platform that only glue the core to the framework: React hooks on the web, the equivalent in the mobile app. No business rules in the adapters.
3. **Same contract on both sides**: the SDK imports types, error codes, event names, and channels from the contract package; changing the server without changing the contract breaks the client build.
4. **Network behavior solved once**: reconnection with backoff, resumption without loss, fallback to polling, cancellation, deduplication, idempotency by client key, session expiry, offline mode where it makes sense.
5. A **client fake** for screen tests and storybook, scriptable like the server fake.
6. The new screen for a feature declared on the base must fit in a few lines: subscribe to the channel or call the operation through the SDK and draw the states it returns.

The second-appearance test applies here too: the second screen (or the first mobile app) that needs more than the SDK shows what it is missing.

## Its own developer experience, designed for agents

Do not copy another framework's experience or create a generator command in imitation of one. The heaviest writer of code against the base is an agent, so the experience is built for it: strongly typed `define*` functions (the compiler says what is left to declare), declaration error messages that say how to fix them, minimal runnable examples per capability, an agent documentation file generated from the code (short summary plus full reference), and a conformance suite that every new declaration can run. A file generator comes in only if the second appearance shows repetition that types and examples do not solve.

## Base improvement loop

Whoever works on a base and finds a bug, a type gap, a performance bottleneck, or an improvement in the shared package does not work around it inside the consuming project: fix it in the base, in its repository.

1. Reproduce it with a failing test in the base's own repository.
2. Fix it in a worktree of the base's repository, with its gates green (types, lint, format, tests, and package size; performance measured by hand when the change touches a hot path, with the number in the PR, never as a failing test).
3. Group the fixes from the same round into a single PR; describe what it was, what it became, and the proof, and include a version entry.
4. The consuming project points to the fixed version (local link during the work, published version afterwards) and then runs its own suite against it.
5. A change that breaks a public contract of the base requires a migration note and updates to all known consumers in the same cycle.

Besides the on-demand loop, a periodic routine audits the base (tests, size, performance, dependencies, loose types, outdated agent documentation), fixes what it finds, and opens the PR; the routine never changes a public contract without a migration note and never publishes a version on its own without green gates.

## When not to create a package

Not everything becomes a package. There are two levels, with different requirements:

- **Package inside the project (`packages/<capability>`):** when the capability repeats within the project itself. Used in a single place, with no sign of repetition, it stays inside the app, already written with the base's boundaries (narrow interface, fake, declaration) so that extraction is mechanical. Extract on the second appearance, not the third.
- **Package shared across projects (published kit):** when all three answers are yes: (1) the capability can serve another project of ours, existing or of the kind we build (client portal, app with AI, integration with HubSpot or ERP), even if none uses it today; (2) what goes into the kit is generic, with no rule from this product or from a client, and the specific part stays in the app as a declaration on top of the kit; (3) no platform service or established library solves it well. A published package costs review, versioning, documentation, a skill, and measurement, and a security package brings permanent responsibility: weigh that in answer (1), without it being a reason to keep in the app what another project could use.

When proposing a new package in the kit, present the three answers to the user before starting.

## References

- `references/roles-and-permissions.md`: required in every app; the two roles it starts with, several roles per person, permissions in code, the screens, and the checks.
- `references/ai-and-assistants.md`: provider, tool registry, usage loop, declarative assistant, defenses, and cost.
- `references/realtime.md`: declared channel, authorization by type, replay, browser client, and limits.
