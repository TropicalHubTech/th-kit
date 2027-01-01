---
name: th-bun-monorepo
description: Stack da Tropical Hub para todo projeto novo (API, serviço, worker, front, biblioteca) - um único ecossistema, o Bun, sempre em monorepo de verdade (apps e packages, bun.lock único, workspace:*, catalog, pacote de contrato compartilhado). API com Bun.serve puro, sem Hono, Express nem outro framework. Traz o layout, os arquivos mínimos, os comandos provados (bun install, check, fmt, test, build, filter), as exceções permitidas e as pegadinhas. Use ao criar projeto novo, API, serviço, worker, biblioteca, ao mexer em estrutura de pastas, gerenciador de pacotes, workspaces, CI de projeto Bun ou ao responder "como montamos isso".
---

# Projeto novo: Bun puro, em monorepo de verdade

Um ecossistema só. Não misture ferramenta onde o Bun já entrega: nada de npm, pnpm, yarn, Node, ts-node, tsx, nodemon, Jest, Vitest, Hono, Express, Fastify, Turborepo, Nx, Lerna, esbuild, Vite nem webpack em projeto novo. Detalhe de uma API do Bun que esta skill não cobre: `references/bun-runtime.md` e a documentação oficial (bun.com/docs).

Projeto existente em npm, pnpm, yarn ou em repositório separado não é migrado sozinho: diga em uma linha que ele diverge desta skill e siga o padrão dele. Código novo dentro dele segue o padrão dele.

Versão de referência: Bun 1.5.0. Antes de usar um comando, confira `bun --version`; se for mais antiga, atualize com `bun upgrade`. Registre a versão no README e no CI.

## Monorepo de verdade

"De verdade" quer dizer: todo código do projeto mora num repositório só, dividido em pacotes que se declaram dependência uns dos outros, com um único `bun.lock`. Não é uma pasta com vários projetos soltos.

- `apps/*`: o que roda (API, front, worker, jobs agendados). Nenhum app importa outro app.
- `packages/*`: o que é compartilhado. App depende de pacote; pacote depende de pacote; nunca de app.
- Raiz: `private: true`, `workspaces: ["apps/*", "packages/*"]`, `catalog` com as versões compartilhadas, scripts que delegam com `bun run --filter`, `bunfig.toml`, `tsconfig.json` só de referências, `bun.lock`, `.gitignore` (com `node_modules`, `dist` e `.env*`), `ROADMAP.md` e `AGENTS.md`. A raiz não tem código de negócio e não declara dependência de runtime.
- Nome de pacote com escopo do projeto (`@<projeto>/<pacote>`), em inglês. Dependência interna sempre `workspace:*`. Versão compartilhada entre pacotes (TypeScript, tipos do Bun) vai no `catalog` da raiz e entra como `catalog:`.
- Pacotes que quase todo projeto tem:
  - `packages/contract`: contrato entre API e front. Schemas de requisição e resposta (`zod`), tipos inferidos deles, códigos de erro estáveis, constantes de regra de negócio. Única dependência do pacote: `zod`. É a "uma regra, uma fonte" da skill `th-api-and-config`: API e front importam daqui, nada é copiado.
  - `packages/config`: `tsconfig.base.json` e qualquer configuração compartilhada.
  - `packages/db`: só se houver banco; conexão, migrações em arquivos `.sql` e consultas. Sem ORM por padrão.
- Pacote só de TypeScript (sem build) aponta `exports` direto para o `.ts` (`"exports": { ".": "./src/index.ts" }`). Sem `exports` ou `main`, o pacote não resolve nem em execução nem no tipo.
- Dividir em pacote só quando há segundo consumidor ou fronteira real de responsabilidade. O contrato é a exceção: nasce no primeiro dia.

Arquivos mínimos provados (adapte nomes) estão em `references/minimal-files.md`.

## Exceções permitidas (as únicas)

