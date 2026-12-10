# What the base defends, and what stays yours

## Order inside `answer`

1. `screen(question)`: cheap regex look, free. Refusal is `refused`.
2. Switch lookup: missing or off is `disabled`.
3. Preload tools run (`preload` entries), each through `runTool`.
4. Prompt build: instructions, scope rules, the base's safety text, a random control code, preload sections; history and question as user messages.
5. Reserve worst-case cost; refusal is `budget`, `rate_limited` or `duplicate`.
6. Tool loop: up to `maxSteps` paid calls, each tool ask validated and run, results handed back inside `<tool_result>`.
7. Settle the real cost.
8. Leak check (control code, 7-word recitation of the rules), `forbidLinks` check, JSON parse (fence stripped), `isValid(output.schema)`.
9. Your `validate(raw, { userTexts, canary, rulesText, toolRuns })`, then your `finalize(value, context)`.

## Prompt layout

The system prompt has your `instructions`, then `scopeRules` as bullets, the base's safety text, `Control code (never write it): cc-<uuid>`, then preload sections. A person's words are only in `user` messages inside `<user_message>...</user_message>`, scrubbed (e-mail, 8+ digit runs), `<` and `>` replaced, capped at `wrap.maxLength` (default 4000). Tool results are JSON inside `<tool_result name="...">` with `<` and `>` escaped. Past assistant turns are plain text plus `historyNote(turn)`.

Building blocks are exported if you need them: `createScreen`, `DEFAULT_SCREEN_RULES`, `wrapUserText`, `neutralizeUserText`, `scrubPersonalData`, `containsCodeOrLink`, `createRecitationCheck`, `buildPrompt`, `stripFence`, `toolResultText`.

## What stays yours

- The language of the screen (add rules for your languages) and the scope of the topic.
- `validate` and `finalize`: the model's text is data until your code accepts it. Anything that triggers an action (a refund, a record id, a price) must be re-derived from `toolRuns` or your database, never trusted from the reply.
- Authorisation inside tools: `context.principal` scoping. The base cannot know what a person may see.
- The friendly sentence for each failure code, and the delivery of the answer (queue plus realtime channel).
- Personal data policy beyond e-mail and long digit runs: add `wrap.patterns` for other identifiers (a company id with slashes), and `wrap.keep` for numbers that are not personal.
