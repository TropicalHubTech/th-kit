---
name: tropicalhub-kit-realtime-client
description: "Connects browsers, phones or Bun scripts to a @tropicalhub/kit-realtime hub with @tropicalhub/kit-realtime-client: one shared WebSocket, reconnect with backoff, resume from the last event id, polling fallback, duplicate dropping, typed subscribeTo. Use when the user wants live updates in a screen without React, a realtime client, WebSocket reconnection, polling fallback, resync after reconnect, or imports createBrowserRealtimeClient, createRealtimeClient, subscribeTo, createFakeRealtimeClient, createFakeSocketHarness. Covers same-origin and cookie rules, onResync as the first fetch, poll semantics, status, and testing with the fakes."
---

# @tropicalhub/kit-realtime-client (framework-free client)

## When to use

Use to receive events from a `@tropicalhub/kit-realtime` hub in any JavaScript runtime. For React components use `@tropicalhub/kit-react` (skill `tropicalhub-kit-react`) instead, which wraps this client. Never hand-write `new WebSocket(...)`, reconnect timers, resume logic or polling loops.

Full reference: `node_modules/@tropicalhub/kit-realtime-client/llms-full.txt` and `README.md`. Testing deep dive: `references/testing.md`. Server side: skill `tropicalhub-kit-realtime`.

## Mental model

- A screen declares what it listens to and how to re-read state; the client owns the socket. One client per page shares one WebSocket across every subscription.
- Contract per subscription: `onEvent` (a small nudge), `onResync` ("read the state over HTTP now"), `onForbidden` (no events will ever come), `poll` (the same HTTP read, run on a timer only while the socket is down).
- The channel format (shared with the server, from `@tropicalhub/kit-realtime/protocol`) builds the channel name and types each payload through `subscribeTo`.
- Providers are swappable: `createSocket` replaces the WebSocket (React Native, tests), `schedule` replaces timers, `createFakeRealtimeClient` replaces the whole client in screen tests.

## Setup

Format shared with the server (imports only from `/protocol`):

```ts
import { defineChannelFormat } from "@tropicalhub/kit-realtime/protocol";

export const orderFormat = defineChannelFormat<{
  "order.shipped": { carrier: string };
  "order.paid": { number: string };
}>({
  kind: "order",
  prefix: "order:",
  key: "token",
  events: ["order.shipped", "order.paid"],
});
```

Client and a screen subscription:

```ts
import {
  createBrowserRealtimeClient,
  createRealtimeClient,
  subscribeTo,
} from "@tropicalhub/kit-realtime-client";
import { orderFormat } from "./order-format";

declare function refetchOrder(token: string): Promise<void>;
declare function showCarrier(carrier: string): void;

// One client per page, created once at module level. Nothing opens until the first subscribe.
export const client = createBrowserRealtimeClient({ path: "/realtime" });

// Hub on another origin: pass the URL yourself (a function is read on every attempt).
export const crossOrigin = createRealtimeClient({ url: () => "wss://api.example.com/realtime" });

export function watchOrder(token: string): () => void {
  return subscribeTo(client, orderFormat, token, {
    on: { "order.shipped": (payload) => showCarrier(payload.carrier) },
    onResync: () => void refetchOrder(token), // first load AND after any gap: no separate initial fetch
    onForbidden: () => console.warn("order not available"),
    poll: async () => {
      await refetchOrder(token);
      return 5; // optional: seconds until the next poll
    },
  });
}

client.onStatus((status) => console.log(status)); // "idle" | "connecting" | "open" | "polling"
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible") client.reconnectNow(); // skip the backoff wait
});
```

`watchOrder` returns the unsubscribe function: call it when the screen goes away. The last unsubscribe closes the socket (`idle`).

## Patterns

1. Typed subscription with `subscribeTo(client, format, key, handlers)`; raw names with `client.subscribe(channel, subscriber)` only when no format exists.
2. Make `onResync` and `poll` the same function (the HTTP read of the screen state). It is the single code path that loads data.
3. Treat every event as "state may have changed". Apply the small payload, or just refetch. Make handlers idempotent: after a resume the same state can be applied twice.
4. Show the connection state from `client.onStatus` (a "reconnecting" dot on `connecting`, "updating every few seconds" on `polling`).
5. Call `client.reconnectNow()` when the tab becomes visible or the network returns.
6. React Native or a custom transport: `createRealtimeClient({ url, createSocket: (url) => new WebSocket(url) })`; any object matching `SocketLike` works.
7. Unsubscribe in the screen's teardown. Use `client.close()` only when the whole page or app is shutting down: after `close()` later subscribes do nothing.

## Pitfalls

