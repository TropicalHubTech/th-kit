# API com `Bun.serve` puro (padrão provado com Bun 1.5.0)

Sem Hono, Express ou roteador próprio. O Bun traz roteamento (`routes`), erro (`error`), fallback (`fetch`), WebSocket, SQL e hash de senha.

## `src/index.ts`: só configuração e partida

```ts
import { createApp } from "./app";

const portValue = Bun.env.PORT;
if (!portValue) throw new Error("Missing required env var PORT");

const server = createApp({ port: Number(portValue) });
console.log(`listening on ${server.port}`);
```

Variável obrigatória ausente aborta o boot com exit 1 e a mensagem acima, sem subir meio configurado.

## `src/app.ts`: a fábrica

```ts
import { Database } from "bun:sqlite";
import { ErrorCode, validateRegister } from "@acme/contract";

export function createApp(options: { port?: number } = {}) {
  const db = new Database(":memory:");
  db.run(
    "CREATE TABLE users (id INTEGER PRIMARY KEY AUTOINCREMENT, email TEXT UNIQUE NOT NULL, password_hash TEXT NOT NULL)",
  );

  return Bun.serve({
    port: options.port ?? 0,
    routes: {
      "/health": () => Response.json({ ok: true }),
      "/users/me": () => Response.json({ handler: "me" }),
      "/users/:id": (request) => Response.json({ id: request.params.id }),
      "/register": {
        POST: async (request) => {
          let body: unknown;
          try {
            body = await request.json();
          } catch {
            return Response.json({ ok: false, error: ErrorCode.InvalidJson }, { status: 400 });
          }
          const result = validateRegister(body);
          if (!result.ok) return Response.json(result, { status: 422 });
          const hash = await Bun.password.hash(result.value.password);
          db.query("INSERT INTO users (email, password_hash) VALUES (?, ?)").run(result.value.email, hash);
          return Response.json({ ok: true }, { status: 201 });
        },
      },
    },
    fetch(request) {
      return Response.json(
        { ok: false, error: "not_found", path: new URL(request.url).pathname },
        { status: 404 },
      );
    },
    error(error) {
      console.error(error);
      return Response.json({ ok: false, error: ErrorCode.Internal }, { status: 500 });
    },
  });
}
```

O formato de erro acima é o mínimo do exemplo. O formato real do projeto é o da skill `th-api-and-config` (`error.code`, `error.message`, `error.fields`), e ele também mora no pacote de contrato, para a rota e o front usarem o mesmo tipo. A rota `/register` de exemplo não trata e-mail repetido: em código real, a violação de unicidade é tratada ao inserir e vira erro de campo, senão o handler `error` a devolve como 500.

## Comportamentos observados

| Situação | Resultado |
|---|---|
| `/users/me` com rotas `/users/me`, `/users/:id`, `/users/*` | a literal ganha |
| `/users/42` | `:id` ganha do `*` |
| `/users/a/b` | cai no `*` |
| `/users` (sem barra) com só `/users/*` | não casa; cai no `fetch` |
| Rota como função com método diferente (PUT) | atende (qualquer método) |
| Rota objeto por método, método não listado | cai no `fetch`; sem `fetch`, 404 vazio |
| `HEAD` em rota objeto com `GET` | 200 sem corpo |
| Barra final (`/u/x/`) | não casa com `/u/:id` |
| Exceção lançada em rota | vai para `error`; a pilha vai para o log do servidor |
| `request.params` | tipado pelo padrão da rota (`{ id: string }`) |
| `server.url` | termina em `/`; monte caminhos com `new URL(path, server.url)` |

## Teste de API (`bun:test`)

```ts
import { afterAll, beforeAll, expect, test } from "bun:test";
import { createApp } from "./app";

let server: ReturnType<typeof createApp>;
beforeAll(() => {
  server = createApp({ port: 0 });
});
afterAll(() => {
  server.stop(true);
});

test("register rejects invalid email with field error", async () => {
  const response = await fetch(new URL("/register", server.url), {
    method: "POST",
    body: JSON.stringify({ email: "x", password: "longenough" }),
  });
  expect(response.status).toBe(422);
  expect(await response.json()).toEqual({ ok: false, fields: { email: "invalid_email" } });
});
```

Porta 0 deixa o sistema escolher uma porta livre, então testes em paralelo não colidem. O teste protege a regra de contrato (campo e código), não o texto.
