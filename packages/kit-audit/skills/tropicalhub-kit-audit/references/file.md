# File and stdout

`@tropicalhub/kit-audit/file` has two Node destinations: `createNdjsonFileTransport` appends each batch as one JSON line to a file with simple rotation by size, and `createStdoutTransport` prints one JSON line per batch.

Needs nothing installed beyond the package. Node only: the subpath imports `node:fs` when loaded, so never import it in the browser. Use it for development, single-process servers and tools that read the audit with `jq` or a script. It is not for several processes appending to the same file, and not the production destination that the `th-audit` command reads (that is `/hubspot`). For observability backends use `/otel`.

## Minimal use

```ts
import { createNdjsonFileTransport, createStdoutTransport } from "@tropicalhub/kit-audit/file";
import { createAuditRouteHandler } from "@tropicalhub/kit-audit/next";
import { createServerAudit } from "@tropicalhub/kit-audit/node";

// One instance per path, created once at module scope.
export const toFile = createNdjsonFileTransport({
  path: "./logs/audit.ndjson",
  maxBytes: 5 * 1024 * 1024, // default 5 MiB
  maxFiles: 3, // default 3; 0 truncates instead of keeping history
});
export const toStdout = createStdoutTransport();

// Browser batches arrive through a route that validates the batch shape.
export const POST = createAuditRouteHandler({ transport: toFile });

// The server half of each session goes to the same transport.
export const serverAudit = createServerAudit({ version: "1.0.0", resolveTransport: () => toFile });
```

A transport is `{ send(batch) }`. It resolves `{ ok: true }` or `{ ok: false, retry: true }` and never throws.

## `createNdjsonFileTransport(options)`

| Option     | Default               | What it does                                                                                    |
| ---------- | --------------------- | ----------------------------------------------------------------------------------------------- |
| `path`     | required              | The active file. Rotated files get `.1` (newest), `.2`, and so on.                              |
| `maxBytes` | 5 MiB                 | Rotation starts before a write that would pass this size (`DEFAULT_MAX_FILE_BYTES`).            |
| `maxFiles` | `3`                   | Rotated files kept besides the active one (`DEFAULT_MAX_ROTATED_FILES`). `0` truncates.         |
| `fs`       | `nodeAuditFileSystem` | The file system for all I/O: `appendFile`, `mkdir`, `rename`, `rm`, `size`. Inject it in tests. |

- The parent directory is created on the first write.
- Writes are chained in a queue inside one instance, so lines never interleave and rotation never races there.
- Rotation: before each write, if the active file has content and `size + line.length > maxBytes`: with `maxFiles` of 0 the active file is removed; otherwise `path.<maxFiles>` is removed, each non-empty `path.<i>` shifts to `path.<i+1>`, and `path` becomes `path.1`. Then the line is appended. The oldest rotated file is deleted.
- Every error (permissions, missing disk, bad path) resolves `{ ok: false, retry: true }`. Nothing is thrown or logged by the transport, so log or count those results on your side.

## `createStdoutTransport(options?)`

Writes `JSON.stringify(batch)` plus a newline to `options.stream`, `process.stdout` by default. A stream needs only `write(text)` (`LineWriter`), so a custom sink is easy. A throwing `write` resolves `{ ok: false, retry: true }`.

```ts
import { createStdoutTransport } from "@tropicalhub/kit-audit/file";

export const toStdout = createStdoutTransport();
export const toStderr = createStdoutTransport({ stream: process.stderr });
```

In containers, let the platform collect stdout. Audit lines share the stream with your logs, so use a log pipeline that can filter JSON lines that carry `sessionId`.

## The line

One line is one whole `AuditBatch`, not one event: `sessionId`, `sentAt`, `openedAt`, `userId`, `version`, `screen`, `events`, plus optional `schemaVersion`, `userName` and `source` (`"browser"` or `"node"`; the server half of a session has the id `<browser id>-srv`). Each event is `{ n, at, kind, text }`:

