# th-kit

**Declare a feature. O kit entrega o resto.** Bases em Bun puro para fila de jobs, e-mail, IA com ferramentas, fluxos agênticos com portões humanos, MCP e tempo real, com zero dependência nos núcleos, SDK de cliente e suítes de conformidade.

Cada base nasceu em produção e só entra aqui depois de provar a segunda aparição. A feature é uma declaração; o que não muda entre duas features mora aqui, uma vez.

## Pacotes

| Pacote | O que entrega | gzip |
| --- | --- | --- |
| `@tropicalhub/kit-tools` | `defineTool`, registro e `runTool`: a ferramenta declarada uma vez, com validação de entrada e saída e acesso | 1,4 KB |
| `@tropicalhub/kit-ai` | provedor (gateway HTTP e falso), livro de custo (memória e Postgres), laço de ferramentas, defesas contra abuso, `defineAssistant`, suíte de abuso | 8,4 KB |
| `@tropicalhub/kit-mcp` | servidor MCP sobre `Bun.serve` a partir das mesmas ferramentas: `initialize`, `tools/list`, `tools/call`, autenticação, limites | 3,3 KB |
| `@tropicalhub/kit-realtime` | canais declarados, autorização por tipo, hub para `Bun.serve` alimentado por outbox (LISTEN/NOTIFY), retomada sem perda, limites | 4,6 KB |
| `@tropicalhub/kit-realtime-client` | cliente de navegador e Bun: reconexão com recuo, retomada, polling de reserva, tipagem por canal | 2,1 KB |
| `@tropicalhub/kit-queue` | fila de jobs sobre Postgres: `defineJob`, reivindicação `SKIP LOCKED` em um comando, lease com batimento, recuo com jitter, pool por fila, recorrentes (cron ou intervalo) sem duplicar entre instâncias, driver em memória, suíte de conformidade | 7,4 KB (núcleo) + 2,5 KB (`/postgres`) |
| `@tropicalhub/kit-mail` | provedores (Resend por HTTP, e-mail transacional do HubSpot, SMTP de desenvolvimento, fake), `defineMailTemplate`, layout responsivo com gêmeo em texto, supressão, descadastro e envio pela fila com limpeza do payload | 6,9 KB (núcleo) + 2,0 KB (`/queue`) |
| `@tropicalhub/kit-workflow` | fluxo agêntico declarativo: etapas `agent`, `action`, `gate` e `check` em ordem fixa, estado por reducer sobre log append-only (memória e Postgres), portões humanos, orçamento, retry limitado com intervenção, sinais externos idempotentes, execução pela fila, suítes de conformidade | 8,0 KB (núcleo) + 1,0 KB (`/postgres`) + 0,8 KB (`/queue`) |
| `@tropicalhub/kit-react` | `RealtimeProvider`, `useChannel`, `useRealtimeStatus` | 0,5 KB |


## Declare um assistente

```ts
import { defineAssistant } from "@tropicalhub/kit-ai";
import { checkStock } from "./stock-tool";

export const stockHelper = defineAssistant<{ reply: string }>({
  key: "stock-helper",
  schemaName: "stock_reply",
  instructions: "You are a concise helper for a tool shop. Use the tool to answer.",
  scopeRules: ["Only talk about stock."],
  audience: "public",
  tools: [{ tool: checkStock }],
  output: { schema: replySchema, validate: parseReply, forbidLinks: true },
  limits: { maxSteps: 3, maxOutputTokens: 200, temperature: 0.2, historyLimit: 6 },
  defaults: { enabled: true, monthlyCeilingUsdMicros: 5_000_000, scopeCeilingUsdMicros: 500_000, subjectHourlyLimit: 20, subjectDailyLimit: 100 },
});
```

Persona, limites de custo e escopo são dados; o laço, a reserva de custo, a defesa contra instrução vinda do usuário e a verificação de vazamento são do kit. Teste: `runAbuseSuite` (`@tropicalhub/kit-ai/testing`).

