---
name: th-writing-rules
description: >-
  How to write or edit a Tropical Hub rule, skill, agent or the global instructions (`CLAUDE.md`/`AGENTS.md`): only the instruction, no origin jargon ("regra do usuário", "regra da casa"), no dates in the text (only that of the last change, which is recorded outside the text), no client data (LGPD), no ready-made sentence as an example of text the AI will write (describe what the text contains, never the wording), and where each thing lives (skill, shared rule, annex, agent, built file), in English. ALWAYS use when creating, editing, updating, improving, pruning or reviewing any rule, skill, agent, global instructions (`CLAUDE.md`/`AGENTS.md`) or memory entry, including when the user only asks "lembre disso" (remember this).
---

# Writing rules and skills: only the instruction

When the user asks to "crie uma regra" (create a rule), "salve essa skill" (save this skill), "lembre disso daqui para frente" (remember this from now on) or says to fix an existing rule, the text that stays in the file is **the instruction**, not the story of who asked for it or when.

## 1. No origin jargon

Do not write "regra do usuário" (user's rule), "regra da casa" (house rule), "decisão do dono" (owner's decision), "pedido do usuário" (user's request), "reforçada em" (reinforced on), "caso que originou" (originating case) followed by a date, ticket or client. The rule stands on its own. If the reason helps apply it well, write it in one neutral sentence, with no name or date ("keeps the client from learning that everything is instant").

Wrong: a rule title followed by "regra do usuário" and a date in parentheses.
Right: the title alone, saying what to do ("Flaws you find: fix them, do not list them").

## 2. No dates in the text

No date in the title, in parentheses, in "tested on", "learned on", "research from" or "updated on". The only date that exists is that of the **last change** to each rule, skill or agent, and it stays outside the text: git history records it by itself. Do not write that date by hand.

Exception: a date that is part of the instruction (tool version, deadline of a business rule, example format such as `DD/MM/AAAA`).

## 3. No client data (LGPD)

Rules, skills and agents can be copied to the team and published. Never put in them:
- the name of a client, company or person, a nickname or a job title that identifies someone;
- address, email, phone, domain, CNPJ, CPF;
- ticket number, portal, account, instance, deal or project ID;
- amount, contract, repository or server name that identifies a client.

Use "the client", `<portal id>`, `<ticket>` or a sample number (`12345678`). The case that motivated the rule goes in as a generic scenario ("a client who changed the configuration on their own"), never with the real names. A sample message or command uses invented data.

## 4. Always in English

Everything in `plugins/` is in English: name of the skill, folder, file, script, flag, heading, prose, comment. The agent reads English better, and answers in the language of the person anyway.

- **Portuguese only as a quoted specimen:** what a person would type to trigger the skill, screen text, wording of a message, a forbidden phrase, a field of a Brazilian system. In quotes or backticks.
- **A skill that produces text for a client or end user** says that the text is written in Brazilian Portuguese with correct accents.
- `bun run plugins:check` refuses Portuguese prose and Portuguese names.

## 5. Before saving

1. Reread the new text looking for: client or person names, numbers with 7 or more digits, domains, `regra do usuário`, `regra da casa`, any `dd/mm`.
2. One rule per subject; if a similar rule already exists, edit it instead of creating another.
3. New skill: English name with the `th-` prefix, stored in the project's/team's skills folder and versioned.

## 6. Never a ready-made sentence as an example of text the AI will write

A skill, rule or agent that teaches how to write a message, comment, email, findings report, answer or any text for people contains no ready-made sentence as a model, no "standard opening", no "sample closing" and no list of allowed greetings. Every AI that reads the skill copies the sentence word for word, and all messages start coming out with the same sequence of words, which the reader notices and rejects.

- **Describe what the text needs to contain and in what order** (elements, intent, tone, length), in abstract terms, never the wording. E.g., "say that the reason was found, name both features by what they do, say that each one worked well" instead of a full sentence with blanks.
- **A prohibition may include text:** a list of what NOT to write (worn-out formulas, sentences that sound like an excuse or like blame) is allowed, because it teaches what to avoid. A positive sentence to imitate is not.
- **If an example is indispensable**, use contrast: two or more examples very different from each other, marked as an illustration of the kind of variation, never just one. Prefer describing the variation ("change the order, the vocabulary and the length") to exemplifying it.
- **Code, commands and syntax are an exception:** commands, flags and fixed formats (`--name`, Slack syntax, URLs with `<id>`) may have a literal example, because they must come out exactly the same.
- Before saving, reread the skill looking for quotes with a complete sentence in a positive context ("write", "use", "open with", "for example"). Replace each one with a description.

## 7. Where each thing lives and how the change reaches everyone

Everything lives in the public repository `TropicalHubTech/th-kit`, under `plugins/`. Each project carries a copy, written by `plugins/enable.sh` and committed with it. The copy (`.agents/skills`, `.claude/skills`, `~/.claude/plugins/...`, `~/.codex/skills`, `~/.grok/skills`) is disposable: never edit it.

- **Work skill** (applies in any project): `plugins/th/skills/<name>/SKILL.md`.
- **Routine skill** (Productive, deadlines, meeting minutes, calendar): `plugins/th-routine/skills/<name>/SKILL.md`.
- **Rule that always applies:** `plugins/th/instructions/core.md`. Detail for a single environment: `claude.md`, `codex.md` or `grok.md` in the same folder. After editing, run `bun run plugins:build`; never edit `instructions/built/`.
- **Summary of the interface rules:** `plugins/th/rules/interface.md`. **Agent:** `plugins/th/agents/<name>.md`. **Hook:** `plugins/th/hooks/`, registered in `hooks.json`.
- **A rule that applies to only one project:** in that project's `AGENTS.md` or `.claude/skills/`, not here.
- **A long procedure becomes a skill;** the core keeps the rule, the reason and the pointer to the skill. What a hook already refuses gets one line saying so.
- **Client or personal data** that a skill needs (ids, domains, names) goes in a local file in `~/.config/tropical-hub/`, which the skill says to read. The repository is public and git history does not forget.

**Learned something in the middle of a project and the skill needs to change:**

1. Clone `th-kit` or use the clone that already exists on the machine, update `main` and open a branch. Do not mix it with the project's repository.
2. Edit the skill and run `bun run plugins:check`.
3. Open the pull request in `th-kit`, with title and description in English, saying what the skill now teaches.
4. After the merge, projects update on their own: the next delivery in each one starts with `bash .agents/th/update.sh`, in a commit with only that, and the other devs get it on `git pull`. In the project you are in, run it now. There is no version number to bump: each commit is a version, and what enters `main` reaches everyone without another check.
