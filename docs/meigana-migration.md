# Como a Meigana passa a consumir o kit

Este roteiro foi **derivado da leitura** do código da Meigana (somente leitura, nada foi alterado nem executado lá). Ele descreve o caminho; quem executa confere cada passo contra a suíte da Meigana. Os nomes de arquivo da Meigana abaixo são os pontos de partida vistos na leitura.

## 1. Instalar (GitHub Packages)

Na raiz da Meigana, `bunfig.toml`:

```toml
[install.scopes]
"@tropicalhubtech" = { token = "$GITHUB_TOKEN", url = "https://npm.pkg.github.com" }
```

`GITHUB_TOKEN` é um token com permissão `read:packages` (no CI, o `GITHUB_TOKEN` do workflow com `permissions: packages: read`). Dependências, no `package.json` do pacote que consome:

```json
{
  "dependencies": {
    "@tropicalhubtech/kit-tools": "^0.1.0",
    "@tropicalhubtech/kit-ai": "^0.1.0",
    "@tropicalhubtech/kit-realtime": "^0.1.0",
    "@tropicalhubtech/kit-queue": "^0.1.0",
    "@tropicalhubtech/kit-mail": "^0.1.0"
  }
}
```

No `apps/web`: `@tropicalhubtech/kit-realtime-client` e `@tropicalhubtech/kit-react`. No servidor MCP, se a Meigana o expuser: `@tropicalhubtech/kit-mcp`.

Escopo: o GitHub Packages exige que o escopo do npm seja igual ao dono (minúsculas) da organização que publica; por isso os pacotes usam `@tropicalhubtech` (organização `TropicalHubTech`).

## 2. IA (`packages/ai` da Meigana)

| Hoje na Meigana                    | Passa a ser                                                                                 |
| ---------------------------------- | ------------------------------------------------------------------------------------------- |
| provedor, gateway, falso           | `@tropicalhubtech/kit-ai` (`createGatewayProvider`, `createFakeProvider`, `loadAiProvider`) |
| preços e custo em micro-dólares    | `createPricing`                                                                             |
| livro de custo no Postgres         | `createPostgresLedger` (`@tropicalhubtech/kit-ai/postgres`) + `sql/ai-ledger.sql`           |
| laço de ferramentas, defesas, tags | `defineAssistant` + `answer()`                                                              |
| suíte de abuso                     | `runAbuseSuite` de `@tropicalhubtech/kit-ai/testing`                                        |

Passos:

1. A Ana vira uma chamada a `defineAssistant({ key, instructions, scopeRules, audience, tools, output, limits, defaults })`. Persona, regras de escopo e texto ao cliente continuam na Meigana, em português; o kit não tem texto de produto.
2. As ferramentas viram `defineTool` (`@tropicalhubtech/kit-tools`) com `access` `"public"` ou `"authenticated"`. O contexto traz `principal` (id da sessão), nunca vindo dos argumentos.
3. As tags de entrada do usuário e de resultado de ferramenta no prompt passam a ser `<user_message>` e `<tool_result>` (eram em português). Prompts salvos ou testes que citam as tags antigas mudam junto.
4. Fuso do mês de custo: passar `monthTimeZone: "America/Sao_Paulo"` ao livro (era fixo no código; agora é opção, padrão UTC).
5. Migração do livro de custo (única mudança de banco do passo): a coluna `advisor_chat_id` vira `scope` e entra a coluna `subject` (para o limite por pessoa por hora e dia). Há duas opções, a decidir pela Meigana: renomear com `ALTER TABLE ... RENAME COLUMN` e adicionar `subject` (preserva o histórico), ou criar as tabelas do kit e migrar as linhas com um `INSERT ... SELECT`. A primeira é o caminho curto.
6. Rodar `runAbuseSuite` contra a Ana na suíte da Meigana, com o provedor falso.

