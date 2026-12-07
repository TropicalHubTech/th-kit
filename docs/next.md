# O que vem depois: fila e e-mail

`kit-queue` e `kit-mail` só entram quando a fonte na Meigana estiver genérica o bastante. Hoje não está, e o motivo concreto de cada um:

## kit-queue

- `packages/queue` da Meigana só tem a parte de **enfileirar** (`enqueueJob`, `enqueueKind`). O laço que **pega e processa** (reivindicação com `FOR UPDATE SKIP LOCKED`, tentativas, fila `ai` separada, `Bun.cron`) mora em `apps/worker`.
- A tipagem do job vem do pacote de contrato da Meigana (`JobKind`, `JobPayloads`, `JOB_QUEUE_OF`): precisa virar `defineJob({ kind, queue, maxAttempts, payload })` com registro.
- Tabela `jobs` e o gatilho `notify_job_enqueued` já são genéricos (idempotência por `(queue, idempotency_key)`).

Entrega proposta: `defineJob` + registro com autorização de payload, `enqueue(tx, job, payload)` idempotente, worker com reivindicação, recuo e fila separada para chamada paga (uma tentativa), adaptador Postgres e migração, fila em memória e conformidade.

## kit-mail

- Os modelos (`templates/*`), o layout, os tokens visuais e os textos são da Meigana e ficam lá.
- Candidatos genéricos: provedores (`smtp`, `resend`, `dev`), montagem MIME, CSS embutido, lista de supressão e descadastro, entrega com idempotência.

Entrega proposta: interface de provedor com fake, `defineEmail({ key, schema, render })` com registro, entrega pelo worker, supressão e descadastro no adaptador Postgres.

## Gatilho

A segunda aparição: o segundo projeto que precisar de fila ou de e-mail prova o formato. Antes disso a extração seria chute.