1. **Front com Server Components: Next.js**, como `apps/web`. O Bun não tem SSR nem Server Components, e a skill `th-ui-screens` exige páginas Server Components. O Next roda sob o Bun (`bun --bun next dev|build`), instalado e versionado pelo Bun, e declara `transpilePackages` para os pacotes do monorepo que são TypeScript puro. Front sem necessidade de SSR (painel interno, ferramenta) pode ser um app do próprio Bun com importação de HTML no `Bun.serve`; escolha isso só se o projeto não precisa de Server Components.
2. **E2E de navegador: Playwright**, executado por `bunx playwright`, só para fluxo crítico (regras da `th-tests-ci`).

Lint é `bun lint`, nativo desde o Bun 1.5: sem oxlint nem ESLint. Regras no `bunfig.toml` (`bun lint --init`) ou por `--rule`; no `package.json`, o script da raiz é `"lint": "bun lint --no-script"` (sem `--no-script`, o script chamado `lint` ganha do comando do Bun).

Validação: `zod`, declarado uma vez em `packages/contract`. Do mesmo schema saem o tipo (`z.infer`), a validação na API e no front, o JSON Schema das ferramentas e das saídas estruturadas de modelo (`z.toJSONSchema`) e a documentação da API. Cada regra devolve um código de erro estável por campo (a mensagem do schema é o código, nunca o texto de tela), e um único conversor no contrato transforma o erro do `zod` no formato de erro da API, sem ecoar o valor digitado. Núcleos de biblioteca do kit continuam sem dependência e recebem uma função de parse, que o schema do `zod` satisfaz. Não adicione outra biblioteca de schema ou de validação ao lado do `zod`.

Qualquer outra dependência de runtime precisa de uma razão que o Bun não cobre; diga qual em uma linha ao adicionar. Antes de adicionar pacote, confira se há API nativa: servidor HTTP e WebSocket (`Bun.serve`), SQL Postgres/MySQL/SQLite (`Bun.sql`, `bun:sqlite`), Redis (`Bun.redis`), S3 (`Bun.S3Client`), hash de senha (`Bun.password`, argon2id por padrão), cron (`Bun.cron`), shell (`Bun.$`), arquivos (`Bun.file`, `Bun.write`), glob, YAML/TOML, teste, bundler, formatador, linter e verificador de tipos.

## Bibliotecas adotadas: usar, não recriar

Além do `zod` no contrato, o que é padrão de mercado e não é diferencial nosso se adota pronto. O que é a nossa cara (motor de workflow, IA, fila, tempo real, e-mail, cofre, orquestra) continua sendo base própria no kit (`th-core-capabilities`).

- **OpenTelemetry (API e SDK)** para rastro e métricas em API, worker e motor: um span por requisição, por etapa de workflow, por chamada de modelo e por chamada de ferramenta, com atributos de latência, tokens e custo. Atributo nunca leva dado pessoal, texto de mensagem de cliente nem segredo. O destino (endpoint OTLP) é a única variável de ambiente da telemetria; sem ela, a instrumentação fica desligada e não quebra nada. A instrumentação vive em um pacote próprio (`packages/observability`) e os apps só o chamam.
- **Sentry** para erro em produção (API, worker e front), com redação de dado pessoal e de segredo antes de enviar. A chave do projeto é segredo e opcional: sem ela, desligado.
- **TanStack Query** no front (`apps/web`) para o estado vindo do servidor: cache por chave, revalidação e invalidação pelos eventos de tempo real, sem recriar o que já está na tela (regra de estabilidade da `th-ui-screens`). Estado só de interface continua local.
- **Playwright** para E2E de fluxo crítico (regras da `th-tests-ci`); lint pelo `bun lint` nativo.

Antes de adicionar qualquer outra biblioteca, confirme que ela não é uma capacidade nossa e que não substitui uma das acima.

## Comandos (todos provados na versão de referência)