Fica na Meigana: persona, textos, tabela de mensagens do chat, painel `/admin/assistentes` (liga e desliga e escolha de modelo leem o `getSwitch`/`update` do livro), ferramentas de catálogo e de pedido.

## 3. Tempo real

| Hoje na Meigana                                                   | Passa a ser                                                                                                                         |
| ----------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| arquivos de protocolo no pacote de contrato                       | `@tropicalhubtech/kit-realtime/protocol` (`defineChannelFormat`)                                                                    |
| canais, assinatura e autorização na API (`apps/api/src/realtime`) | `createChannelRegistry` + `defineChannel` (tipos de autorização `token`, `same_user`, `owner`, `owner_or_admin`, `admin`, `public`) |
| hub, retomada, batimento, limites                                 | `createRealtimeHub` com `createPostgresOutbox`                                                                                      |
| tabela `realtime_events` e gatilho                                | `sql/realtime-outbox.sql` (idempotente, mesma forma; não exige migração)                                                            |
| `packages/client` (reconexão, retomada, polling)                  | `@tropicalhubtech/kit-realtime-client`                                                                                              |
| ganchos de React do `apps/web`                                    | `@tropicalhubtech/kit-react`                                                                                                        |

Passos: declarar cada canal com `defineChannel` e a verificação de existência/dono como função (`sqlCheck` monta a consulta a partir de SQL); ligar o hub ao `Bun.serve` da API (`hub.upgrade` e `hub.websocket`); trocar `INSERT` no outbox por `appendEvent(tx, ...)` na mesma transação da mudança; no web, trocar o cliente interno por `createBrowserRealtimeClient` e os ganchos por `useChannel`/`useChannelEvents`. O teste de autorização por canal passa a ser `runChannelAuthorizationMatrix`.

## 4. Fila (`packages/queue` e `apps/worker`)

| Hoje na Meigana                                                                                                                                                              | Passa a ser                                                                                                                                                                       |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `enqueueJob` e `enqueueKind` em `packages/queue`                                                                                                                             | `enqueue(store, job, payload, opts)` e, dentro de transação, `enqueueJob(fromBunSql(tx), job, payload)` (`@tropicalhubtech/kit-queue/postgres`)                                   |
| `JobDefinition` + `JobRegistry` em `apps/worker/src/queue/types.ts`                                                                                                          | `defineJob({ kind, queue, schema, handler, attempts, backoff, timeoutMs, sensitivePayload, onOutcome })` + `createWorker({ jobs })` (o registro é montado e validado dentro dele) |
| `retry: { baseDelayMs, maxDelayMs }` (ausente = uma tentativa)                                                                                                               | `attempts` (padrão 1 = nunca repetido) e `backoff: { baseMs, maxMs }`                                                                                                             |
| `JOB_MAX_ATTEMPTS`, `JOB_QUEUE_OF` no contrato                                                                                                                               | o próprio `defineJob` (`attempts`, `queue`); o tipo do payload vem do `schema`                                                                                                    |
| `store.ts` (`claimJob`, `renewLease`, `completeJob`, `requeueJob`, `failJob`, `releaseJob`, `recoverStaleJobs`, `retryDeadJob`, `countUnhandledQueued`, `purgeFinishedJobs`) | `createPostgresStore(db)` (mesmos comandos guardados por `locked_by` e `status`)                                                                                                  |
| `QueueRunner` (`runner.ts`) e `Worker` (`worker.ts`)                                                                                                                         | `createWorker` (um laço e um pool de `concorrência + 1` por fila, mais um pool de sistema)                                                                                        |
| `QUEUE_CONCURRENCY`, `TIMING`                                                                                                                                                | opções `queues: { default: 4, mail: 4, external: 4, ai: 2, exports: 1 }` e `timing`                                                                                               |
| `cron/scheduler.ts` com `Bun.cron` e chave `cron:nome:minuto`                                                                                                                | `defineRecurring({ name, job, cron, timeZone: "America/Sao_Paulo", payload })` (chave `recurring:nome:tick`)                                                                      |
| `PermanentJobError`, `RetryLaterError`, `setErrorReporter`                                                                                                                   | as duas classes vêm do kit; `reportError` vira a opção `onError` do worker                                                                                                        |
| fila `ai` separada e chamada paga em uma tentativa                                                                                                                           | `queues: { ai: 2, external: 4 }` e `attempts: 1` (o padrão)                                                                                                                       |

