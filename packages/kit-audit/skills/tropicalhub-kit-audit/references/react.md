# React

`@tropicalhub/kit-audit/react` ties one browser audit session to the life of a React screen: `AuditProvider` opens it when the screen mounts and stops it on unmount, and `useAudit` records business lines from components below.

Needs `react` 18 or later installed. Browser only: on the server (no `window`) nothing starts. The subpath adds no capture of its own; clicks, errors, navigation and `fetch`/XHR come from `/browser`, so every option and privacy rule of that guide (`browser.md`) applies here. It is built with plain `createElement`, so it needs no JSX setup.

## Minimal use

```tsx
import { createHttpTransport } from "@tropicalhub/kit-audit/browser";
import { AuditProvider, useAudit } from "@tropicalhub/kit-audit/react";

function SaveButton() {
  const audit = useAudit();
  return <button onClick={() => audit.record("info", "order saved")}>Save</button>;
}

export function OrderScreen({ orderId, user }: { orderId: string; user?: { id: string } }) {
  return (
    <AuditProvider
      enabled={user !== undefined}
      restartKey={orderId}
      options={{
        userId: () => user?.id ?? "",
        version: "1.0.0",
        subject: `order ${orderId}`,
        transport: createHttpTransport({ url: `/api/audit/${orderId}` }),
        ignoreUrl: (url) => url.includes("/api/audit/"),
      }}
    >
      <SaveButton />
    </AuditProvider>
  );
}
```

The route behind `url` is a separate piece: the route handler of `/next`, or the handler of `/hubspot`.

## `AuditProvider` props

| Prop         | Type                                             | Default             | What it does                                                                               |
| ------------ | ------------------------------------------------ | ------------------- | ------------------------------------------------------------------------------------------ |
| `options`    | `BrowserAuditOptions`                            | required            | The options of `startBrowserAudit`. Read when a session starts.                            |
| `restartKey` | `string \| number`                               | never restarts      | A new value closes the current session and opens another (for example the open object id). |
| `enabled`    | `boolean`                                        | `true`              | While `false`, nothing starts. Use it until the user is known.                             |
| `start`      | `(options: BrowserAuditOptions) => BrowserAudit` | `startBrowserAudit` | Replaces the starter: tests, or keeping the `BrowserAudit` handle.                         |
| `children`   | `ReactNode`                                      | none                | The tree that may call `useAudit`.                                                         |

`useAudit()` returns `{ sessionId, record }` and nothing else:

- `sessionId`: `string | undefined`. It is `undefined` before the session starts, on the server and outside a provider. Read it in handlers (for example to attach it to a support request), never as render output.
- `record(kind, text)`: writes one line, where `kind` is an `AuditKind` (`open`, `click`, `edit`, `remote`, `api`, `error`, `warn`, `info`, `nav`, plus the opt-in `device`, `bench`, `health`). A no-op without an active session. It never throws.

There is no `span`, `device` or field-diff auditor on this object. To reach the full `BrowserAudit`, wrap `start` and keep the handle:

```tsx
import { useRef, type ReactNode } from "react";
import {
  createHttpTransport,
  startBrowserAudit,
  type BrowserAudit,
} from "@tropicalhub/kit-audit/browser";
import { AuditProvider } from "@tropicalhub/kit-audit/react";

export function WithSpan({ children }: { children: ReactNode }) {
  const handle = useRef<BrowserAudit | undefined>(undefined);
  const start: typeof startBrowserAudit = (options) => {
    handle.current = startBrowserAudit(options);
    return handle.current;
  };
  return (
    <AuditProvider
      start={start}
      options={{
        userId: () => "u1",
        version: "1.0.0",
        transport: createHttpTransport({ url: "/api/audit" }),
      }}
    >
      <button onClick={() => handle.current?.span("load-items", () => 1)}>Load</button>
      {children}
    </AuditProvider>
  );
}
```

## Lifecycle

| Change                                    | Effect                                                                    |
| ----------------------------------------- | ------------------------------------------------------------------------- |
| Provider mounts                           | One session starts, in an effect, only when `enabled` and `window` exist. |
| Re-render with different `options`        | Nothing. Options are read when the session starts.                        |
| `restartKey` changes                      | The old session stops (delivers its buffer), then a new one starts.       |
| `enabled` goes `false`                    | The session stops.                                                        |
| `enabled` goes `true` again               | A new session, with a new id.                                             |
| Unmount                                   | `stop()` runs; errors in it are swallowed.                                |
| StrictMode (development only)             | Start, stop, start: one extra short session per mount.                    |
| Child `useEffect` on mount calls `record` | The line is lost: the child's effect runs before the provider's.          |
| Handler or later effect calls `record`    | The line is kept.                                                         |

