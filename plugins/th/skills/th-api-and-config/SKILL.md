---
name: th-api-and-config
description: Tropical Hub rules for the contract between API and front end (one rule, errors that name the field, identical types, contract test), protection against cross-site request forgery (CSRF), a lean .env (only secrets and what changes per environment), quick access on localhost and staging (sign in as any person without a code), and new projects (ROADMAP.md; the stack and monorepo are in th-bun-monorepo). Use when creating or changing a route, a form that calls an API, validation, an environment variable, a test login, or a new project.
---

## API and front end speak the same language: one contract, one rule, no silent errors

Two recurring contract defects: a front-end rule looser than the API's (e.g., an email with a trailing comma accepted by the browser and rejected with 422), and an API error that does not name the field (the screen shows only "Confira os dados informados"). In every project with an API and a screen (our API and our front end), both sides must talk without noise:

- **One rule, one source.** A validation rule (email, CPF, length, format, range, required) exists only once and both sides use it. In a new project (Bun monorepo, see `th-bun-monorepo`), the front end and the API import the schema (`zod`) from the same contract package, with no copy, and the contract's converter turns the schema error into the API error format. Only in a legacy project with separate repositories does the front end copy the API schema rule **exactly** (same regex, same limits, same definition of "empty"), with a comment pointing to the source file, and a contract test (below) locks out divergence. A front end looser than the API is **should-fix**; a front end stricter than the API (rejecting what the server would accept) is too.
- **The server is the authority and always names the field.** Every validation error (422) returns **which fields** failed and **a stable reason code** (`invalid_email`, `too_short`, `already_exists`), without repeating the value typed (LGPD: never echo CPF, email, password). A single error format across the whole API (e.g., `{ error: { code, message, fields: { email: "invalid_email" } } }`); the front end translates the **code** into the screen's Brazilian Portuguese message (the API does not own screen text, and the text lives in one place only). An error with no identified field on a form route is an API defect (must-fix).
- **The front end always maps.** Every field error goes to the right field (and to the right step, in a multi-step form), with a specific message and the way out. The generic alert exists only for what is not about a field (network, session, service down) and says what to do. An error code the front end does not know falls back to a safe field message ("Confira este campo"), never to the whole-form alert, and logs a warning in the development console so someone completes the map.
- **Identical types and shapes on both sides.** The shape of every response and request (names, nulls, empty lists, dates in ISO UTC, numbers and money) is a type declared and exported by the shared contract package (in a legacy project, generated from the API schema), never rewritten by hand as "more or less the same". An empty list is `[]`, not `null`; an absent optional field is omitted, not an empty string; if the API changes, the type changes and the front-end compiler flags it. Example: a front end that sends `null` for an empty list and an API that responds 422 "Envie uma lista".
- **A contract change is a change on both sides, in the same piece of work.** Whoever changes a route, a field, a rule, or an error code updates the consumer, the type, and the docs in the same PR (or in linked PRs delivered together), and actually checks the other end before saying "done": runs the flow in the browser against the real API, not only each side's tests. A change that would break the production front end in a separate deploy is backward compatible (accepts both old and new) until both are live.
- **A short, rule-based contract test:** a test that feeds the front-end validation rule a set of cases (valid and invalid, including ones that have caused trouble, such as an email with a trailing comma) and checks the verdict against the API schema/rule, so a divergence fails immediately. Applies only to rules the user relies on (CPF, email, phone, date, password, anything the server rejects); no text test.
- **Combined resilience:** an error the server can raise due to a race (a CPF that became unavailable between "Continuar" and the final submit) has a safety net at the final step, with a message as specific as security allows (see anti-enumeration: existing personal data is stated neutrally). Rate limits and wait states (429, "aguarde 30 s") reach the front end with the wait time and become a message and a countdown on screen, never a silent error.
- **Review (PR, refutation):** a form route that returns an error with no field is **must-fix**; a rule duplicated by hand in the front end with no reference to the source and no contract test is **should-fix**; a hand-written type that differs from the real response is **should-fix**; a generic alert where the field is known is **should-fix**. The briefing of every subagent that touches an API or a form repeats this section.