Passos:

1. Rodar `sql/queue.sql` (idempotente). A tabela `jobs`, os índices e o gatilho `notify_job_enqueued` têm a mesma forma de hoje, então **não há migração de dados**; a coluna `updated_at` continua mantida pelo gatilho da Meigana.
2. Conferir que cada `JOB_MAX_ATTEMPTS` do contrato é igual ao `attempts` do `defineJob` correspondente: o kit decide "volta para a fila" por `attempts < max_attempts` da linha (a Meigana decidia por `retry` declarado e `attempts < max_attempts`).
3. Trocar um job por commit: declarar com `defineJob` ao lado do registro atual, mover o handler (o `context.db` é o pool da fila, o `signal` aborta por tempo, lease perdida e desligamento), apagar a entrada do registro antigo. Os nomes de chave de log (`job_succeeded`, `job_retry_scheduled`, `job_dead`, `lease_lost`...) foram mantidos, e agora são uma lista fixa (`LOG_KEYS`).
4. Trocar o agendador: o kit calcula o próximo disparo sem `Bun.cron` e usa o instante exato do tick na chave. Na virada, instância antiga e nova usam chaves diferentes: faça o deploy fora da virada de minuto de uma rotina crítica, ou aceite um disparo duplicado uma única vez.
5. Os `onOutcome` substituem o padrão "handler grava o resultado e depois empurra pelo tempo real": o evento tipado (`succeeded` com o resultado do handler, `retrying`, `dead`) sai depois do estado gravado.
6. Substituir os testes de `queue.test.ts` que cobrem reivindicação, lease, recuo e desligamento por `runQueueConformance("postgres", setup)` (`@tropicalhubtech/kit-queue/testing`); ficam só os testes dos handlers.

Melhorias que a troca traz sem mudar regra: reivindicação em lote (um comando para todos os slots livres), batimento que renova todas as leases em um comando, despertar que não se perde se o NOTIFY chega durante a reivindicação, tick de recorrente exato (sem arredondar), e as validações de subida (kind duplicado, fila sem job, batimento maior que metade da lease, cron e fuso inválidos).

## 5. E-mail (`packages/mail`)

| Hoje na Meigana                                                                                                     | Passa a ser                                                                                                                         |
| ------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| `providers/types.ts` (`OutgoingMail`, `MailProvider`, `MailDeliveryError`, `classifyHttpStatus`, `parseRetryAfter`) | `MailMessage`, `MailProvider`, `MailDeliveryError` (agora com `kind`), as duas funções, em `@tropicalhubtech/kit-mail`              |
| `providers/resend.ts`, `dev.ts`, `smtp.ts`, `mime.ts`                                                               | `createResendProvider`, `createDevProvider` (SMTP de loopback e pasta de saída), `buildMimeMessage` interno                         |
| `providers/record.ts`                                                                                               | `createFakeMailProvider` (`sent`, `attempts`, `failNextWith`, `failAllWith`; repete o resultado para a mesma chave de idempotência) |
| `deliver.ts` (descarta `.invalid`, supressão, cabeçalhos de descadastro, uma pessoa por e-mail de opt-out)          | `createMailer` de `@tropicalhubtech/kit-mail/queue` (`deliver` e o job `mail.send`)                                                 |
| `unsubscribe.ts` (token HMAC, cabeçalhos, `SuppressionList`)                                                        | `createUnsubscribeSigner`, `unsubscribeHeaders`, `SuppressionList`                                                                  |
| `registry.ts` e `templates/*`                                                                                       | **ficam**: cada modelo vira um `defineMailTemplate` cujo `render` chama o código atual                                              |

