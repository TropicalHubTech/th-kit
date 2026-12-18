<div align="center">

# 🔌 @tropicalhub/kit-realtime-client

**One socket per page. Reconnects, resumes and falls back to polling, so your screen does not have to.**

[![npm version](https://img.shields.io/npm/v/@tropicalhub/kit-realtime-client?color=cb3837&logo=npm)](https://www.npmjs.com/package/@tropicalhub/kit-realtime-client)
[![license: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](https://opensource.org/licenses/MIT)
[![types: TypeScript](https://img.shields.io/badge/types-TypeScript-3178c6?logo=typescript&logoColor=white)](https://www.typescriptlang.org)
[![framework: none](https://img.shields.io/badge/framework-none-success.svg)](https://www.npmjs.com/package/@tropicalhub/kit-realtime-client)

</div>

---

## ✨ Why

- 🌐 **Framework-free.** Browser, phone, Bun or a test: it touches no DOM and no framework.
- 🧵 **One WebSocket, many subscriptions.** Nothing opens until someone subscribes.
- 🔁 **Reconnect with exponential backoff and jitter**, resuming from the last event id seen on each channel.
- 🛟 **Polling fallback.** While the socket is down, your own `poll` function runs on a timer, so the screen stays fresh.
- 🧹 **Duplicate events are dropped**, so handlers can be simple.
- 🏷️ **Typed payloads.** Share a channel format with the server and every event handler gets the right payload type.
- 🪶 **Small.** The client only imports the protocol module of `@tropicalhub/kit-realtime`. No server code rides along.

## 📦 Install

```bash
bun add @tropicalhub/kit-realtime-client
# npm install @tropicalhub/kit-realtime-client
# pnpm add @tropicalhub/kit-realtime-client
```

## 🚀 Quick start

```ts
import { createBrowserRealtimeClient, subscribeTo } from "@tropicalhub/kit-realtime-client";
import { defineChannelFormat } from "@tropicalhub/kit-realtime/protocol";

// The same declaration the server uses.
const orderFormat = defineChannelFormat<{ "order.shipped": { carrier: string } }>({
  kind: "order",
  prefix: "order:",
  key: "token",
  events: ["order.shipped"],
});

// One client per page. Nothing opens until someone subscribes.
const client = createBrowserRealtimeClient();

const stop = subscribeTo(client, orderFormat, "tok_0123456789abcdefghij", {
  on: {
    "order.shipped": (payload) => console.log(`Shipped by ${payload.carrier}`), // payload is typed
  },
  onResync: () => refetchOrder(), // "read the state over HTTP now"
  poll: async () => {
    await refetchOrder(); // runs on a timer only while the socket is down
  },
});

// Later: unsubscribe.
stop();
```

The socket address is built from `location` on every attempt (`wss://` on https pages) and the default path is `/realtime`. The session cookie rides along on the handshake.

## 🧭 Core concepts

### 📜 The screen contract

| Handler          | When it runs                                                                                                                                                         |
| ---------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `onResync`       | The channel became live (first time, and after any reconnect that may have missed events). **Read the state over HTTP now.** You do not need a separate first fetch. |
| `on` / `onEvent` | An event arrived. Treat it as a nudge with a small payload: apply it, or simply refetch.                                                                             |
| `onForbidden`    | The server refused the channel. No event will ever come and polling stops.                                                                                           |
| `poll`           | The same HTTP read, on a timer, only while the socket is not working. It may return the seconds to wait before the next poll.                                        |

### 🚦 Connection status

```ts
const off = client.onStatus((status) => {
  // "idle" | "connecting" | "open" | "polling"
  console.log("realtime:", status);
});

client.status(); // current status
client.reconnectNow(); // skip the backoff (the tab came back, the network returned)
client.close(); // shut everything down
off();
```

A session that ended on the server (close code `4401`) reconnects immediately as anonymous and does not count as a failure. When access changes (`4403`) it also comes back at once, and asks again for the channels that had been refused.

### 🧱 Without a channel format

`subscribe` takes a raw channel name and a `Subscriber` if you do not want typed handlers.

```ts
const unsubscribe = client.subscribe("order:tok_0123456789abcdefghij", {
  onEvent: (event) => console.log(event.event, event.payload, event.id),
  onResync: () => refetchOrder(),
});
```

### 🛠️ Using it outside the browser

`createRealtimeClient` takes an explicit URL and lets you bring your own socket.

```ts
import { createRealtimeClient } from "@tropicalhub/kit-realtime-client";

const client = createRealtimeClient({
  url: "wss://api.example.com/realtime",
  baseDelayMs: 500,
  maxDelayMs: 30_000,
});
```

<details>
<summary>⚙️ <strong>Options</strong></summary>

`createBrowserRealtimeClient(options)` accepts every option below except `url`, plus `path` (default `/realtime`).

| Option                  | Default       | Meaning                                                               |
| ----------------------- | ------------- | --------------------------------------------------------------------- |
| `url`                   | required      | `wss://host/realtime`. A function is read on every attempt            |
| `createSocket`          | `WebSocket`   | Bring your own socket (anything matching `SocketLike`)                |
| `schedule`              | `setTimeout`  | Timer seam; tests drive it by hand                                    |
| `random`                | `Math.random` | Source of jitter                                                      |
| `baseDelayMs`           | 500           | First reconnect delay                                                 |
| `maxDelayMs`            | 30,000        | Backoff ceiling                                                       |
| `failuresBeforePolling` | 2             | Failed attempts in a row before subscribers with `poll` start polling |
| `connectTimeoutMs`      | 8,000         | Give up on a handshake that never completes                           |
| `defaultPollMs`         | 3,000         | Poll interval when `poll` returns nothing                             |

</details>

## 🤝 Pairs well with

| Package                                                                                | What it adds                                                                                                                                             |
| -------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [`@tropicalhub/kit-realtime`](https://www.npmjs.com/package/@tropicalhub/kit-realtime) | The server: declared channels, authorization, the hub and the outbox. Its `/protocol` entry point defines the channel formats you share with this client |
| [`@tropicalhub/kit-react`](https://www.npmjs.com/package/@tropicalhub/kit-react)       | `useChannelEvents` and `useRealtimeStatus` hooks that tie this client to a component's lifecycle                                                         |

## 🧪 Testing

`@tropicalhub/kit-realtime-client/testing` has two helpers for screen tests and storybooks.

**`createFakeRealtimeClient()`** is a scriptable stand-in. Nothing connects; the test says what arrives.

```ts
import { subscribeTo } from "@tropicalhub/kit-realtime-client";
import { createFakeRealtimeClient } from "@tropicalhub/kit-realtime-client/testing";

const fake = createFakeRealtimeClient();
const carriers: string[] = [];

subscribeTo(fake, orderFormat, "tok_0123456789abcdefghij", {
  on: { "order.shipped": (payload) => carriers.push(payload.carrier) },
});

fake.emit(orderFormat.name("tok_0123456789abcdefghij"), "order.shipped", {
  carrier: "ACME Express",
});
// carriers is now ["ACME Express"]

fake.resync(orderFormat.name("tok_0123456789abcdefghij")); // trigger onResync
fake.forbid(orderFormat.name("tok_0123456789abcdefghij")); // trigger onForbidden
fake.setStatus("polling"); // drive the status
await fake.runPolls(orderFormat.name("tok_0123456789abcdefghij")); // run every poll once
```

**`createFakeSocketHarness()`** runs the **real** client on fake sockets and hand-driven timers, so you can prove backoff, resume and polling.

```ts
import { createFakeSocketHarness } from "@tropicalhub/kit-realtime-client/testing";

const harness = createFakeSocketHarness();
harness.client.subscribe("order:tok_0123456789abcdefghij", { onEvent: () => {} });
harness.last().open(); // the connection opens and the server says hello
harness.last().drop(); // the network dies
await harness.advance(1_000); // time passes, the client reconnects
```

## 🤖 For AI agents

This package ships an agent skill, `tropicalhub-kit-realtime-client`, with the correct setup, the patterns and the pitfalls of the client: one shared socket, resync, polling fallback and testing with the fakes. Install it into your project so Claude Code, Cursor, Codex and other agents use the library correctly:

```bash
bunx @tropicalhub/skills install
```

The command finds the skills that ship inside every installed `@tropicalhub/*` package and copies them into `.claude/skills` and `.agents/skills`. Run it again after upgrading the packages to keep the skills in sync. The package also ships `llms.txt`, `llms-full.txt` and `AGENTS.md` (the full reference, generated from the code) next to this README.

## 📄 License

MIT © Tropical Hub
