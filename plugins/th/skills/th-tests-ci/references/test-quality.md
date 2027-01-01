# Auditoria de qualidade de teste

Um teste vale a pena quando falha numa regressão realista de um contrato: comportamento em que usuários ou chamadores confiam. Julgue cada teste por isso. Cobertura, quantidade e ter sido escrito primeiro não contam. Uma suíte pequena cujas falhas apontam defeito real é melhor que uma grande; não peça mais testes por padrão.

Chame um teste de fraco só quando a evidência mostrar que ele não protege contrato nenhum ou custa mais para manter do que protege. Se faltar contexto para julgar, diga isso em vez de presumir que o teste vale pouco.

## O que ler

Comece pelos testes em revisão e leia só o que precisar para julgá-los:

- the implementation under test and its public or user-visible behavior
- important branches and failure paths
- fixtures, mocks, factories, snapshots, and helpers
- existing tests for the same behavior
- the PR intent, bug report, or known regression when available
- the commands, selection rules, and prerequisites that decide whether the tests run
- external boundaries: database, API, auth, queue, filesystem, time, randomness, network

Keep reading only while a test's claimed behavior, a real dependency, a risky branch, or nearby stronger coverage is unclear.

## Método

Para cada teste ou grupo, responda:

1. Que contrato ele diz proteger?
2. O que ele protege de fato?
3. Que regressão realista o faria falhar, e essa regressão importaria?
4. O contrato pode quebrar com o teste ainda passando?
5. Uma refatoração inofensiva pode quebrá-lo?
6. Ele afirma um resultado em que chamadores confiam, ou só que o artefato da mudança está presente (arquivo, chave, opção, chamada, linha)? Teste que só crava o diff não protege contrato; teste de regressão que falha quando o comportamento corrigido quebra de novo, protege.
7. O nível está certo: unitário, integração, contrato, ponta a ponta, ou nenhum?
8. A validação alegada de fato o rodou nas condições relevantes?

### Testes alterados

Compare what the tests protected before and after the change: which realistic regression did the old test catch that the new one accepts? Read changed assertions, fixtures, mocks, snapshots, skips, and configuration together. Lost protection is acceptable only when the contract changed by decision or the old test was shown to be wrong. A changed interface alone does not justify dropping its failure cases.

When behavior is removed, the tests deleted with it are not lost protection. Check that the remaining suite still covers what depended on the removed area.

### Conferir sensibilidade

When it is unclear whether an important test would fail on the regression it claims to catch, use existing failing-before evidence or run it against a known broken version. If introducing a temporary defect would settle the question, do it in a disposable copy, keep the test unchanged, restore the copy, and report what you saw. Do not modify the reviewed checkout or require mutation-testing infrastructure. A test that passes against a defect is disproved only for that defect.

## Classificar

- **Keep**: protects a contract and fails on a realistic regression.
- **Fix**: useful intent, weak execution. Rewrite it around observable behavior or the risky boundary.
- **Cut**: protects no contract, or costs more to maintain than it protects and has no intent worth rewriting. Includes redundant, tautological, and coverage-only tests, and tests of static content, copy, navigation structure, or non-critical configuration that encode no compatibility promise.
- **Add**: a contract is untested and a realistic regression is plausible. Do not recommend Add for removals, design exploration, prototypes, static content, copy, or configuration, unless the configuration carries a compatibility promise that callers rely on.

## Padrões para investigar

Cada padrão é motivo para olhar de perto, não para cortar sozinho. Confirme o contrato, a regressão que o teste pega ou deixa passar e o custo de manutenção antes de recomendar mudança. Mantenha o padrão que dá evidência útil do contrato.