| Para quê | Comando |
|---|---|
| Instalar | `bun install` (local), `bun ci` (CI; falha com exit 1 se o lock estiver desatualizado) |
| Adicionar dependência a um pacote | `bun add <pkg>` dentro da pasta do pacote; `--catalog` grava a versão no catalog da raiz |
| Instalar só um app | `bun install --filter '@projeto/api'` |
| Rodar arquivo TypeScript | `bun src/index.ts` (sem ts-node nem tsx) |
| Rodar script em todos os pacotes, em ordem de dependência | `bun run --filter '*' build` |
| Um pacote só | `bun run --filter @projeto/api test` |
| Verificar tipos do monorepo todo | `bun check` na raiz, com `tsconfig.json` de referências (ou `bun check .`) |
| Verificar tipos dos testes junto ao rodar | `bun test --check` |
| Formatar / conferir no CI | `bun fmt` / `bun fmt --check` |
| Lint | `bun lint` |
| Testes | `bun test` na raiz acha os de todos os workspaces |
| Testes em CI particionados | `bun test --parallel --shard=1/2` (com `--timings=<arquivo>` e `--update-timings` para balancear) |
| Build de servidor | `bun build --target=bun --outdir=dist src/index.ts` (pacotes do workspace entram no bundle) |
| Executável único | `bun build --compile src/index.ts --outfile <nome>` (cerca de 105 MB) |
| Auditar / desatualizados | `bun audit`, `bun outdated` |

Scripts de raiz recomendados: `typecheck` (`bun check`), `format:check` (`bun fmt --check`), `lint` (`bun lint --no-script`), `test` (`bun test`), `check:names` (conferência de nomes em português, ver `CLAUDE.md`).

Pipeline de CI de projeto novo: `bun ci`, `bun fmt --check`, `bun lint --no-script`, `bun check`, `bun test` (particionado se demorar), build. Instalar o Bun no runner com a versão registrada.

## Pegadinhas provadas

- **Linker:** num workspace novo o padrão é o isolado: cada pacote tem o próprio `node_modules` com symlinks, e a raiz não expõe `@projeto/*`. Isso é o desejado (impede importar o que não declarou). Não mude para hoisted para "fazer funcionar"; declare a dependência no `package.json` de quem usa.
- **`bun check` exige `"types": ["bun"]`** no tsconfig de cada app (e `@types/bun` nas devDependencies). Sem isso ele falha com `Bun` não encontrado e módulos `bun:test` e `bun:sqlite` ausentes, mesmo quando o `tsc` passa.
- **`bun check` na raiz sem tsconfig falha.** Crie um `tsconfig.json` na raiz com `files: []` e `references` para cada pacote com tsconfig; aí `bun check` verifica todos como `tsc -b`.
- **Script chamado `check`, `fmt` ou `lint` no `package.json` ganha do comando do Bun.** Use `bun check --no-script` ou `bun lint --no-script` quando precisar do comando nativo, e dê aos scripts os nomes `typecheck`, `format:check`, `lint`.
- **`bun run --parallel --filter` ignora a ordem de dependência;** `--filter` sem `--parallel` respeita (o pacote de contrato termina antes de quem depende dele). Para build, não use `--parallel`.
- **`bun test --changed` não acompanha import entre workspaces:** mudar `packages/contract` não roda os testes dos apps. Em CI e antes de entregar, rode a suíte inteira; `--changed` só serve de atalho local para mudança dentro de um app.
- **`.env` é lido a partir do diretório de onde o comando roda, não da pasta do script.** Rode o app de dentro da pasta dele (os scripts do app fazem isso via `--filter`) ou passe `--cwd`. Precedência: variável do shell, `.env.local`, `.env.production|development|test` (por `NODE_ENV`), `.env`. Em `bun test` o `NODE_ENV` é `test` e o `.env.local` não é lido.
- **Variável obrigatória:** o app confere no boot e aborta com mensagem clara se faltar (fail-fast), em um único arquivo de configuração (`.env` enxuto, ver `th-api-and-config`).
- **`bun fmt --staged` escreve nos arquivos e reindexa;** para verificar, use `--check`. O `bun fmt` também reformata o `package.json`. Sem `.gitignore`, o git indexa `node_modules`.
- **`bun fmt --init`** cria o `bunfig.toml` com a seção `[fmt]`; o `bun fmt` lê também `.editorconfig`, configuração do Prettier e do oxfmt.
- **`bun add` dentro de um app grava só no `package.json` dele** e no lock; só a raiz tem o `catalog`.
- **Next sob Bun:** `bun --bun next build` compila com Turbopack e consome o contrato do workspace (com `transpilePackages`).