## Declare um canal

```ts
import { createChannelRegistry, defineChannel } from "@tropicalhub/kit-realtime";
import { defineChannelFormat } from "@tropicalhub/kit-realtime/protocol";

export const orderFormat = defineChannelFormat<{ "order.shipped": { carrier: string } }>({
  kind: "order", prefix: "order:", key: "token", events: ["order.shipped"],
});

export const channels = createChannelRegistry([
  defineChannel(orderFormat, { by: "token", exists: (key) => isKnownOrder(key) }),
]);
```

O hub nunca é editado. O cliente recebe `order.shipped` tipado (`subscribeTo`), e `runChannelAuthorizationMatrix` testa quem pode ou não assinar.

## Declare um job e um e-mail

```ts
import { createWorker, defineJob, defineRecurring } from "@tropicalhub/kit-queue";
import { createPostgresDriver, enqueueJob, fromBunSql } from "@tropicalhub/kit-queue/postgres";
import { createResendProvider, defineMailTemplate, mailLayout } from "@tropicalhub/kit-mail";
import { createMailer } from "@tropicalhub/kit-mail/queue";

export const chargeCard = defineJob({
  kind: "card.charge", queue: "external", schema: parseCharge, // attempts: 1 (padrão): nunca repetido sozinho
  handler: async ({ payload, signal }) => gateway.charge(payload, { signal }),
});
const receipt = defineMailTemplate({
  key: "receipt", subject: "Seu recibo", requiredProps: ["link"],
  render: ({ link }) => mailLayout({ title: "Recibo", lang: "pt-BR", blocks: [{ type: "button", label: "Ver recibo", url: link }] }),
});
const mailer = createMailer({ provider: createResendProvider({ apiKey }), from: "Loja <nao-responda@example.com>", templates: [receipt] });

await sql.begin(async (tx) => { /* sua mudança */ await enqueueJob(fromBunSql(tx), chargeCard, { orderId }); });
await createWorker({
  driver: createPostgresDriver({ url }), jobs: [chargeCard, mailer.job],
  queues: { default: 4, external: 2, mail: 4 }, // um laço e um pool por fila
  recurring: [defineRecurring({ name: "nightly", job: cleanup, cron: "0 3 * * *", timeZone: "America/Sao_Paulo", payload: {} })],
}).start();
```

O job nasce na transação da mudança; o worker reivindica em lote com `SKIP LOCKED`, renova a lease, recua com jitter e solta o que sobrou ao desligar. O e-mail é um job: as props sensíveis (um link de redefinição) são apagadas quando ele sai. Testes: `createMemoryQueue`, `createFakeClock`, `createFakeMailProvider` e `runQueueConformance`.

**Provedores de e-mail: comece com o Resend, migre para o HubSpot quando o cliente contratar o complemento.** Trocar `createResendProvider({ apiKey })` por `createHubspotTransactionalProvider({ accessToken, emailIds: { receipt: 4126643121 } })` é a única mudança: modelos, fila, supressão, descadastro e o código do app ficam iguais. O HubSpot envia um e-mail transacional já publicado no portal (tipo de assinatura "Transactional", só pela tela, com o escopo `transactional-email`), então a ponte é um mapa chave do modelo para id do e-mail, com as props como `{{ custom.nome }}`; o `createMailer` recusa na subida um modelo sem id. A diferença é de layout: no modo mapeado o visual é o modelo do HubSpot; no modo `envelopeEmailId` um único e-mail do HubSpot recebe o assunto e o corpo que o kit já renderizou. Anexo não é aceito (erro permanente claro), `tags` e cabeçalhos não existem, vários destinatários viram um envio cada, e a chave de idempotência vira o `sendId`. Passo a passo e limites no README do `kit-mail`.

## Declare um fluxo com portão humano

