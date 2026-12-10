<div align="center">

# ⚛️ @tropicalhub/kit-react

**Realtime for React in one provider and one hook.**

[![npm version](https://img.shields.io/npm/v/@tropicalhub/kit-react?color=cb3837&logo=npm)](https://www.npmjs.com/package/@tropicalhub/kit-react)
[![license: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](https://opensource.org/licenses/MIT)
[![react: 19](https://img.shields.io/badge/react-19-61dafb?logo=react&logoColor=black)](https://react.dev)
[![types: TypeScript](https://img.shields.io/badge/types-TypeScript-3178c6?logo=typescript&logoColor=white)](https://www.typescriptlang.org)

</div>

---

## ✨ Why

- 🪝 **Hooks, nothing else.** The client's lifecycle is tied to your component's. No business logic lives here: reconnect, resume, polling and dedup all belong to the framework-free client.
- 🏷️ **Typed events.** `useChannelEvents` builds the channel name from a shared format and types each payload.
- 🧘 **No resubscribe churn.** The subscription depends only on the channel name. New handler functions on every render are read through a ref and never resubscribe.
- 🚫 **`null` means silence.** Pass a `null` key (user not loaded yet) and nothing is listened to.
- 🖥️ **SSR friendly.** `useRealtimeStatus` renders `idle` on the server and the real state on the client.

## 📦 Install

```bash
bun add @tropicalhub/kit-react @tropicalhub/kit-realtime-client @tropicalhub/kit-realtime
# npm install @tropicalhub/kit-react @tropicalhub/kit-realtime-client @tropicalhub/kit-realtime
# pnpm add @tropicalhub/kit-react @tropicalhub/kit-realtime-client @tropicalhub/kit-realtime
```

`react` ^19 is a peer dependency. You create the client with `@tropicalhub/kit-realtime-client` and the channel format with `@tropicalhub/kit-realtime/protocol`.

## 🚀 Quick start

```tsx
import { useState } from "react";
import { createBrowserRealtimeClient } from "@tropicalhub/kit-realtime-client";
import { defineChannelFormat } from "@tropicalhub/kit-realtime/protocol";
import { RealtimeProvider, useChannelEvents, useRealtimeStatus } from "@tropicalhub/kit-react";

// The same declaration the server uses.
const cartFormat = defineChannelFormat<{ "cart.changed": { items: number } }>({
  kind: "cart",
  prefix: "cart:user:",
  key: "id",
  events: ["cart.changed"],
});

// Create the client ONCE, outside the render.
const client = createBrowserRealtimeClient();

export function App({ userId }: { userId: number | null }) {
  return (
    <RealtimeProvider client={client}>
      <CartBadge userId={userId} />
    </RealtimeProvider>
  );
}

function CartBadge({ userId }: { userId: number | null }) {
  const [items, setItems] = useState(0);
  const status = useRealtimeStatus();

  useChannelEvents(cartFormat, userId, {
    on: { "cart.changed": (payload) => setItems(payload.items) }, // payload.items is a number
    onResync: () => fetchCart().then((cart) => setItems(cart.items)), // first connect and after gaps
  });

  return <span>{status === "polling" ? "..." : items}</span>;
}
```

## 🧭 API tour

| Export              | What it does                                                             |
| ------------------- | ------------------------------------------------------------------------ |
| `RealtimeProvider`  | Gives every component below it the page's one realtime client            |
| `useChannelEvents`  | Listens on a declared channel format with typed per-event handlers       |
| `useChannel`        | The same for a raw channel name (`string` or `null`)                     |
| `useRealtimeStatus` | The connection state: `idle`, `connecting`, `open` or `polling`          |
| `useRealtimeClient` | The client from context, for anything custom (throws without a provider) |

### 🎯 `useChannelEvents(format, key, handlers)`

```tsx
useChannelEvents(orderFormat, token, {
  on: { "order.shipped": (payload, event) => notify(payload.carrier, event.at) },
  onResync: refetchOrder, // "read the state over HTTP now"
  onForbidden: () => setMessage("This order is not available"),
  poll: async () => {
    await refetchOrder(); // runs on a timer only while the socket is down
  },
});
```

| Handler       | When it runs                                                                              |
| ------------- | ----------------------------------------------------------------------------------------- |
| `on`          | One function per event name, with the payload typed by the format                         |
| `onResync`    | The channel went live (first time, or after a reconnect that may have missed events)      |
| `onForbidden` | The server refused the channel; no events will come                                       |
| `poll`        | The same HTTP read on a timer while the socket is down; may return seconds until the next |

### 🧱 `useChannel(channel, handlers)`

```tsx
useChannel(userId === null ? null : `cart:user:${userId}`, {
  onEvent: (event) => console.log(event.event, event.payload),
  onResync: refetchCart,
});
```

### 🚦 `useRealtimeStatus()`

```tsx
function ConnectionDot() {
  const status = useRealtimeStatus();
  return <i title={status} data-status={status} />;
}
```

<details>
<summary>📐 <strong>Rules worth knowing</strong></summary>

- The subscription depends only on the channel name (and on whether you passed `poll`). Inline handler functions are fine.
- Whether a subscription polls is decided when it subscribes, so keep `poll` either always present or always absent for a given component.
- Without a `RealtimeProvider` above it, a hook throws an error that says what is missing.
- Create the client once outside the render. Creating it during server rendering is harmless: the server never subscribes.

</details>

## 🤝 Pairs well with

| Package                                                                                              | What it adds                                                                                                                 |
| ---------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| [`@tropicalhub/kit-realtime-client`](https://www.npmjs.com/package/@tropicalhub/kit-realtime-client) | The framework-free client these hooks wrap                                                                                   |
| [`@tropicalhub/kit-realtime`](https://www.npmjs.com/package/@tropicalhub/kit-realtime)               | The server: declared channels, authorization, hub and outbox. Its `/protocol` entry point defines the shared channel formats |

## 🧪 Testing

Pass a fake client to the provider and drive it from the test.

```tsx
import { createFakeRealtimeClient } from "@tropicalhub/kit-realtime-client/testing";

const fake = createFakeRealtimeClient();

// render(<RealtimeProvider client={fake}><CartBadge userId={7} /></RealtimeProvider>)

fake.emit("cart:user:7", "cart.changed", { items: 3 }); // the badge now shows 3
fake.setStatus("polling"); // the connection indicator changes
```

## 🤖 For AI agents

This package ships an agent skill, `tropicalhub-kit-react`, with the correct setup, the patterns and the pitfalls of the hooks: provider, typed channel events, resync and testing with the fake client. Install it into your project so Claude Code, Cursor, Codex and other agents use the library correctly:

```bash
bunx @tropicalhub/skills install
```

The command finds the skills that ship inside every installed `@tropicalhub/*` package and copies them into `.claude/skills` and `.agents/skills`. Run it again after upgrading the packages to keep the skills in sync. The package also ships `llms.txt`, `llms-full.txt` and `AGENTS.md` (the full reference, generated from the code) next to this README.

## 📄 License

MIT © Tropical Hub