O que fica na Meigana: os modelos e seus textos, `blocks.ts`, `inline-css.ts`, `tokens.ts`, `styles.ts` (a marca), os tipos de job de e-mail e os handlers, o `/cancelar-inscricao` (página e API) e a tabela `mail_suppressions` com `addSuppression`, `removeSuppression` e `isAddressSuppressed`.

Passos:

1. Criar o `Mailer` com o provedor escolhido pela configuração atual (`createResendProvider` em produção, `createDevProvider({ smtp: "localhost:1025", outboxDir })` em desenvolvimento, `createFakeMailProvider` nos testes) e a lista de modelos. A lista de supressão é um adaptador de uma linha sobre `isAddressSuppressed` (a assinatura agora recebe `{ template, category }`).
2. Token de descadastro: o formato é o mesmo da Meigana (`{ e, c }` em base64url mais HMAC-SHA256 com o mesmo segredo), então **links já enviados continuam válidos**. O resultado traz `address` no lugar de `email`; a verificação de que a categoria é de opt-out continua na Meigana.
3. Caminho curto, sem migrar dados de fila: manter os tipos de job de e-mail da Meigana e trocar o corpo do handler por `mailer.deliver({ template, to, props }, chaveDeIdempotencia)`. O erro tipado vira `PermanentJobError` ou `RetryLaterError` (com o `Retry-After` do provedor) como hoje. O job continua marcado `sensitivePayload`, então a limpeza do payload é a mesma.
4. Depois, opcional: enfileirar pelo `mailer.enqueue` (job `mail.send` na fila `mail`) e apagar os tipos de job de e-mail da Meigana quando a fila estiver sem pendência.
5. Os testes de `providers.test.ts` e `deliver.test.ts` que cobrem transporte, tipagem de erro, supressão e limpeza passam a ser cobertos pelo kit; ficam os de modelos (`templates.test.ts`) e os de adaptador.

## 6. O que se apaga na Meigana ao final

Somente depois de a suíte inteira passar com o kit: os módulos de provedor, laço, defesas e livro em `packages/ai`; os arquivos de protocolo de tempo real no contrato e o hub em `apps/api/src/realtime`; o `packages/client`; os ganchos de tempo real do `apps/web`.

Da fila: em `apps/worker/src/queue`, `store.ts`, `runner.ts`, `worker.ts`, `backoff.ts` e o registro de `types.ts`; `cron/scheduler.ts`; `errors.ts` (as classes de erro vêm do kit); e `packages/queue` por inteiro (`enqueueJob` vira o do kit). **Ficam**: os tipos de job do contrato (`JobKind`, `JobPayloads`) como fonte dos `schema`, todos os handlers e os varredores (`sweeps/*`, `exports/*`), `config.ts` com as filas e a concorrência, e `health.ts`.

Do e-mail: `providers/*`, as regras genéricas de `deliver.ts` e o código de token e cabeçalhos de `unsubscribe.ts`. **Ficam**: `templates/*`, `registry.ts`, `blocks.ts`, `inline-css.ts`, `tokens.ts`, `styles.ts`, `suppressions.ts` (o banco) e os handlers de e-mail.

## 7. Ordem segura

1. Instalar e criar o `defineAssistant` da Ana ao lado do código atual, com o mesmo provedor; comparar respostas na suíte.
2. Trocar o livro de custo (passo 5 da seção 2) numa migração própria.
3. Trocar o tempo real canal por canal (um canal por commit).
4. Trocar a fila job por job (seção 4), depois o e-mail (seção 5): provedor primeiro, modelos depois, um por commit.
5. Apagar o código antigo coberto, um módulo por commit, com os testes verdes.

Nada disso foi executado: falta validar contra o banco e a suíte da Meigana. A suíte de conformidade da fila e a medição de desempenho (`docs/performance.md`) rodam no próprio kit.
