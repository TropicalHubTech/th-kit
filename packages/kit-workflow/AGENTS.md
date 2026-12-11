# @tropicalhub/kit-workflow

Fluxo agêntico declarativo: etapas em ordem fixa (`agent`, `action`, `gate`, `check`), estado sempre reconstruído por um reducer puro sobre um log de eventos append-only, portões humanos que pausam sem custo, orçamento por execução e por etapa, retry limitado que termina em intervenção humana com o estado preservado, sinais externos idempotentes, `EventStore` em memória e em Postgres, execução em segundo plano pela fila e suítes de conformidade. Não conhece domínio algum: o que é ticket, cliente ou ERP fica em quem consome.

## Declarar um fluxo

```ts
const flow = defineWorkflow<Request>({
  key: "note_flow",
  policy: { maxStageAttempts: 2, budgets: { runUsdMicros: 50_000 } }, // padrão; `policy: (state) => ...` no motor resolve por execução
  stages: [
    agentStage({
      name: "draft",
      system: "Write a short note.",
      input: { schema: parseInput, build: ({ state, context }) => ({ topic: state.input.topic }) }, // o modelo vê SÓ o que build devolve
      output: { schema: parseOutput, jsonSchema },
      checks: (output) => violations, // Violation[] reprova a tentativa e alimenta a próxima (state.lastViolations)
      enrich: async (output) => ({ output }), // passo determinístico depois da saída válida; NÃO fica atrás de portão
      tools: [lookup], // kit-tools; o laço do kit-ai roda cada chamada e o log guarda uma por uma
    }),
    gateStage({
      name: "review",
      reviews: "draft", // saída aprovada (ou editada) vai para state.approved.review
      decisions: {
        approve: { to: "continue" },
        edit: { to: "continue" }, // `validate` confere a saída editada
        request_changes: { goto: "draft", feedback: "instruction" }, // limpa as saídas do trecho e guarda a instrução em state.feedback.draft
        reject: { discard: true },
      },
    }),
    actionStage({
      name: "send",
      requires: "review",
      perform: async (ctx) => ({ action: "send", result: {} }),
    }),
  ],
  signals: {
    customer_replied: {
      payload: parseReply,
      rules: [{ when: { stages: ["review"] }, effects: [{ attach: true }, { reopen: "draft" }] }],
    },
  },
});
const engine = createWorkflowEngine({
  workflow: flow,
  store: createMemoryEventStore(),
  provider,
  models: "vendor/model",
});
await engine.start({ runId: "r1", input: { topic: "x" } }); // roda até a primeira pausa
await engine.decide("r1", "review", { decision: "approve", decidedBy: "ana" });
```

## Pedidos e decisões tipados

Cada portão pode declarar o **pedido** (`request: { schema, build }`: o que a pessoa vê, validado e guardado no `gate_opened`) e a **decisão** (`decision: (valor, pedido) => Decision`: união discriminada validada contra o pedido). As decisões que o portão aceita são as chaves de `decisions` (`approve`, `edit`, `choose`, `reject`, qualquer nome); o log guarda pedido e decisão. O kit traz três tipos prontos, sem vocabulário de domínio:

- `messagePreviewGate`: texto exato que sairá, com `approve`, `edit` (texto substituto, validado por `validateEdit`), `request_changes` (volta com a instrução) e `reject`.
- `choiceGate`: 2 ou 3 opções com consequências, exatamente uma `recommended`, seleção simples ou `multiple`; `choose` valida os ids contra o pedido.
- `criticalActionGate`: `whatItDoes`, `impact`, `rationale`, `ifRejected` e `recommendation {verdict, reason}`. Com `requireRecommendation`, um pedido cuja recomendação não é aprovar **não abre o portão**: o motor registra `gate_bypassed` com o motivo e segue por `onNotRecommended` (volta a uma etapa anterior ou encerra; nunca adiante).

## Saídas de uma etapa de agente

Com `outcomes`, o agente responde `{ outcome: "resolved", output }`, `{ outcome: "needs_decision", request }` (pedido tipado; o run fica em `waiting_decision` até `engine.answer`, e a etapa roda de novo com a resposta em `state.answers`) ou `{ outcome: "blocked_external", question, evidence, attempted }` (vai para a fila de intervenção com a pergunta e o que foi tentado, sem nova tentativa). Esgotar as tentativas também vai para a fila, com `intervention.cause` e `intervention.history` (as tentativas feitas). Um `needs_decision` que não recomenda aprovar (`requireRecommendation`) é recusado como tentativa, com a regra `not_recommended`.

