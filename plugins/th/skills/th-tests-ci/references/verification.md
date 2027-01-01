# Verify

Verifying means running the change, not rereading the code. Deliver evidence (command and result), never just "it works". A check that the change itself can alter in order to pass is not a check.

## 1. Discover the repository (do not assume commands)

- **Package manager from the lockfile:** `bun.lock`/`bun.lockb` (bun), `pnpm-lock.yaml` (pnpm), `yarn.lock` (yarn), `package-lock.json` (npm); `Gemfile.lock` (bundler); `uv.lock`, `poetry.lock`, `requirements*.txt` (Python); `Cargo.toml` (cargo); `go.mod` (go). More than one lockfile: work out which one is official (README, CI, `packageManager` in `package.json`) instead of picking one.
- **Available scripts:** the `scripts` field of `package.json`, `Makefile`/`justfile`, `bin/`, `Rakefile`, `pyproject.toml`, and what CI runs (`.github/workflows`). What CI runs is the minimum that has to pass. Also read the project's `AGENTS.md` and `CLAUDE.md`.
- Use the command the project already defines for test, typecheck, lint, formatting, and build. If one of them does not exist, say "não existe" (does not exist) instead of inventing a command.

## 2. Choose the checks that apply to the change

| Change | Check |
|---|---|
| Any code | related tests, typecheck, lint, and build, cheapest first |
| Behavior the user sees | run the application and walk through the flow (step 4); E2E test only if it is a critical end-to-end flow |
| Function with a clear invariant (calculation, money, parsing, encode/decode, idempotence, optimization that must equal the simple version) | property test: JS/TS `fast-check`, Python `Hypothesis`, Rust `proptest`. Generated cases do not carry the bias of whoever wrote the code |
| Migration, rewrite, optimization | differential test: the old version is the oracle; the same inputs to both (generated or a real sample), normalizing irrelevant noise (whitespace, order); every difference is investigated or goes on a list of approved changes |
| Only text, style, or configuration without a compatibility promise | no new test; confirm that nothing existing broke |

Do not create a test just to prove that verification happened: follow the "Test only what protects a rule" rule in the global instructions (`CLAUDE.md`/`AGENTS.md`): test only what protects a rule someone relies on; never test absence.

## 3. Run, cheap first

1. Formatting and lint, then typecheck, then related tests, then the full suite if the change is broad, then build.
2. Read the whole output. Warnings, info, and suggestions count as pending work, not just errors.
3. On failure: fix the **cause** and run again. After **three failed attempts at the same check, stop and ask for help**, saying what you tried and what you saw.

## 4. Run it as a QA would (when there is a way)

- Start the application with the project's script (`dev`, `start`) and use it: web through the browser (Chrome extension or Playwright), API with real requests, CLI with real input, mobile or desktop by whatever means exists. PR to `homolog` (staging): the address is the preview of that commit (`th-staging-preview`), not localhost or the shared host.
- Walk the main path and its neighbors: empty state, error, extreme input, repeating the action, going back. Capture the screen or the response and actually look at it.
- Respect the machine's memory limit (warning from the `ram-watch` hook) and stop what you started when you finish.
- Could not run it (no environment, credential, or external dependency)? Say so explicitly. Never present it as verified.

## 5. Flaky test

Do not skip it, do not retry automatically until it passes, do not add `sleep`. Investigate the cause (test order, timing, shared state, network, clock). No cause found: remove the test and document the reason in the answer and in the commit.

## 6. Do not touch the judge

Do not change tests, lint or type configuration, or verification rules to make the change pass, unless the user explicitly asks. A test that looks wrong: say why and ask. Only exception: a test that covered a behavior the user asked to remove (delete it, find who still used the behavior, and run what is left).

## 7. Report (fixed format, short)

Write it in Brazilian Portuguese, with these labels:

- **Rodei** (I ran): `comando` (command) → result (passed/failed, counts), one per line.
- **Executei a aplicação** (I ran the application): what I walked through and what I saw (or "não executei: motivo" (not run: reason)).
- **Não rodei ou não consegui** (did not run or could not): what went unverified and why.
- **Risco restante** (remaining risk): in one sentence.

Reference: https://claude.dev/blog/how-the-claude-code-team-thinks-about-verification/

## 8. Gaps: close them in the same delivery

A gap is what you know was left unproven. Close it: run it, break the rule in a disposable copy and watch the test fail, or bring the coverage to the level that owns the rule. Trusting another branch, agent, or commit without repeating the check does not close it. Only a client decision or a resource you do not have stays open, said in one line after trying. The "o que verifiquei" (what I verified) section of the report lists what was proven and how.

## 9. Zero warnings, zero info, zero suggestions

Any output that is not green goes into the work (warn, info, suggestion, deprecation). Fix it in the same PR, even in a file that is not yours and even if it was already in the base. Proven false positive: suppress it on the line, with the reason; never turn off the project's rule. "Só 2 infos antigas" (just 2 old info messages) is pending work.