## Lean `.env`: only secrets and what changes per environment

Too many variables in `.env` turn into a list nobody maintains. In any project, `.env` holds **only**:

1. **Secrets** (tokens, passwords, keys, pepper, production database URL with password).
2. **The minimum that really changes between environments** and has no safe default (e.g., the front end's public URL in production).

Always **outside `.env`**:
- **Business rules and editable parameters** (deadlines, validity periods, limits, attempts, texts, lists): a named constant in the code (a single configuration file) and, when the client needs to change it, a setting in the admin interface stored in the database. Never one variable per parameter, and no "env override" for each number.
- **Non-secret identifiers** (email template ids, portal id, queue names, fixed public URLs): a constant in the code or a setting in the UI.
- **What can be derived** from another variable or from the environment (allowed origins from the front-end URL, notifier mode from `NODE_ENV` and the presence of the token, port, cookie name).
- **Development behavior switches** (simple password mode, real email instead of console): a `package.json` script (`dev:easy`, `dev:mail`), never a permanent line in `.env`.
- **What can be configured in the service's UI** (HubSpot, Vercel, provider dashboard) instead of in code.

Rules of thumb:
- A safe default for development goes in the code; only production requires the variable, and the program refuses to start without it, with a clear message.
- Before creating a new variable, ask yourself: is it a secret? Does it change per environment with no safe default? If both answers are no, it is a constant or a setting.
- `.env.example` lists only what `.env` actually needs, each with a short one-line comment; never a list of "available options".
- When working on a project whose `.env` has already grown, trim it in the same piece of work (move to code/UI, delete what is unused) and say what changed. Review (PR, refutation): a new variable that is neither a secret nor changes per environment is **should-fix**.

## Cross-site request forgery (CSRF)

- **The defense comes from the kit's login, with no form token:** a session cookie that is `__Host-`, `HttpOnly`, and `SameSite=Lax`, and every route that changes data checks the origin before reading anything: with `Sec-Fetch-Site`, `cross-site` and `none` are rejected, and `same-site` passes only with the `Origin` on the app's exact list; without the header, the `Origin` on the same list decides. Test and live are sibling domains, and the exact list is what separates them.
- **GET never changes data.**
- **Only what does not use cookies is exempt from the check** (MCP with a key, OAuth token exchange), and the reason is written next to it.
- **The test walks the server's own route table,** never a hand-written list: a new route without the check fails on its own. A route that rejects in some other way goes on a short list, with the reason.

## Quick access outside production

A project with login has, on localhost and staging, a quick entrance: the login screen lists the active people and one click signs in as the chosen one, to test roles and realtime with two accounts. The normal login remains available alongside.

- **On localhost, on by itself. On staging, only with an explicit variable,** and with made-up data: whoever has the link signs in as anyone. **In production, never** turn the variable on; with it on outside localhost, the program warns in the log on every startup.
- **The server decides.** When off, the route responds as nonexistent and the screen carries neither the list nor any trace of it. On localhost, the request must also have come through localhost itself, with no proxy or tunnel in the path.
- The session created is the same as with the normal login, with the same permissions and the same active account; no shortcut that skips the access check.
- Rule test: off responds 404, an inactive person cannot sign in, an outside origin is rejected.

## New project: Bun monorepo and ROADMAP.md

- **Stack and structure:** every new project (API, front end, worker, library) starts as a Bun monorepo, following the `th-bun-monorepo` skill (invoke it before creating any folder). There is no API framework outside Bun, and no package manager other than Bun.
- **Roadmap:** every new project has a `ROADMAP.md` at the root (done, in progress, pending, with the origin of each item) and `AGENTS.md` points to it; mark the item in the same PR that delivers it.