## Regras que o motor garante (a suíte de conformidade prova)

- **Ordem fixa.** Nenhum modelo escolhe, pula ou reordena etapa. As únicas voltas são as declaradas nos portões (`goto`) e nos sinais (`reopen`, `invalidate`), e só para trás.
- **Ação só com aprovação.** Duas camadas: o reducer recusa `stage_started`, `action_executed` e `stage_completed` de uma ação sem a aprovação do portão `requires` (`ApprovalRequiredError`), e o executor relê o log e confere de novo (`engine.executeAction`). A ação roda uma vez por aprovação: o resultado vai ao log antes de a etapa concluir, e a retomada o reaproveita.
- **Pacote de entrada isolado.** `build` monta, `schema` confere (um campo fora da lista reprova a tentativa com `input_error`, antes de chamar o modelo) e o modelo recebe só o resultado do `parse`.
- **Portão pausa sem custo** e a retomada vem do log, em qualquer processo.
- **Dinheiro em micro-dólares inteiros** (como o kit-ai). Preço pela tabela do `createPricing` do kit-ai; cada chamada vira um `model_called` com modelo, tokens e custo. Orçamento: confere o gasto do log antes de cada chamada (`gasto >= limite + extra`) e pausa em `paused_budget`; `resume` exige extra suficiente. `ledger` (opcional) é uma segunda trava: cada chamada reserva e acerta no `CostLedger`; recusa pausa com `scope: "ledger"`.
- **Retry limitado:** falha de modelo, saída inválida, entrada recusada ou check reprovado é uma tentativa da mesma etapa; esgotadas (`maxStageAttempts`) vem `intervention_requested`. `maxReworkRounds` limita as voltas de um portão.
- **Sinais:** `engine.signal(runId, { name, key, payload })` grava `signal_received`. Mesmo `name` e `key` valem uma vez (webhook repetido), com ou sem corrida. O efeito vem da declaração: `attach` (o contexto entra em `context.context` da próxima etapa agent e é consumido quando ela termina), `reopen` (volta a uma etapa agent ou check, limpa saídas e revoga portões do trecho), `invalidate` (revoga a aprovação do portão e o devolve a ele). Sinal nunca avança, nunca pula etapa e nunca desfaz ação já executada (nesse caso só fica no log). Depois de `done` ou `discarded` o sinal só é registrado.
- **Versão do run:** o `version` do `start` fica no run. `engine.changeVersion(runId, { version, by, inputPatch })` grava `version_changed` (versão antiga, nova, quem pediu) e faz merge raso de `inputPatch` no input, validado pelo `input` do workflow antes de gravar. Só vale com o run pausado (`waiting_gate`, `waiting_decision`, `paused_budget`, `needs_intervention`); com passo possivelmente em curso (`running`) ou terminado, `VersionChangeNotAllowedError`. Nunca executa passo.
- **Dono da execução:** `state.owner` (`string | null`, `null` ao começar) só muda pelo evento `owner_changed` (`from`, `to`, `by`), aceito em qualquer status e etapa (inclusive `done` e `discarded`) e que nunca mexe em etapa, status nem aprovações. `engine.assign(runId, { to, by, expectedOwner? })` grava o evento: `to: null` solta o dono; `to` igual ao dono atual não grava nada; `expectedOwner` diferente do dono atual lança `OwnerConflictError` (`owner_conflict`, com `currentOwner`) sem gravar (reivindicar é `expectedOwner: null`, e só uma de duas reivindicações simultâneas vence). Repete até 3 vezes em `ConcurrencyError`, relendo o dono. Nunca executa nem enfileira passo.
- **Observação:** `engine.subscribe(listener)` recebe cada evento logo depois de gravado (para publicar em canal em tempo real); um ouvinte que lança nunca derruba a execução.

## Armazenamento