```ts
import { actionStage, agentStage, createWorkflowEngine, defineWorkflow, gateStage } from "@tropicalhub/kit-workflow";

const noteFlow = defineWorkflow({ key: "note_flow", stages: [
  agentStage({ name: "draft", system: "Write a note.", input: { schema: parseInput, build }, output: { schema: parseNote } }),
  gateStage({ name: "review", reviews: "draft", decisions: { approve: { to: "continue" }, request_changes: { goto: "draft", feedback: "instruction" } } }),
  actionStage({ name: "send", requires: "review", perform: sendNote }),
] });
```

O modelo vê só o pacote de entrada que a etapa monta; o portão pausa sem custo; a ação só roda depois da aprovação (o reducer e o executor conferem, cada um por conta própria); o estado é sempre `reduceEvents(log)`. Testes: `runWorkflowConformance` e `runEventStoreConformance`.

## MCP a partir da mesma ferramenta

```ts
import { createToolRegistry } from "@tropicalhub/kit-tools";
import { serveMcp } from "@tropicalhub/kit-mcp";

serveMcp({
  name: "stock-server", version: "0.1.0",
  registry: createToolRegistry([checkStock, myOrders]), // os mesmos objetos do assistente
  authenticate: (request) => sessionOf(request), // { principal } ou null
});
```

A mesma recusa e a mesma resposta nas duas portas (teste de paridade em `examples/`).

## Como as peças se encaixam

```mermaid
flowchart LR
  T[defineTool] --> AI[kit-ai: assistente]
  T --> MCP[kit-mcp: servidor MCP]
  AI -- resposta --> OUT[(outbox Postgres)]
  OUT -- LISTEN/NOTIFY --> HUB[kit-realtime: hub]
  HUB -- um publish nativo --> CL[kit-realtime-client]
  CL --> RE[kit-react]
  Q[kit-queue: worker] --> ML[kit-mail: Mailer]
  Q -- outcome tipado --> OUT
```

Detalhes e o diagrama de sequência em `docs/architecture.md`.

## Instalar

```bash
bun add @tropicalhub/kit-tools @tropicalhub/kit-ai @tropicalhub/kit-realtime @tropicalhub/kit-queue @tropicalhub/kit-mail
```

Cada pacote é independente: instale só os que usar. As migrações SQL vêm dentro dos pacotes: `sql/ai-ledger.sql`, `sql/realtime-outbox.sql` e `sql/queue.sql`.

## Desempenho

Hub contra o laço ingênuo (2000 sockets reais, mediana de 3 execuções, Ryzen 5 4500, Bun 1.4.5):

| | Laço por socket | Hub |
| --- | --- | --- |
| Entregas por segundo (rajada) | 101.870 | 1.366.715 |
| CPU de servidor por evento | 19,6 ms | 35,6 µs |
| Memória por socket | 4,4 KB | 7,3 KB |

Sobrecarga do laço de IA: 0,6 µs por resposta e 1,1 µs por passo de ferramenta. Fila (Postgres 17, 20 mil jobs): 1,4 mil jobs por segundo com 1 processo worker, 4,1 mil com 4 e 5,6 mil com 16; latência de enfileirar até começar p50 3 ms e p99 9 ms (`bun run bench:queue`). Método, todos os números e os orçamentos de tamanho (que quebram o CI) em `docs/performance.md`.

## Versionamento e manutenção

Versões por changesets (`bunx changeset`); veja `.changeset/README.md`. Corrigir aqui, nunca contornar no projeto: `docs/improvement-loop.md`.

## Para agentes

Cada pacote traz `AGENTS.md` (guia) e `llms.txt`; a raiz traz `llms.txt` e `llms-full.txt`, gerados do código (`bun run docs:agents`).

## Desenvolvimento

```bash
bun install
bun run verify   # tipos, lint, formato, genericidade, docs, testes com Postgres, tamanho
bun run bench    # benchmark manual (hub e IA)
bun run bench:queue  # benchmark da fila (contêiner Postgres descartável)
```

Testes com Postgres usam Docker (`postgres:17-alpine`) ou `TEST_DATABASE_URL`.

## Licença

[MIT](./LICENSE).