- Create the client once (module scope or app root). A client per component opens a socket per component and defeats resume and deduplication. Creating it during server rendering is harmless: nothing opens until a subscribe, and the server never subscribes.
- `createBrowserRealtimeClient` builds the URL from `location` (`wss:` on https) and the page's own host. The hub must be reachable on the same origin at `path` (default `/realtime`): in development proxy the WebSocket path to the API server. The session cookie rides along only on same-origin (or properly configured cross-site) handshakes; a browser WebSocket cannot send custom headers. For a token in the URL, pass `url: () => ...` so it is re-read on every attempt.
- The hub refuses a handshake whose Origin is not in its `allowedOrigins` (403). A connection that never opens after a deploy is often this. The client cannot tell why; it counts failures and starts polling.
- `onResync` is the first fetch. Do not also fetch on mount: that doubles the request. It runs when the channel goes live with `resync: true` (first subscription, or the server could not replay) and for each late subscriber of an already live channel. It does NOT run when the server replays missed events successfully.
- Nothing arrives until the socket connects. If the hub is down, a subscriber without `poll` gets neither `onResync` nor data. Polling starts after `failuresBeforePolling` consecutive failed attempts (default 2) or immediately when no WebSocket exists; the first poll runs at once, then every `defaultPollMs` (3000) or the seconds `poll` returns (at least 0.5 s). A throwing `poll` is retried at the default interval; show your own error state.
- Whether a subscriber polls is decided when it subscribes (the `poll` property must exist then). Adding `poll` later has no effect: unsubscribe and subscribe again.
- `onForbidden` means not allowed or the thing does not exist (the hub answers the same). It is sticky for that channel while any subscriber remains, and polling stops for it. The one exception is access that changed (close code 4403): the channel is asked for again, so `onForbidden` may run twice and must be safe to repeat. A session that ended (close code 4401) reconnects at once as an anonymous visitor, so private channels then end in `onForbidden`: treat it as "signed out".
- Event ids are bigint strings. The client dedupes the last 128 ids and tracks the last id per channel in memory only: a page reload always starts with a resync.
- Payloads over the hub's `maxPayloadBytes` arrive as `{}` (typed as the full payload). Read fields defensively or refetch.
- `subscribeTo` ignores events it has no handler for, and event names outside the format are not rejected by the client.
- A handler that throws interrupts delivery to later subscribers of the same event. Catch inside handlers.
- Backoff: base 500 ms, doubling to 30 s, with jitter between half and full of the ceiling. A connection that does not say `hello` within 8 s (`connectTimeoutMs`) or goes silent for twice the heartbeat is dropped and retried.

## Testing

Import from `@tropicalhub/kit-realtime-client/testing`:

- `createFakeRealtimeClient()` for screen tests: `emit(channel, event, payload)`, `resync(channel)`, `forbid(channel)`, `setStatus(status)`, `runPolls(channel)`, `subscribersOf(channel)`. By default every subscribe schedules `onResync` in a microtask: `await Promise.resolve()` before asserting, or pass `{ resyncOnSubscribe: false }`.
- `createFakeSocketHarness()` runs the REAL client on fake sockets and manual timers to prove reconnect, resume (`after`) and polling.

```ts
import { expect, test } from "bun:test";
import { subscribeTo } from "@tropicalhub/kit-realtime-client";
import {
  createFakeRealtimeClient,
  createFakeSocketHarness,
} from "@tropicalhub/kit-realtime-client/testing";
import { orderFormat } from "./order-format";

test("the screen core reacts to events and resync (fake client)", async () => {
  const fake = createFakeRealtimeClient();
  const seen: string[] = [];
  let resyncs = 0;
  const stop = subscribeTo(fake, orderFormat, "tok_0123456789abcdefghij", {
    on: { "order.shipped": (payload) => seen.push(payload.carrier) },
    onResync: () => void resyncs++,
  });
  await Promise.resolve();
  expect(resyncs).toBe(1);
  fake.emit(orderFormat.name("tok_0123456789abcdefghij"), "order.shipped", { carrier: "ACME" });
  expect(seen).toEqual(["ACME"]);
  stop();
});

test("the real client resumes with the last id after a drop (socket harness)", async () => {
  const { client, last, sockets, advance } = createFakeSocketHarness();
  const channel = orderFormat.name("tok_0123456789abcdefghij");
  subscribeTo(client, orderFormat, "tok_0123456789abcdefghij", { on: {} });
  last().open();
  last().receive({ type: "subscribed", channel, cursor: "5", resync: true });
  last().receive({
    type: "event",
    channel,
    id: "6",
    event: "order.paid",
    payload: { number: "A1" },
    at: "2026-01-01T00:00:00.000Z",
  });
  last().drop();
  await advance(1_000); // only the backoff: advancing past 8 s without open() kills the new socket
  expect(sockets).toHaveLength(2);
  last().open();
  expect(last().sent.at(-1)).toEqual({ type: "subscribe", channel, after: "6" });
  client.close();
});
```

More patterns (polling, forbidden, session end): `references/testing.md`.

## Before saying you are done

1. One client per page; every subscription is unsubscribed in teardown.
2. `onResync` is the only initial load (no duplicate fetch on mount) and `poll` is set wherever data must still arrive while the socket is down.
3. The hub path is reachable on the page origin (dev proxy included) and the page origin is in the hub's `allowedOrigins`.
4. `onForbidden` has a visible outcome in the UI.
5. Handlers are idempotent and do not throw; payloads over 8 KB were considered (empty `{}`).
6. Screen tests use the fakes; the resume path is proven with the socket harness.
7. Typecheck, lint and tests of the project pass with no warnings.
