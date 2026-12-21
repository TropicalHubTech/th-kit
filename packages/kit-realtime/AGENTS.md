# @tropicalhub/kit-realtime

Declarative realtime: a protocol, channels with declared authorization, a hub for `Bun.serve` fed by an outbox, and a Postgres adapter with LISTEN/NOTIFY.

## Declaring a channel

```ts
const orderFormat = defineChannelFormat<{ "order.shipped": { carrier: string } }>({
  kind: "order",
  prefix: "order:",
  key: "token",
  events: ["order.shipped"],
});
const channels = createChannelRegistry([
  defineChannel(orderFormat, {
    by: "token",
    exists: sqlCheck(db, "SELECT 1 FROM orders WHERE token = $1"),
  }),
]);
```

The format (`@tropicalhub/kit-realtime/protocol`) is shared with the client: it builds the name (`orderFormat.name(token)`) and types the payload of each event. Creating a new channel is a declaration; the hub is never edited.

## Authorization (always declared, rechecked on every subscription)

`token` (the secret in the name is the credential and the thing must exist), `same_user`, `owner` (with an optional `open` for things with no owner), `owner_or_admin`, `admin`, `public`. Forbidden, nonexistent and malformed all answer the same (`forbidden`), so nobody can probe ids. Access revoked on a resubscription drops the previous subscription.

**When access changes** (a role taken, a person removed from a project, somebody disabled), say so in the transaction of the change:

```ts
await appendEvent(tx, accessChanged([personId]));
```

Every hub closes the connections of those people with `CloseCode.AccessChanged`, and kit-realtime-client comes back at once: the session and the administrator flag are read again, each channel is authorized again, and the ones they keep resume with nothing missed. What they lost answers `forbidden` (`onForbidden`); what was refused before is asked for again, so access gained shows without a reload. Without this event a subscription goes on until the socket closes.

**Cutting now, in this process.** After the commit that took the access away, call `hub.disconnect({ userId })` or `hub.disconnect({ sessionId })` to close those sockets at once with `CloseCode.SessionEnded` (the client comes back through `authenticate`), or `await hub.revalidate({ userId })` to run `canSubscribe` again on their live subscriptions: the ones no longer allowed are dropped and answered `forbidden` (`onForbidden`), the others are untouched. Pass `{ isAdmin }` as the second argument when the administrator flag changed (a connection keeps the one it opened with). The match is exactly one of `userId` or `sessionId`. Both calls act on this instance only: with several instances the call must reach all of them (`accessChanged` does, through the outbox).

## Starting the hub

```ts
const hub = createRealtimeHub({
  outbox: createPostgresOutbox(fromBunSql(sql)),
  channels,
  allowedOrigins: ["https://app.example.com"],
  authenticate,
  checkSessions,
});
const server = Bun.serve({
  fetch: async (req, s) => {
    const r = await hub.upgrade(req, s);
    return r === null ? app(req) : r;
  },
  websocket: hub.websocket,
});
await hub.start(server);
```

`upgrade` returns a `Response` to refuse, `undefined` when it performed the upgrade and `null` for another path (you handle it).

## Who writes events

In the same transaction as the change: `appendEvent(tx, { channel, event, payload })` (`@tropicalhub/kit-realtime/postgres`). Schema in `sql/realtime-outbox.sql` (idempotent). The outbox can be pruned with `trimOutbox` in a cron.

## Performance (why it is built this way)

The event is serialized once and delivered through Bun's native pub/sub: the JavaScript cost does not grow with the number of sockets. No query per socket; sessions are checked in batches (`checkSessions` receives all the ids at once, always as text; `Principal.sessionId` accepts a number). Use that same batch to update the "last seen" of the listed sessions (a single `UPDATE ... WHERE id = ANY($1)`): a socket open for hours makes no HTTP request, so the session would look idle. A key format of `identifier` suits a public reference such as an order number (`ABC-1234`). A slow client is closed by the backpressure limit and resumes from its last id.

## Limits

`limits` of `createRealtimeHub`. The two to look at: `maxConnectionsPerIp` (20) counts everybody behind one address, so raise it for an office, several tabs each; `maxSubscriptionsPerConnection` (16) is how many channels one page may hear, and the burst of frames grows with it unless you set `messageBurst`. A channel refused for lack of place, or because the database blinked, is asked for again by the client.

## Resume

The client sends `after`; the server resends what is missing, or says `resync` when the history cannot be trusted (first subscription, trimmed rows, too many rows). Events that arrive while the replay is being read sit in a ring per channel and go out in the same synchronous step in which the socket joins the topic: no gap and no reordering.

## Testing

`runChannelAuthorizationMatrix(registry, fixtures)` and `runOutboxConformance(name, factory)` from `@tropicalhub/kit-realtime/testing`. The matrix requires one fixture per declared channel.

## For AI agents

The package ships the `tropicalhub-kit-realtime` agent skill in `skills/` (installation, patterns and pitfalls; tests with the fakes), plus `llms.txt`, `llms-full.txt` and this `AGENTS.md`. To install the skills in the consumer's project: `bunx @tropicalhub/skills install` (copies the skills of every installed `@tropicalhub/*` package into `.claude/skills` and `.agents/skills`; run it again after updating the packages). The skill is only instructions and references; the full reference remains in `node_modules/@tropicalhub/kit-realtime/llms-full.txt`.

## Exports reference

<!-- exports:start (generated by `bun run docs:agents`, do not edit) -->

### `@tropicalhub/kit-realtime`