- `n` is the order number inside the session. A gap means a lost event; the same `n` twice means a resend.
- `at` is epoch milliseconds. `kind` is one of `open`, `click`, `edit`, `remote`, `api`, `error`, `warn`, `info`, `nav`, `device`, `bench`, `health`.

The file is not ordered across sessions and can hold resends (a retried batch is written twice; there is no dedupe). Deduplicate by `sessionId` plus `n` and sort by `at`.

```sh
# every event of every batch, with its session
jq -c '. as $b | .events[] | {session: $b.sessionId, n, at, kind, text}' logs/audit.ndjson

# only errors
jq -c '.events[] | select(.kind == "error")' logs/audit.ndjson

# one session
jq -c 'select(.sessionId == "sess-abc123")' logs/audit.ndjson
```

```ts
import { readFileSync } from "node:fs";

type Line = {
  sessionId: string;
  events: Array<{ n: number; at: number; kind: string; text: string }>;
};

const batches = readFileSync("logs/audit.ndjson", "utf8")
  .split("\n")
  .filter(Boolean)
  .map((line) => JSON.parse(line) as Line);

const seen = new Set<string>();
export const events = batches
  .flatMap((batch) => batch.events.map((event) => ({ sessionId: batch.sessionId, ...event })))
  .filter((event) => {
    const key = `${event.sessionId}:${event.n}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  })
  .sort((a, b) => a.at - b.at);
```

## Rules and pitfalls

- The transport writes exactly what it receives and validates nothing. Text is cleaned earlier, by the recorder, so never feed it a batch that skipped redaction. The default redactor removes e-mail, CPF, CNPJ and Brazilian phone numbers (markers `[e-mail]`, `[cpf]`, `[cnpj]`, `[telefone]`); names and free text pass. Put a route that validates the batch and caps the body size in front of it (`createAuditRouteHandler` from `/next`, or your own that checks `sessionId` and `events`), and never write a parsed body unchecked.
- In a custom route, answer a successful result with 2xx, `retry: true` with 503 so the browser keeps and resends the batch, and a malformed body with 400.
- The size check is approximate: it compares `line.length` (UTF-16 units) with a byte limit, and a line larger than `maxBytes` is still written whole. Files can pass `maxBytes`, more so with non-ASCII text. The rough disk ceiling is `maxBytes * (maxFiles + 1)`.
- `maxFiles: 0` removes the active file on rotation: history is gone. Use 1 or more to keep any.
- One transport per path. Two instances, or two processes, on the same path interleave and race on rotation. Give each process its own file.
- The file holds the `userId` the screen declared, which is never verified. Restrict the directory and set a retention (LGPD).
- A path without permission fails every send with `retry: true`, so a broken disk looks like a retrying browser. Alert on those results.
- There is no `close` or flush: `send` resolves when the line is on disk. `serverAudit.close()` from `/node` only hands batches to `send`, so keep the `send` promises and await them before the process exits (see `node.md`).

## Testing

Skip the disk with an in-memory `AuditFileSystem`:

```ts
import { createNdjsonFileTransport, type AuditFileSystem } from "@tropicalhub/kit-audit/file";

export function memoryFileSystem(): AuditFileSystem & { files: Map<string, string> } {
  const files = new Map<string, string>();
  return {
    files,
    appendFile: async (path, data) => void files.set(path, (files.get(path) ?? "") + data),
    mkdir: async () => undefined,
    rename: async (from, to) => {
      files.set(to, files.get(from) ?? "");
      files.delete(from);
    },
    rm: async (path) => void files.delete(path),
    size: async (path) => files.get(path)?.length ?? 0,
  };
}

export const fs = memoryFileSystem();
export const transport = createNdjsonFileTransport({
  path: "mem.ndjson",
  fs,
  maxBytes: 300,
  maxFiles: 1,
});
// after a few sends: [...fs.files.keys()] is ["mem.ndjson.1", "mem.ndjson"]
```

To assert what a screen or server produced, prefer `createCollectingTransport` from `/testing`; use the file transport only to test rotation and write failures. For an end-to-end check on a real disk, create a temporary directory with `mkdtemp`, remove it in `finally`, and await every `send` promise before reading the file.
