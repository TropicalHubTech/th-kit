---
name: th-anthropic-evals-and-pr-governance
description: Decides which AI quality and PR practices apply in each repository (profile recorded in AGENTS.md) and teaches how to apply them - recording agent runs, eval and hillclimbing, measurement by outcome, risk-based PR approval, PR Steward and REVIEW.md calibration with /eval-builder. Use when creating a project with AI, when AGENTS.md has the "Quality profile" (or "Perfil de qualidade") section and the task touches it, when a notice says the section is missing, when modeling a workflow or agent, tuning AI prompt, model, effort or cost, or designing review and approval. Do not use in a project whose profile turns the practice off. Claude Code only invites the person to type /claude-api and /eval-builder; Grok and Codex apply the method without those commands.
---

# Evals, hillclimbing and PR governance

Read this skill before modeling a workflow or agent, tuning prompt, cost, `model` or `effort`, writing `REVIEW.md`, or designing who approves a PR. The `/` commands mentioned here belong to the Claude Code interactive prompt. No agent triggers them from bash.

## 1. What applies in this repository

Not every project needs everything. The criterion below decides, once, and the decision is written in the repository, so nobody forgets it or applies it where it does not fit.

**First step, always:** look for the `Quality profile` section in `AGENTS.md` (older repositories title it `Perfil de qualidade`, with the states `ligado`, `aguardando` and `desligado`). It exists: follow what it says, read here only the parts that are on and ignore the ones that are off. It does not exist: check each criterion in the repository itself (dependencies, Git history, PRs), write the section and proceed.

| Practice | Turn on when | How to check | Where it is |
|---|---|---|---|
| `trace` | The product calls an AI model at runtime | AI SDK dependency in code that ships | section 2, last paragraph |
| `outcomes` | The project is in use by someone | There is production or staging with tickets, bugs or reverts | section 3, first and last paragraphs |
| `evals` | `trace` on and there are already real cases of the task | About 10 real cases or more, with a known right answer | section 2 |
| `review-calibration` | Code comes in through PRs and there are past bugs to measure | 20 PRs that introduced a bug and 20 healthy ones in the history | section 4 |
| `approval-policy` | Approving became a bottleneck | Low-risk PRs sitting and waiting for a person, recurrently, with several authors | section 3 |
| `pr-steward` | Conflicts and the merge queue take up the team's time | Several PRs open at the same time on the same branch, every week | section 3 |

- Project with no AI at runtime and no real use: the whole profile is off. Write it anyway, in one line, and move on.
- AI used only as a developer tool does not turn on `trace` or `evals`.
- New project with AI: `trace` is born with the first model call. Adding it later is expensive and loses the history.
- When in doubt, off. A practice turned on without data to feed it is bureaucracy.

Section format, with one row per practice and the fact that justifies it:

```markdown
## Quality profile

Method: skill `th-anthropic-evals-and-pr-governance`.

| Practice | State | Reason | Revisit when |
|---|---|---|---|
| trace | on | <fact from the repository> | |
| evals | waiting | <what is missing> | <objective condition> |
| review-calibration | off | <fact from the repository> | <objective condition> |
```

`State` is `on`, `waiting` (it applies, but the data is missing) or `off`. A practice that is `on` enters the definition of done: a change that creates an agent step without recording the run is incomplete, and a change of prompt, model or effort with `evals` on only goes in with the before and after score. When the `Revisit when` condition happens, update the row in the same delivery. Only change the profile with a new fact.

## 2. Eval and hillclimbing

A good eval mirrors production. The source, in this order, is a real transcript, a real ticket or bug, cases written by hand by someone who can say why they are hard, and only then a synthetic case anchored in a real example. A case chosen only because today's model fails on it is sampling that model's valley (`adversarial sampling`): it does not go in. User traffic alone tends toward the easy; do not use only that.

The signal needs headroom and low variance. A stronger model and higher `effort` score better. The top, at maximum effort, stays well below 95–100%, except when the goal is only to cut cost or latency while keeping parity. A task that fails in every run, whatever the number of repetitions, is an impossible or ambiguous task, not headroom. Two domain experts reach the same verdict, and the grader only demands what the task states. High variance comes from an ambiguous task, an unstable grader, inconsistent `effort` or residual state (file, git history) that hands over the answer. Each run starts clean.

Grader, the cheapest that fits:

- Closed output (schema, label from a fixed set, passing test): programmatic check.
- Open output: a judge model different from the model under test. The rubric is a binary checklist of verifiable statements (yes or no). A 1 to 5 scale does not go in. If there is a baseline, the judge reads both outputs in random order, without knowing which is the baseline, and picks the better one.
- Before trusting the grader, run it twice on the same output. A verdict that changes means a bad grader. Also separate out timeouts, API errors and truncated responses: that is infra, not model variance.
- Baseline already at about 95% or more: the hillclimb seeks cost or latency with parity, not more quality.

Hillclimbing changes a cheap, attributable surface: system prompt, skill, tool description, `model` and `effort`. An open harness, with too much code per round, is not that surface. A strong goal, even with a saturated eval, is lowering cost while keeping parity. Example of what is worth testing: a smaller model at `low effort`, with a clean prompt, against a strong model at `high effort`.

