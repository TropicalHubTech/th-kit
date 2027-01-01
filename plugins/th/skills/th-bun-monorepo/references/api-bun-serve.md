# API with plain `Bun.serve` (pattern proven with Bun 1.5.0)

No Hono, Express, or custom router. Bun provides routing (`routes`), errors (`error`), fallback (`fetch`), WebSocket, SQL, and password hashing.

## `src/index.ts`: configuration and startup only

```ts
import { createApp } from "./app";

const portValue = Bun.env.PORT;
if (!portValue) throw new Error("Missing required env var PORT");

const server = createApp({ port: Number(portValue) });
console.log(`listening on ${server.port}`);
```

A missing required variable aborts the boot with exit 1 and the message above, without starting half-configured.

## `src/app.ts`: the factory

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

The error format above is the minimum for the example. The project's real format is the one in the `th-api-and-config` skill (`error.code`, `error.message`, `error.fields`), and it also lives in the contract package, so that the route and the front end use the same type. The example `/register` route does not handle a repeated email: in real code, the uniqueness violation is handled at insert time and becomes a field error, otherwise the `error` handler returns it as a 500.

## Observed behaviors

| Situation | Result |
|---|---|
| `/users/me` with routes `/users/me`, `/users/:id`, `/users/*` | the literal wins |
| `/users/42` | `:id` beats `*` |
| `/users/a/b` | falls to `*` |
| `/users` (no slash) with only `/users/*` | no match; falls to `fetch` |
| Function route with a different method (PUT) | handles it (any method) |
| Method-keyed object route, method not listed | falls to `fetch`; without `fetch`, empty 404 |
| `HEAD` on an object route with `GET` | 200 with no body |
| Trailing slash (`/u/x/`) | does not match `/u/:id` |
| Exception thrown in a route | goes to `error`; the stack goes to the server log |
| `request.params` | typed by the route pattern (`{ id: string }`) |
| `server.url` | ends in `/`; build paths with `new URL(path, server.url)` |

## API test (`bun:test`)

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

Port 0 lets the system pick a free port, so parallel tests do not collide. The test protects the contract rule (field and code), not the text.
