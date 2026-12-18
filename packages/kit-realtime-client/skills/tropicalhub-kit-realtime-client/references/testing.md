# Testing with the fakes

Import from `@tropicalhub/kit-realtime-client/testing`. No network, no real timers.

## `createFakeRealtimeClient(options?)`

A scriptable `RealtimeClient`. Nothing connects.

- `emit(channel, event, payload?)`: delivers to every subscriber of the channel; ids start at 1 and grow by one.
- `resync(channel)`: runs every `onResync` of the channel.
- `forbid(channel)`: runs every `onForbidden`.
- `setStatus(status)`: `idle`, `connecting`, `open`, `polling`; listeners of `onStatus` run.
- `runPolls(channel)`: awaits every `poll` of the channel (what the real client does on a timer while down).
- `subscribersOf(channel)`: the live subscribers (assert that a screen subscribed or unsubscribed).
- Option `resyncOnSubscribe` (default `true`): each subscribe schedules `onResync` in a microtask, like a first live subscription. Await a microtask before asserting, or disable it to control resync by hand.
- The first subscribe flips the status to `open`; the last unsubscribe flips it back to `idle`.

## `createFakeSocketHarness(overrides?)`

The REAL client over `FakeSocket` and a manual clock. Returns `{ client, sockets, last(), advance(ms) }`. Defaults: `baseDelayMs` 1000, `maxDelayMs` 8000, `random` 0.5 (the first wait is 750 ms).

- `last().open()` fires `onopen` and sends `hello` (`heartbeatSeconds` 20, `authenticated` false).
- `last().receive(message)` plays a server frame (`subscribed`, `event`, `error`, `heartbeat`).
- `last().sent` lists what the client sent (`subscribe`, `unsubscribe`, `ping`); `closedWith` has the close code.
- `last().drop(code = 1006)` simulates a lost connection; `drop(4401)` is an ended session (reconnects at once, not counted as a failure); `drop(4403)` is access that changed (the same, and refused channels are asked for again).
- `advance(ms)` moves the clock and runs due timers in order.

Gotcha: a new socket that never receives `open()` is closed by the connect watchdog after `connectTimeoutMs` (8 s) and replaced. Advance only by the backoff you expect (for example `1_000`), then call `open()`. Advancing far past it creates extra sockets and `last()` points at the wrong one.

## Recipes

Polling while down: build the harness with `failuresBeforePolling: 1` (default 2), subscribe with a `poll` that increments a counter, `last().open()`, `last().drop()`, `await advance(0)`: the status becomes `polling` and the first poll ran. Then `await advance(750)` (the first backoff) and `last().open()` stops the polling again (`status()` is `open`).

Forbidden: after `last().open()`, `last().receive({ type: "error", code: "forbidden", channel })`: `onForbidden` runs once and the channel is never re-subscribed after a reconnect (`last().sent` stays empty on the new socket).

Resync only when the server says so: `receive({ type: "subscribed", channel, cursor: "9", resync: false })` does not call `onResync`; `resync: true` does.