- **Absence assertions.** A test that a feature, route, option, menu entry, or default no longer exists protects no contract and should be cut, unless the absence is itself promised, such as an endpoint being unreachable without authentication or a destructive action being off by default.
- **Call, count, and ordering assertions.** Keep them when the interaction is the contract, such as sending exactly one message for duplicate submissions or following a required protocol sequence. Cut or fix them when they freeze private helper calls while the promised outcome could still fail.
- **Constants and fixtures.** Keep checks of published formats, protocol values, and compatibility requirements. Cut assertions that compare fixture-controlled values with themselves or repeat non-critical configuration. A wrapper or getter can own behavior worth testing; judge it by that behavior.
- **Snapshots.** Keep them when they protect a stable, meaningful output and changes get semantic review. Investigate noisy incidental output, contract changes nobody noticed, and bulk snapshot updates that accept a regression. Using a snapshot is not by itself a weakness.
- **Mocks and other doubles.** Keep them when they isolate a contract or control a failure condition. Flag them when they replace the behavior under test or hide broken integration, persistence, or transformation that the test claims to verify.
- **Setup and capability selection.** Flag fixtures that initialize state, enable features, or supply configuration that the supported workflow does not guarantee. Tests of a valid prepared state can stay, but they do not prove readiness or availability. A suite can test error handling thoroughly while the successful path is untested or broken.
- **Execution gaps.** Inspect opt-ins, skips, expected-failure markers, and required infrastructure. A suite that the validation command does not run cannot support a success claim. Recommend that required deterministic tests run in the required command and fail visibly when a prerequisite is missing; keep optional live-service checks explicit.
- **Calculated expectations.** Check that the expected value is derived independently of the implementation. Repeating the implementation's calculation hides its bugs. A computed expectation is fine when it comes from the contract.
- **Overlapping or internal tests.** Compare what the tests check before calling them redundant or implementation-bound. Keep internal tests that catch important failures other tests miss. Flag assertions on private structure when harmless refactors break them or real regressions still pass.
- **Tests on an old API.** Check whether a replaced production API or adapter survives only because tests still use it. Find other callers and compatibility requirements before recommending removal. If the old API is no longer needed, classify useful tests as Fix and move them to the replacement while checking the same behavior. An internal interface that has not been replaced and is reached directly only by tests is a complexity question; here, judge its tests by the behavior they protect.
- **Failure and timing coverage.** Flag missing failure paths, sleeps, and uncontrolled timing when they can hide a realistic defect or make results unreliable. Do not demand every edge case because it exists.

## Saída

Lead with the verdict. Keep only the evidence that justifies each classification; leave out repeated test summaries and generic testing advice.

Group repeated weaknesses by the mechanism that loses protection or adds maintenance cost, with representative examples and the affected test groups. Keep classifications separate when their contracts or evidence differ; shared syntax is not a reason to merge findings.

Use only the sections that add information:

- **Verdict**: strong (no material gaps), good enough (gaps that do not need work now), mixed, under-tested, implementation-bound, or mostly noise.
- **What is protected**: contracts the tests currently cover.
- **Biggest problems**: prioritized issues with examples and recommendations.
- **Keep / Fix / Cut / Add**: concrete classifications.
- **Highest-value next changes**: the smallest set of edits that improves confidence.

If the tests are strong, say so and name the remaining blind spots. Ask only when missing context prevents judging what a test protects.

## Quando outra skill chama esta

Stay within the scope the caller names, and leave the tests unedited. Follow the caller's rules for disposable copies and other resources, such as who creates them and where. Return the classifications with their evidence, in the caller's return format when it gives one; the caller decides what to report and how.

## Editar testes

Edit tests only when the user explicitly asks. When editing, preserve tests that protect contracts, rewrite weak tests around observable behavior, remove tests that are redundant, misleading, brittle, or protect no contract, and add focused regression tests for important risks. Run the most relevant test command when available; otherwise explain the next best check.

Change an expectation only when the requirement changed or the old test was shown to be wrong. Preserve the protected cases when adapting interfaces or setup. If a corrected test exposes a production defect, leave it failing and report it; test cleanup does not authorize a production fix or a weakened expectation. Report passed, failed, skipped, and unable-to-run outcomes separately.

## Limites

- Do not defend a test because it exists.
- Do not require a test for every line or helper, or treat unit testing as mocking everything.