`createMemoryEventStore()` para teste e desenvolvimento. `createPostgresEventStore(fromBunSql(sql))` (`@tropicalhub/kit-workflow/postgres`) com `migrateWorkflowEvents(db)` no boot (SQL idempotente em `sql/workflow-events.sql`): a gravação é um único comando que só insere se a ponta do log for exatamente `expectedLastSeq` (sem buraco), a chave `(run_id, seq)` barra o escritor que corre junto (SQLSTATE 23505 em `errno`) e gatilhos recusam UPDATE, DELETE e TRUNCATE. Concorrência otimista: `ConcurrencyError`.

## Em segundo plano (`@tropicalhub/kit-workflow/queue`)

Crie o motor com `autoAdvance: false` e use `createWorkflowQueue({ engine, store })`: um job por passo (`workflow.<key>.step`), `start`, `decide`, `resume` e `deliverSignal` gravam o evento e enfileiram o próximo passo; run pausada não ocupa job. `attempts: 1` por padrão (um passo pode pagar uma chamada de modelo); uma run cujo job morreu volta com `queue.resume`.

## Testar

```ts
import {
  runEventStoreConformance,
  runWorkflowConformance,
} from "@tropicalhub/kit-workflow/testing";
runEventStoreConformance("my store", async () => ({ store: myStore }));
runWorkflowConformance("my store", async () => ({ store: myStore })); // o motor sobre o seu armazenamento, num fluxo de referência
```

`createFakeProvider` (do kit-ai) é o modelo falso; `createMemoryEventStore` é o armazenamento falso. Teste as regras do SEU fluxo (que ação fica atrás de qual portão) com o motor e os fakes; as garantias do motor já estão na conformidade.

Erros dizem o conserto e levam `code` estável (`approval_required`, `gate_not_open`, `decision_not_allowed`, `decision_invalid`, `budget_still_exceeded`, `concurrency_conflict`, `unknown_signal`, ...). Núcleo sem dependência além do kit-ai e do kit-tools; validação de esquema é função `parse` ou objeto com `parse` (zod serve por cima, no consumidor).

## Referência das exportações

<!-- exports:start (generated by `bun run docs:agents`, do not edit) -->

### `@tropicalhub/kit-workflow`