Protection against overfitting:

- Split the cases into train (visible, to find the cause) and held-out test (hidden, about one third). The agent that raises the eval does not read the test.
- One structural change per round, at the root of the failure, not a wording touch-up. If train rises and test stays flat or drops, revert right away. A regression also reverts. Keep only what rises on both.
- Never paste a raw failure transcript into the prompt. The answer key stays structurally out of the agent's reach.
- Before the first round, the eval noise (how much the score moves by chance alone) has to be smaller than the smallest gain that would be worth the change. If it is not, ask for more repetitions or more cases.
- Two or three rounds without gain: stop editing. Group the remaining train failures by root cause. That is where ambiguous cases, grader errors and variance show up. Only legitimate failures go into another round.
- At the end, the code stays at the version that did best on test for the requested goal. A gain within the noise is not adopted.

An agent or workflow app records, on every run, a structured trace: input, context, tool calls, output, tokens, latency and outcome. That record is the source of the dataset. An event log and a telemetry span do not replace it when they do not keep the call or the content. Secrets do not go in. One client's data does not go into another's eval.

## 3. Code review, risk-based approval and PR Steward

Calibrate reviewer and classifier with real outcomes, not with review opinion. The source is an incident with impact, a recurring public issue, a revert, a fix-forward, a reopened bug and a canary failure. A review comment is subjective and incomplete: it does not become an answer key. The reviewer points out the important problem and the pattern, not every repetition, and does not reopen what was already resolved. The next round looks at what changed.

Layered policy. There is a default policy. A project, client or folder can override it. The central policy still applies over the process: a change to a policy or classifier follows the same path everywhere. Break-glass exists for incident response and only loosens what the policy declares. A single cross-cutting classifier, the same for different products, ends up either too loose or too strict: a per-product override is the way.

High risk, always with a person: credentials and vault, authentication, billing, sensitive or production data, and the critical startup path. Isolate startup and the critical modules in the design, so the rest of the code does not inherit that radius. What does not touch that can come down from a person, with a green signal and a monitor that fires if the outcome metric goes off track. Compliance that requires a person still requires one.

Reapproval by intent. A human approval that asks for a targeted adjustment is not repeated on every push. The new commits need to keep the intent and scope and cannot add risk. If the scope or the risk changed, human approval is required again.

The PR Steward prepares. It resolves merge conflicts, fixes broken tests and, if the target branch is broken, waits for it to be fixed before updating the others. It is forbidden, structurally (no tool, no permission), from approving or merging.

Outer loop, every day: revert, incident, regression in the eval baselines and the other outcomes above. That recalibrates the classifier. The team's trust grows with that loop, not with the announcement of the policy.

## 4. REVIEW.md calibration

Build the set from Git: PRs that introduced a bug later fixed or reverted, and healthy PRs. Target: at least 20 with a bug and 20 healthy. About one third is held out and hidden. In that third only the aggregate score is visible, so the rule is not written on top of the bugs it has already seen.

Always measure both:

- Recall: how many known real bugs the review marked as important (in most runs of that PR).
- Noise: how many unnecessary comments came out on healthy PRs. A comment that the person marks as a real bug does not count as noise.

Before changing the root `REVIEW.md`, run the eval twice without changing anything, to see the natural variation. Keep model, set and auto-update the same between runs. A new rule stays only if the gain exceeds that variation. Otherwise, remove it. The file takes effect on the default branch: the managed review reads the same file.

An approval classifier is tested separately, with the expected answer given by a person for each old PR, and again after tuning the classifier. The classifier output needs to be criterion or ordinal for that test to exist.

## 5. What each agent does

Claude Code has the native commands. Do not try to run them from bash: the person types it at the prompt, confirms, and the usage counts against the allowance. When the moment comes, invite them in one sentence, with the gain of that step:

- `/claude-api build-eval`: there is already a trace, ticket or case for a suite in the repository. If the command does not exist, the person updates Claude Code first (`claude update`, also in their terminal, not through the agent).
- `/claude-api hillclimb`: there is already a validated eval and the goal is to raise accuracy or cut tokens, on prompt, skill, tool description, `model` and `effort`, with the test hidden.
- `/eval-builder`: calibrate `REVIEW.md` against past bugs in Git. `/eval-builder classifier <name>`: test a risk classifier. Prerequisites: Claude Code v2.1.346 or newer, active subscription, no `ANTHROPIC_API_KEY` in that session's environment, telemetry on, and a session model other than Opus 5 (for example Opus 5.6). Full git history, with a fix or revert. An organization with HIPAA enabled does not have the command. On native Windows, the review asks for Git Bash.

Grok, Codex and any other agent do not have `/claude-api` or `/eval-builder`. Do not invent those commands and do not say you will run them. Apply this skill in the code and the documentation: clean trace, programmatic grader or binary rubric with train and test, high-recall and low-noise `REVIEW.md`, layered policy and a PR Steward with no approval and no merge.