## API: `Bun.serve` puro

O padrão de código, com roteamento, erro único, corpo inválido, validação com campo e teste, está em `references/api-bun-serve.md`. Regras de estrutura:

- **Uma fábrica `createApp(options)`** que devolve o servidor, em arquivo próprio; o `index.ts` só lê a configuração, chama a fábrica e registra o endereço. O teste chama a fábrica com porta 0 e derruba o servidor no fim.
- **Tabela `routes`, sem roteador próprio:** cada rota é função ou objeto por método. Rota com função aceita qualquer método, então rota que muda dado usa sempre o objeto `{ POST: ... }`. Método não listado cai no `fetch` (ou 404 vazio, nunca 405): o `fetch` de fallback devolve o 404 padrão no formato de erro da API, e o 405 é responsabilidade nossa se o contrato pedir.
- **Precedência provada:** rota literal ganha de `:param`, que ganha de `*`. Barra final não casa (`/a/b/` não é `/a/b`); `/users` sem barra não casa com `/users/*`.
- **Handler `error` único** devolve o formato de erro da API (`th-api-and-config`) com código `internal_error` e 500, e registra a exceção sem dado pessoal. Violação de unicidade do banco chega ali como 500 genérico se ninguém tratar: trate no ponto da escrita e devolva o código de campo (`already_exists`), sem ecoar o valor.
- **Corpo da requisição:** `request.json()` dentro de `try/catch`, JSON inválido é 400 com código próprio; JSON válido passa pelo validador do contrato, falha é 422 com `fields`.
- **`request.params`** vem tipado pela rota; não faça `as`.
- **Camadas dentro do app:** `routes` (HTTP, fino) chama `services` (regra) que chama `db`/`integrations` (I/O). Validador e tipo vêm do contrato, nunca declarados na rota.
- **Senha:** `Bun.password.hash` e `verify`; nunca guarde nem registre em log o valor recebido.

## Banco

`Bun.sql` para Postgres/MySQL e `bun:sqlite` para SQLite embutido, em `packages/db`. Migração é arquivo `.sql` numerado e um script que aplica em ordem e registra o que já rodou; sem ORM. Consulta sempre parametrizada (template tag), nunca concatenada. Teste de API usa SQLite em memória quando a regra não depende de dialeto, ou o banco real do ambiente de teste quando depende.

## Ao criar um projeto novo

1. Invoque também `th-api-and-config` (contrato, `.env`, `ROADMAP.md`) e, se houver tela, `th-ui-screens`; `th-tests-ci` para os testes.
2. Crie a raiz, `packages/config`, `packages/contract` e o primeiro app; rode `bun install`, `bun fmt` (uma vez, porque os arquivos recém-criados ainda não estão no formato do formatador), depois `bun check`, `bun fmt --check`, `bun test` e mostre a saída antes de seguir.
3. Escreva o `AGENTS.md` com os comandos reais (instalar, verificar, testar, subir cada app) e a versão do Bun, e o `ROADMAP.md`.
4. Nomes em inglês em tudo (pacote, pasta, arquivo, rota, coluna); só texto de tela e mensagem em português.
5. Não há template `bun create` da casa; monte pelo layout e pelos arquivos mínimos desta skill.

## Revisão

Em PR ou refutação: lockfile de outro gerenciador, framework de API fora do Bun, dependência de runtime com equivalente nativo, regra de validação duplicada fora do contrato, `--parallel` em build e import entre apps são **must-fix**; `--changed` como único gate de CI é **must-fix**; script chamado `check`, `fmt` ou `lint` é **should-fix**.