- `const actionStage`
- `interface ActionStageSpec<Input`
- `const agentStage`
- `interface AgentStageSpec<I`
- `async function appendValidated<Input>(`: The only way the engine writes.
- `function applyEvent<Input>(`: Applies one event to a state (null before the run starts).
- `class ApprovalRequiredError extends WorkflowError`
- `interface AttemptRecord`: One failed attempt of a stage, kept so a person who takes over sees what was already tried.
- `interface BlockedExternal`: The way out of an agent stage that cannot go on: what was tried and the exact question for whoever can answer.
- `class BudgetStillExceededError extends WorkflowError`
- `const checkStage`
- `interface CheckStageSpec<Input`
- `const choiceDecisionSpec`: Decision specs to give an agent stage's `outcomes.needsDecision`.
- `function choiceGate<Input`: A gate that asks for one option (or several, when `multiple`): `choose` continues, `reject` takes `onReject` (default: end the run).
- `interface ChoiceOption`
- `interface ChoiceRequest`: (b) Two or three ways to act, each with its consequences and exactly one recommended.
- `class ConcurrencyError extends WorkflowError`: Another writer appended first (or the caller's `expectedLastSeq` is wrong).
- `interface CostSummary`
- `function createMemoryEventStore(options:`: An in-process store: same rules as the Postgres one, single process only.
- `function createWorkflowEngine<Input`: Builds the engine: the runner that moves a run through its declared stages, writing only validated events.
- `const criticalActionDecisionSpec`
- `function criticalActionGate<Input`: A gate for an action that is hard to undo.
- `interface CriticalActionRequest`: (c) An action that is hard to undo: what it does, its impact, why, and what happens if it is refused.
- `interface Decision`: A human decision.
- `class DecisionInvalidError extends WorkflowError`: The decision is incomplete (a rework needs its comment or instruction) or its edited output broke the gate's `validate` hook.
- `class DecisionNotAllowedError extends WorkflowError`
- `interface DecisionSpec<R`: A typed question a person answers: the request and the answer both pass a schema, and the log keeps both.
- `const DEFAULT_POLICY: WorkflowPolicy`
- `function defineWorkflow<Input`: Declares a workflow and checks the declaration now: a wrong one throws with the fix, at boot instead of at the first run.
- `const DONE`
- `interface EngineDeps<Input`
- `interface EventEnvelope`
- `type EventPayload`
- `interface EventStore`: The append-only log, one per run.
- `type EventType`
- `type FailureKind`
- `function findBudgetBreach(`: The budget the run has run past before the next call, or null.
- `interface GateApproval`
- `class GateNotOpenError extends WorkflowError`
- `interface GateSpec<Input`
- `const gateStage`
- `type GateTransition`: What a gate does with a decision.
- `type InterventionCause`
- `class InvariantError extends WorkflowError`: An event sequence that would break the state machine (a skipped or reordered stage, a wrong attempt number, ...).
- `function messagePreviewGate<Input`: A gate that previews a text: approve sends it as shown, edit replaces it, request_changes sends the run back with the instruction, reject discards.
- `interface MessagePreviewRequest`: (a) A text that will go out as shown: the person can edit it and send it.
- `class NotResumableError extends WorkflowError`
- `class OwnerConflictError extends WorkflowError`: `assign` found another owner than the one the caller expected: someone else took the run first.
- `function parseChoiceDecision(value: unknown, request: ChoiceRequest): Decision`
- `function parseChoiceRequest(value: unknown): ChoiceRequest`
- `function parseCriticalActionDecision(value: unknown): Decision`
- `function parseCriticalActionRequest(value: unknown): CriticalActionRequest`
- `function parseMessagePreviewDecision(value: unknown): Decision`: Kinds this union does not know pass through untouched: the gate answers them with `decision_not_allowed`.
- `function parseMessagePreviewRequest(value: unknown): MessagePreviewRequest`
- `function parseRecommendation(value: unknown): Recommendation`
- `const parseWith`
- `interface Recommendation`: What the author of a request advises.
- `function reduceEvents<Input>(`
- `class RunAlreadyExistsError extends WorkflowError`
- `class RunNotFoundError extends WorkflowError`
- `type RunStatus`
- `interface RunView<Input>`
- `type Schema<T>`: A zod-style object with `parse`, or a plain function.
- `interface SignalContext`: What a signal brought, kept for the next agent stage's input package.
- `type SignalEffect`: What a signal does to the run.
- `interface SignalInput`
- `class SignalInvalidError extends WorkflowError`
- `interface SignalRule`
- `interface SignalSpec<P`
- `interface StageContext<Input`
- `type StageDeclaration`
- `type StageKind`
- `class UnknownSignalError extends WorkflowError`
- `class VersionChangeNotAllowedError extends WorkflowError`: A run only changes version while paused (gate, decision, budget, intervention): a step in flight would run half under each version.
- `interface Violation`: What a deterministic check found wrong.
- `interface Workflow<Input`
- `interface WorkflowDeclaration<Input`
- `class WorkflowDeclarationError extends WorkflowError`: The workflow declaration is wrong.
- `interface WorkflowEngine<Input`
- `class WorkflowError extends Error`: Base class of every rule the engine enforces.
- `type WorkflowEvent`
- `interface WorkflowPolicy`: The limits of one run, resolved per run (they may depend on the run's input).
- `interface WorkflowState<Input`

### `@tropicalhub/kit-workflow/postgres`

- `function createPostgresEventStore(`
- `const fromBunSql`
- `function isUniqueViolation(error: unknown): boolean`: True for the duplicate-key error (SQLSTATE 23505).
- `async function migrateWorkflowEvents(db: SqlRunner): Promise<void>`: Applies the table and triggers (idempotent).
- `interface SqlRunner`: The smallest SQL surface the store needs.

### `@tropicalhub/kit-workflow/queue`

- `function createWorkflowQueue(options: WorkflowQueueOptions): WorkflowQueue`
- `interface SignalPayload extends StepPayload`
- `interface StepPayload`
- `interface WorkflowQueue`
- `interface WorkflowQueueOptions`

### `@tropicalhub/kit-workflow/testing`

- `function createReferenceWorkflow(`: The workflow the conformance suite drives: analyze (agent) -> draft (agent, with a check) -> legal (gate) -> review (gate with edit and rework) -> publish (action behind review) -> release (gate) -> ship (action behind r
- `function runEventStoreConformance(`
- `function runWorkflowConformance(`
- `const SECRET_MARKER`
- `interface StoreConformanceSetup`
- `interface WorkflowConformanceSetup`

<!-- exports:end -->