Only `enabled` and `restartKey` restart a session. The latest `options` and `start` are used the next time one starts. `userId` is a function read at every batch, so it always reflects the current user.

## Guarantees

- The audit never throws into the tree: a failing start, `record` or `stop` is swallowed, and outside a provider `useAudit()` is inert.
- The session lives in a ref, not state: starting or stopping never re-renders.
- Reopening a screen opens another session and never erases the previous one.
- Privacy is the browser's: only the path without the query, the method, the names of the fields sent and the status; never a password, token or body value. The default redactor (e-mail, CPF, CNPJ, Brazilian phone) runs before text is cut. `userId` is declared by the screen and never verified. Names and free text are not redacted, so keep personal data out of `record` text. `sanitizeText: false` writes text in clear (a LGPD risk).
- Automatic lines are in Brazilian Portuguese; pass `locale` and `browserLocale` in `options` to change the language.

## Options worth knowing (inside `options`)

- Required: `userId: () => string`, `version`, `transport`.
- `subject`: a phrase about the open object, written on the first line. Use it instead of a `record` in a child's mount effect.
- `ignoreUrl(url)`: keeps the audit route out of the record.
- `sampleRate` (0 to 1) and `sampleSeed`: decided once per session. Use the same rate on the server.
- `enabled: () => boolean`: a remote kill switch checked at each send. It is a function, unlike the `enabled` prop of the provider. While it returns `false` the buffer keeps up to 400 events and the oldest leave first.
- `captures`: `fetch`, `xhr`, `navigation` (default on), plus opt-in `resources` and `longTaskMs` (`true` means 200 ms).
- `correlation: { isOwnUrl }`: adds the session headers to calls to your own API, which is what makes the server lines of `/node` appear.
- `request`, `clicks`, `device`: how calls are described, which clicks are left out, and the opt-in device telemetry (`device-health.md`).

## Pitfalls

- A `restartKey` that is a new object, `Date.now()` or an index restarts the session on every render. Pass a stable id.
- Place the provider as close as possible to the screen that owns the object, not at the app root, so the session ends with the screen.
- The transport is built when the session starts. If its URL depends on the object, change `restartKey` together with it, or pass `url` as a function (`createHttpTransport({ url: () => ... })`), which is evaluated at every send.
- Nothing recorded? Check `enabled={false}`, a missing `window` (SSR), and `sampleRate` having dropped the session. The audit route in the record means `ignoreUrl` is missing. A test with no lines forgot `await test.flush()` or reused a stopped audit.
- Do not branch UI on `useAudit().sessionId`: it is empty on the server.
- Do not remove StrictMode to avoid the extra dev session; point development at a console or collecting transport.
- After upgrading the library, Vite may keep serving the old build from `node_modules/.vite`: restart with `vite --force`, and compare `AUDIT_VERSION` (exported by this subpath) with the installed `package.json`.

## Testing

Use the `start` prop with `createTestAudit` from `@tropicalhub/kit-audit/browser/testing`: a real browser audit over an in-memory transport and a fake clock. It needs a DOM (jsdom or happy-dom).

```tsx
import { act, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { createTestAudit } from "@tropicalhub/kit-audit/browser/testing";
import { AuditProvider, useAudit } from "@tropicalhub/kit-audit/react";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function SaveButton() {
  const audit = useAudit();
  return <button onClick={() => audit.record("info", "order saved")}>Save</button>;
}

export async function recordsTheSave(): Promise<boolean> {
  const test = createTestAudit(); // one per session: a stopped audit cannot be reused
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const wrap = (children: ReactNode) => (
    <AuditProvider
      start={() => test.audit}
      options={{ userId: () => "u1", version: "0.0.0-test", transport: test.transport }}
    >
      {children}
    </AuditProvider>
  );
  await act(async () => root.render(wrap(<SaveButton />)));
  await act(async () => host.querySelector("button")?.click());
  await test.flush();
  const saved = test.findByKind("info").some((record) => record.text === "order saved");
  await act(async () => root.unmount());
  return saved;
}
```

- `options.transport` is still required by the types even though `start` replaces the audit. Pass `test.transport`.
- Only delivered lines show up, so `await test.flush()` before reading.
- `test.last()` skips the automatic opening line; `test.clear()` forgets delivered lines; `test.lines()`, `test.sessions()` and `test.records` read everything.
- Under `bun test`, register a DOM in a preload (`bunfig.toml`: `[test]` then `preload = ["./test-setup.ts"]`, with `GlobalRegistrator.register()` from `@happy-dom/global-registrator`).