- `const accessChanged`: The event that says what these people may hear has changed.
- `type Authorization`
- `interface ChannelDeclaration<Format extends ChannelFormat<any>`
- `interface ChannelFormat<Events extends EventMap`: The shape of one kind of channel, declared once and shared by the server (parse and authorise) and the screens (build the name, type the payloads).
- `interface ChannelFormatSpec<Events extends EventMap>`
- `interface ChannelRegistry`
- `type ClientMessage`
- `const CloseCode`: WebSocket close codes the server uses on purpose.
- `function compareEventIds(a: string, b: string): number`: Numeric comparison of two event ids (strings, because a bigint does not fit a JSON number).
- `interface ConnectionData`
- `type ConnectionMatch`: Who a cut reaches: every connection of one person, or every connection of one session (never both, never neither).
- `function createChannelRegistry(`: Kinds are unique and no two share a prefix and suffix, or the server does not start.
- `function createMemoryOutbox(options:`
- `function createRealtimeHub(options: HubOptions)`
- `const DEFAULT_HUB_LIMITS: HubLimits`
- `const DEFAULT_REALTIME_PATH`
- `function defineChannel<Format extends ChannelFormat<any>>(`: Declares a channel: its format plus how a subscription is authorised.
- `function defineChannelFormat<Events extends EventMap>(`
- `const ErrorCode`
- `interface EventMessage`
- `type EventsOf<Format extends ChannelFormat<any>>`: The event names of a channel format.
- `const HEARTBEAT_SECONDS`: The server sends `heartbeat` this often; a client that hears nothing for twice as long treats the socket as dead.
- `interface HubLimits`
- `interface HubOptions`
- `const isEventId`
- `const KEY_SHAPES`: How the key inside a channel name looks, and how it is normalised (a UUID is lower-cased).
- `interface KeyShape`
- `type KeyShapeName`
- `const MAX_CLIENT_MESSAGE_BYTES`: Client frames are tiny (a channel name and an id); anything bigger is refused.
- `const MAX_SUBSCRIPTIONS_PER_CONNECTION`: The default of `HubLimits.maxSubscriptionsPerConnection`.
- `interface MemoryOutbox extends Outbox`
- `interface NewEvent`
- `interface Outbox`
- `interface OutboxRow`
- `function parseClientMessage(text: string): ClientMessage | null`: Server side: a frame from a client, or null when it is not one.
- `interface ParsedChannel`
- `function parseServerMessage(text: string): ServerMessage | null`: Client side: a frame from the server, or null when it is not one (the client ignores it: forward compatible).
- `type PayloadOf<Format extends ChannelFormat<any>, Name extends string>`: The payload type of one event of a channel format.
- `interface Principal extends Viewer`: Who opened the socket, as the auth hook resolved it.
- `type RealtimeHub`
- `type ServerMessage`
- `interface Viewer`
- `interface ViewerUpdate`: What a person is now, when it changed together with the access (the connection keeps what it opened with otherwise).

### `@tropicalhub/kit-realtime/protocol`

- `interface ChannelFormat<Events extends EventMap`: The shape of one kind of channel, declared once and shared by the server (parse and authorise) and the screens (build the name, type the payloads).
- `interface ChannelFormatSpec<Events extends EventMap>`
- `type ClientMessage`
- `const CloseCode`: WebSocket close codes the server uses on purpose.
- `function compareEventIds(a: string, b: string): number`: Numeric comparison of two event ids (strings, because a bigint does not fit a JSON number).
- `const DEFAULT_REALTIME_PATH`
- `function defineChannelFormat<Events extends EventMap>(`
- `const ErrorCode`
- `interface EventMessage`
- `type EventsOf<Format extends ChannelFormat<any>>`: The event names of a channel format.
- `const HEARTBEAT_SECONDS`: The server sends `heartbeat` this often; a client that hears nothing for twice as long treats the socket as dead.
- `const isEventId`
- `const KEY_SHAPES`: How the key inside a channel name looks, and how it is normalised (a UUID is lower-cased).
- `interface KeyShape`
- `type KeyShapeName`
- `const MAX_CLIENT_MESSAGE_BYTES`: Client frames are tiny (a channel name and an id); anything bigger is refused.
- `const MAX_SUBSCRIPTIONS_PER_CONNECTION`: The default of `HubLimits.maxSubscriptionsPerConnection`.
- `function parseClientMessage(text: string): ClientMessage | null`: Server side: a frame from a client, or null when it is not one.
- `function parseServerMessage(text: string): ServerMessage | null`: Client side: a frame from the server, or null when it is not one (the client ignores it: forward compatible).
- `type PayloadOf<Format extends ChannelFormat<any>, Name extends string>`: The payload type of one event of a channel format.
- `type ServerMessage`

### `@tropicalhub/kit-realtime/postgres`

- `async function appendEvent(db: SqlRunner, event: NewEvent): Promise<OutboxRow>`: Writes an event with the caller's own transaction runner: it exists exactly when that change committed.
- `function createPostgresOutbox(db: PostgresClient): Outbox`
- `const fromBunSql`: Adapts a Bun `SQL` pool (query and LISTEN).
- `interface PostgresClient extends SqlRunner`
- `const sqlCheck`: A `exists` / `owns` / `open` function for `defineChannel` from one SQL text (`$1` = key, `$2` = person id).
- `interface SqlRunner`
- `async function trimOutbox(db: SqlRunner, olderThanSeconds: number): Promise<number>`: Deletes events older than this many seconds (run from a cron).

### `@tropicalhub/kit-realtime/testing`

- `interface ChannelFixture`
- `function runChannelAuthorizationMatrix(`: The authorization matrix, generated from what each channel declares: for each kind, who may subscribe (owner, other person, anonymous, administrator) and that a thing that does not exist is refused the same as one that i
- `function runOutboxConformance(`: The outbox contract: run it on every implementation (memory, Postgres) so the hub can trust either.

<!-- exports:end -->
