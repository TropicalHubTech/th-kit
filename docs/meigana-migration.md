# Como a Meigana passa a consumir o kit

Este roteiro foi **derivado da leitura** do código da Meigana (somente leitura, nada foi alterado nem executado lá). Ele descreve o caminho; quem executa confere cada passo contra a suíte da Meigana. Os nomes de arquivo da Meigana abaixo são os pontos de partida vistos na leitura.

## 1. Instalar (GitHub Packages)

Na raiz da Meigana, `bunfig.toml`:

```toml
[install.scopes]
"@tropicalhub" = { token = "$GITHUB_TOKEN", url = "https://npm.pkg.github.com" }
```

`GITHUB_TOKEN` é um token com permissão `read:packages` (no CI, o `GITHUB_TOKEN` do workflow com `permissions: packages: read`). Dependências, no `package.json` do pacote que consome:

```json
{
  "dependencies": {
    "@tropicalhub/kit-tools": "^0.1.0",
    "@tropicalhub/kit-ai": "^0.1.0",
    "@tropicalhub/kit-realtime": "^0.1.0"
  }
}
```

No `apps/web`: `@tropicalhub/kit-realtime-client` e `@tropicalhub/kit-react`. No servidor MCP, se a Meigana o expuser: `@tropicalhub/kit-mcp`.

Aviso de escopo: o pacote usa o escopo `@tropicalhub` e o repositório mora na organização `TropicalHubTech`. O GitHub Packages exige que o escopo do npm seja igual ao dono (minúsculas) da organização que publica. Antes da primeira publicação, ou o escopo vira `@tropicalhubtech`, ou a organização precisa ter o nome `tropicalhub`. Decisão de nome, tomada uma vez.

## 2. IA (`packages/ai` da Meigana)

| Hoje na Meigana                    | Passa a ser                                                                             |
| ---------------------------------- | --------------------------------------------------------------------------------------- |
| provedor, gateway, falso           | `@tropicalhub/kit-ai` (`createGatewayProvider`, `createFakeProvider`, `loadAiProvider`) |
| preços e custo em micro-dólares    | `createPricing`                                                                         |
| livro de custo no Postgres         | `createPostgresLedger` (`@tropicalhub/kit-ai/postgres`) + `sql/ai-ledger.sql`           |
| laço de ferramentas, defesas, tags | `defineAssistant` + `answer()`                                                          |
| suíte de abuso                     | `runAbuseSuite` de `@tropicalhub/kit-ai/testing`                                        |

Passos:

1. A Ana vira uma chamada a `defineAssistant({ key, instructions, scopeRules, audience, tools, output, limits, defaults })`. Persona, regras de escopo e texto ao cliente continuam na Meigana, em português; o kit não tem texto de produto.
2. As ferramentas viram `defineTool` (`@tropicalhub/kit-tools`) com `access` `"public"` ou `"authenticated"`. O contexto traz `principal` (id da sessão), nunca vindo dos argumentos.
3. As tags de entrada do usuário e de resultado de ferramenta no prompt passam a ser `<user_message>` e `<tool_result>` (eram em português). Prompts salvos ou testes que citam as tags antigas mudam junto.
4. Fuso do mês de custo: passar `monthTimeZone: "America/Sao_Paulo"` ao livro (era fixo no código; agora é opção, padrão UTC).
5. Migração do livro de custo (única mudança de banco do passo): a coluna `advisor_chat_id` vira `scope` e entra a coluna `subject` (para o limite por pessoa por hora e dia). Há duas opções, a decidir pela Meigana: renomear com `ALTER TABLE ... RENAME COLUMN` e adicionar `subject` (preserva o histórico), ou criar as tabelas do kit e migrar as linhas com um `INSERT ... SELECT`. A primeira é o caminho curto.
6. Rodar `runAbuseSuite` contra a Ana na suíte da Meigana, com o provedor falso.

Fica na Meigana: persona, textos, tabela de mensagens do chat, painel `/admin/assistentes` (liga e desliga e escolha de modelo leem o `getSwitch`/`update` do livro), ferramentas de catálogo e de pedido.

## 3. Tempo real

| Hoje na Meigana                                                   | Passa a ser                                                                                                                         |
| ----------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| arquivos de protocolo no pacote de contrato                       | `@tropicalhub/kit-realtime/protocol` (`defineChannelFormat`)                                                                        |
| canais, assinatura e autorização na API (`apps/api/src/realtime`) | `createChannelRegistry` + `defineChannel` (tipos de autorização `token`, `same_user`, `owner`, `owner_or_admin`, `admin`, `public`) |
| hub, retomada, batimento, limites                                 | `createRealtimeHub` com `createPostgresOutbox`                                                                                      |
| tabela `realtime_events` e gatilho                                | `sql/realtime-outbox.sql` (idempotente, mesma forma; não exige migração)                                                            |
| `packages/client` (reconexão, retomada, polling)                  | `@tropicalhub/kit-realtime-client`                                                                                                  |
| ganchos de React do `apps/web`                                    | `@tropicalhub/kit-react`                                                                                                            |

Passos: declarar cada canal com `defineChannel` e a verificação de existência/dono como função (`sqlCheck` monta a consulta a partir de SQL); ligar o hub ao `Bun.serve` da API (`hub.upgrade` e `hub.websocket`); trocar `INSERT` no outbox por `appendEvent(tx, ...)` na mesma transação da mudança; no web, trocar o cliente interno por `createBrowserRealtimeClient` e os ganchos por `useChannel`/`useChannelEvents`. O teste de autorização por canal passa a ser `runChannelAuthorizationMatrix`.

## 4. O que se apaga na Meigana ao final

Somente depois de a suíte inteira passar com o kit: os módulos de provedor, laço, defesas e livro em `packages/ai`; os arquivos de protocolo de tempo real no contrato e o hub em `apps/api/src/realtime`; o `packages/client`; os ganchos de tempo real do `apps/web`. A fila (`packages/queue`) e o e-mail **não** saem: ver `docs/next.md`.

## 5. Ordem segura

1. Instalar e criar o `defineAssistant` da Ana ao lado do código atual, com o mesmo provedor; comparar respostas na suíte.
2. Trocar o livro de custo (passo 5 acima) numa migração própria.
3. Trocar o tempo real canal por canal (um canal por commit).
4. Apagar o código antigo coberto, um módulo por commit, com os testes verdes.

Nada disso foi executado: falta validar contra o banco e a suíte da Meigana.
