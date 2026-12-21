import { expect, test } from "bun:test";
import { IDBFactory } from "fake-indexeddb";
import { httpSend } from "./http.ts";
import { indexedDbDraftStorage, indexedDbOutboxStorage } from "./indexed-db-storage.ts";
import { type OutboxRequest } from "./outbox.ts";
import { createBrowserDrafts, type BrowserEnvironment } from "./runtime.ts";
import { createTabChannel, createTabLock } from "./tabs.ts";
import {
  createFakeClock,
  createTestNetwork,
  memoryDraftStorage,
  memoryOutboxStorage,
  runDraftStorageConformance,
} from "./testing.ts";
import { createDraftRoutes, createMemoryDraftRepository } from "./server.ts";

/** A `localStorage` that two tabs share. */
function sharedStorage(): Storage {
  const items = new Map<string, string>();
  return {
    get length() {
      return items.size;
    },
    clear: () => items.clear(),
    getItem: (key) => items.get(key) ?? null,
    key: (index) => [...items.keys()][index] ?? null,
    removeItem: (key) => void items.delete(key),
    setItem: (key, value) => void items.set(key, value),
  };
}

const place = (personId: string, extra: object = {}) => ({
  database: "app-drafts",
  personId,
  ...extra,
});
const storagesOf = (options: object) => ({
  drafts: indexedDbDraftStorage(place("ana", options)),
  outbox: indexedDbOutboxStorage(place("ana", options)),
});

runDraftStorageConformance("indexeddb", async () =>
  storagesOf({ indexedDb: new IDBFactory(), reserve: null }),
);
runDraftStorageConformance("localstorage reserve", async () =>
  storagesOf({ indexedDb: null, reserve: sharedStorage() }),
);
runDraftStorageConformance("memory, with nothing else", async () =>
  storagesOf({ indexedDb: null, reserve: null }),
);

test("what was kept is still there after a reload, and two people of one browser never read each other's", async () => {
  const factory = new IDBFactory();
  const draft = (text: string) => ({
    key: "note:new",
    values: { text },
    base: null,
    savedAt: "2026-12-20T12:00:00.000Z",
    isRemoved: false,
    isSynced: false,
    refusal: null,
  });
  const ana = indexedDbDraftStorage(place("ana", { indexedDb: factory }));
  const bia = indexedDbDraftStorage(place("bia", { indexedDb: factory }));
  await ana.write(draft("ana's"));
  await bia.write(draft("bia's"));
  const reloaded = indexedDbDraftStorage(place("ana", { indexedDb: factory }));
  expect((await reloaded.readAll()).map(({ values }) => values)).toEqual([{ text: "ana's" }]);
  await reloaded.clear();
  expect(await reloaded.readAll()).toEqual([]);
  expect((await bia.readAll()).map(({ values }) => values)).toEqual([{ text: "bia's" }]);
  // The same in the reserve.
  const reserve = sharedStorage();
  const reserveOf = (personId: string) =>
    indexedDbDraftStorage(place(personId, { indexedDb: null, reserve }));
  await reserveOf("ana").write(draft("ana's"));
  await reserveOf("bia").write(draft("bia's"));
  expect((await reserveOf("ana").readAll()).map(({ values }) => values)).toEqual([
    { text: "ana's" },
  ]);
});

test("one tab sends at a time with Web Locks, and with the lease of the reserve", async () => {
  const run = async (lock: ReturnType<typeof createTabLock>) => {
    let inside = 0;
    let most = 0;
    const turn = async () => {
      inside += 1;
      most = Math.max(most, inside);
      await Bun.sleep(5);
      inside -= 1;
    };
    await Promise.all([lock(turn), lock(turn), lock(turn)]);
    return most;
  };
  // Web Locks: what the browser gives is one at a time, by name.
  let tail = Promise.resolve();
  const locks = {
    request: ((_name: string, callback: () => Promise<void>) =>
      (tail = tail.then(callback))) as unknown as LockManager["request"],
  };
  expect(await run(createTabLock("outbox", { locks }))).toBe(1);
  // The reserve: three tabs that share one storage.
  const storage = sharedStorage();
  const tabs = [1, 2, 3].map(() =>
    createTabLock("outbox", { locks: null, storage, sleep: (ms) => Bun.sleep(Math.min(ms, 2)) }),
  );
  let inside = 0;
  let most = 0;
  let ran = 0;
  await Promise.all(
    tabs.map((lock) =>
      lock(async () => {
        inside += 1;
        most = Math.max(most, inside);
        ran += 1;
        await Bun.sleep(5);
        inside -= 1;
      }),
    ),
  );
  expect([most, ran]).toEqual([1, 3]);
  expect(storage.getItem("outbox:lock")).toBeNull();
});

test("a lease that nobody renews is taken over, and a tab that waits too long gives up this turn", async () => {
  const storage = sharedStorage();
  storage.setItem("outbox:lock", JSON.stringify({ token: "closed tab", until: Date.now() - 1 }));
  let ran = 0;
  await createTabLock("outbox", { locks: null, storage })(async () => void (ran += 1));
  expect(ran).toBe(1);
  storage.setItem("outbox:lock", JSON.stringify({ token: "busy tab", until: Date.now() + 60_000 }));
  await createTabLock("outbox", {
    locks: null,
    storage,
    waitMs: 30,
    sleep: (ms) => Bun.sleep(Math.min(ms, 5)),
  })(async () => void (ran += 1));
  expect(ran).toBe(1);
  // Without Web Locks and without storage there is nobody to wait for.
  await createTabLock("outbox", { locks: null, storage: null })(async () => void (ran += 1));
  expect(ran).toBe(2);
});

test("the tabs tell each other that the queue changed: by BroadcastChannel, and by storage events where there is none", async () => {
  const [first, second] = [createTabChannel("queue"), createTabChannel("queue")];
  const heard: string[] = [];
  first.subscribe(() => heard.push("first"));
  second.subscribe(() => heard.push("second"));
  first.post();
  await Bun.sleep(20);
  expect(heard).toEqual(["second"]);
  first.close();
  second.close();

  // The reserve: a write to the shared storage, heard by the other tab as an event.
  const listeners: ((event: Event) => void)[] = [];
  const target = {
    addEventListener: (_type: string, listener: EventListenerOrEventListenerObject) =>
      void listeners.push(listener as (event: Event) => void),
    removeEventListener: () => undefined,
  };
  const storage = sharedStorage();
  const reserve = createTabChannel("queue", { broadcast: null, storage, target });
  const reserved: string[] = [];
  reserve.subscribe(() => reserved.push("heard"));
  for (const listener of listeners)
    listener(Object.assign(new Event("storage"), { key: "other:changed" }));
  expect(reserved).toEqual([]);
  reserve.post();
  const key = "queue:changed";
  expect(storage.getItem(key)).not.toBeNull();
  for (const listener of listeners) listener(Object.assign(new Event("storage"), { key }));
  expect(reserved).toEqual(["heard"]);
});

/** A server that makes a note once per `Idempotency-Key`, whatever the answer that reached the browser. */
function notesServer() {
  const made = new Map<string, unknown>();
  const repository = createMemoryDraftRepository();
  const drafts = createDraftRoutes(repository, {
    path: "/api/drafts",
    authenticate: () => ({ id: "ana" }),
  });
  const network = createTestNetwork(async (request) => {
    const { pathname } = new URL(request.url);
    if (pathname === "/api/notes") {
      const body = (await request.json()) as { text: string };
      if (body.text === "refuse me")
        return Response.json(
          { error: { code: "invalid_value", fields: { text: "already_exists" } } },
          { status: 422 },
        );
      made.set(request.headers.get("idempotency-key") ?? "none", body);
      return Response.json({ ok: true }, { status: 201 });
    }
    return drafts.fetch(request);
  });
  return { made, network, repository };
}

/** The window and the document of a page, as plain targets the test fires events on. */
function page(): BrowserEnvironment & {
  window: EventTarget;
  document: EventTarget & { visibilityState: string };
  online: boolean;
} {
  const window = new EventTarget();
  const document = Object.assign(new EventTarget(), { visibilityState: "visible" });
  const environment = {
    window,
    document,
    online: false,
    isOnline: () => environment.online,
    place: () => "/notes/new",
  };
  return environment as never;
}

const sendNote = (text: string): OutboxRequest[] => [
  { method: "POST", path: "/api/notes", body: { id: "n1", text } },
];

test("a send without connection waits, goes once when the connection is back, and the draft goes with it", async () => {
  const { made, network } = notesServer();
  const clock = createFakeClock();
  const environment = page();
  const runtime = createBrowserDrafts({
    personId: "ana",
    routes: "/api/drafts",
    fetch: network.fetch,
    storage: { drafts: memoryDraftStorage(), outbox: memoryOutboxStorage() },
    clock,
    channel: null,
    environment,
  });
  await Bun.sleep(0);
  const outcomes: string[] = [];
  runtime.onOutcome((outcome) => outcomes.push(outcome.kind));
  runtime.store.keep("note:new", { text: "typed offline" }, null);
  network.isOnline = false;
  await runtime.queue({
    draftKey: "note:new",
    label: "A note",
    requests: sendNote("typed offline"),
    keepsDraft: false,
  });
  await runtime.outbox.flush();
  expect(runtime.outbox.entries()).toHaveLength(1);
  expect(made.size).toBe(0);

  // The connection is back: the `online` event of the page sends it, and a second one finds nothing to send.
  network.isOnline = true;
  environment.window.dispatchEvent(new Event("online"));
  environment.window.dispatchEvent(new Event("online"));
  await Bun.sleep(10);
  await runtime.outbox.flush();
  expect(network.received.filter(({ path }) => path === "/api/notes")).toHaveLength(1);
  expect(made.size).toBe(1);
  expect(outcomes).toEqual(["taken"]);
  expect(runtime.outbox.entries()).toEqual([]);
  expect(runtime.store.read("note:new")).toBeNull();
  runtime.stop();
});

test("a send whose answer was lost goes again with the same key and makes one record, and a reload goes on with the queue", async () => {
  const { made, network } = notesServer();
  const storage = { drafts: memoryDraftStorage(), outbox: memoryOutboxStorage() };
  const open = () =>
    createBrowserDrafts({
      personId: "ana",
      routes: "/api/drafts",
      fetch: network.fetch,
      storage,
      clock: createFakeClock(),
      channel: null,
      environment: null,
    });
  const first = open();
  await Bun.sleep(0);
  network.loseAnswers = true;
  await first.queue({
    draftKey: "note:new",
    label: "A note",
    requests: sendNote("hello"),
    keepsDraft: false,
  });
  await first.outbox.flush();
  expect(first.outbox.entries()).toHaveLength(1);
  expect(made.size).toBe(1);

  // The page is reloaded with the answer still lost: a new runtime reads the queue and sends it on its own.
  first.stop();
  network.loseAnswers = false;
  const second = open();
  await Bun.sleep(10);
  expect(second.outbox.entries()).toEqual([]);
  expect(made.size).toBe(1);
  const keys = network.received
    .filter(({ path }) => path === "/api/notes")
    .map(({ idempotencyKey }) => idempotencyKey);
  expect(keys).toHaveLength(2);
  expect(keys[1]).toBe(keys[0]!);
  second.stop();
});

test("two tabs of one browser: both see the queue, and what waits is sent once", async () => {
  const { made, network } = notesServer();
  const storage = { drafts: memoryDraftStorage(), outbox: memoryOutboxStorage() };
  let tail = Promise.resolve();
  const exclusively = async (run: () => Promise<void>) => {
    tail = tail.then(run);
    await tail;
  };
  const tab = () =>
    createBrowserDrafts({
      personId: "ana",
      routes: "/api/drafts",
      fetch: network.fetch,
      storage,
      clock: createFakeClock(),
      exclusively,
      channel: createTabChannel("tabs-ana"),
      environment: null,
    });
  const [one, other] = [tab(), tab()];
  await Bun.sleep(0);
  network.isOnline = false;
  await one.queue({
    draftKey: "note:new",
    label: "A note",
    requests: sendNote("from tab one"),
    keepsDraft: false,
  });
  await Bun.sleep(20);
  expect(other.outbox.entries().map((entry) => entry.label)).toEqual(["A note"]);

  network.isOnline = true;
  await Promise.all([one.outbox.flush(), other.outbox.flush(), one.outbox.flush()]);
  await Bun.sleep(20);
  expect(made.size).toBe(1);
  expect(network.received.filter(({ path }) => path === "/api/notes")).toHaveLength(1);
  expect(one.outbox.entries()).toEqual([]);
  expect(other.outbox.entries()).toEqual([]);
  one.stop();
  other.stop();
});

test("a send the server refuses on return goes back to its draft with the field, and the draft is not lost", async () => {
  const { network } = notesServer();
  const runtime = createBrowserDrafts({
    personId: "ana",
    routes: "/api/drafts",
    fetch: network.fetch,
    storage: { drafts: memoryDraftStorage(), outbox: memoryOutboxStorage() },
    clock: createFakeClock(),
    channel: null,
    environment: null,
  });
  await Bun.sleep(0);
  const outcomes: string[] = [];
  runtime.onOutcome((outcome) =>
    outcomes.push(
      outcome.kind === "refused" ? `refused ${outcome.refusal.fields.text}` : outcome.kind,
    ),
  );
  runtime.store.keep("note:new", { text: "refuse me" }, null);
  await runtime.queue({
    draftKey: "note:new",
    label: "A note",
    requests: sendNote("refuse me"),
    keepsDraft: false,
  });
  await runtime.outbox.flush();
  expect(outcomes).toEqual(["refused already_exists"]);
  expect(runtime.outbox.entries()).toEqual([]);
  expect(runtime.store.read("note:new")?.values).toEqual({ text: "refuse me" });
  expect(runtime.store.takeRefusal("note:new")?.fields).toEqual({ text: "already_exists" });
  runtime.stop();
});

test("hiding the page writes what waits for the pause, the retry sends while something waits, and leaving empties the browser", async () => {
  const { network } = notesServer();
  const clock = createFakeClock();
  const environment = page();
  const storage = { drafts: memoryDraftStorage(), outbox: memoryOutboxStorage() };
  const runtime = createBrowserDrafts({
    personId: "ana",
    routes: "/api/drafts",
    fetch: network.fetch,
    storage,
    clock,
    channel: null,
    environment,
  });
  await Bun.sleep(0);
  runtime.store.keep("note:new", { text: "typing" }, null);
  expect(storage.drafts.kept.size).toBe(0);
  environment.document.visibilityState = "hidden";
  environment.document.dispatchEvent(new Event("visibilitychange"));
  await Bun.sleep(0);
  expect(storage.drafts.kept.get("note:new")?.values).toEqual({ text: "typing" });

  network.isOnline = false;
  await runtime.queue({
    draftKey: "note:new",
    label: "A note",
    requests: sendNote("typing"),
    keepsDraft: false,
  });
  expect(runtime.outbox.entries()).toHaveLength(1);
  network.isOnline = true;
  environment.online = true;
  clock.advance(15_000);
  await Bun.sleep(10);
  expect(runtime.outbox.entries()).toEqual([]);

  runtime.store.keep("other:new", { text: "x" }, null);
  await runtime.store.flush();
  await runtime.leave();
  expect([storage.drafts.kept.size, storage.outbox.kept.size]).toEqual([0, 0]);
  expect(clock.pending()).toBe(0);
});

test("leaving while the account still answers keeps nothing in the browser, and the other tabs hear of it", async () => {
  const { network, repository } = notesServer();
  await repository.put("ana", "note:new", {
    values: { text: "private" },
    base: null,
    savedAt: "2026-12-20T11:00:00.000Z",
  });
  const listed = Promise.withResolvers<void>();
  const asked = Promise.withResolvers<void>();
  const storage = { drafts: memoryDraftStorage(), outbox: memoryOutboxStorage() };
  const database = `leaving-${crypto.randomUUID()}`;
  const otherTab = createTabChannel(`${database}:ana`);
  const heard = new Promise<void>((resolve) => otherTab.subscribe(resolve));
  const runtime = createBrowserDrafts({
    personId: "ana",
    database,
    routes: "/api/drafts",
    fetch: async (input, init) => {
      const response = await network.fetch(input, init);
      asked.resolve();
      await listed.promise;
      return response;
    },
    storage,
    clock: createFakeClock(),
    environment: null,
  });
  await asked.promise;
  const pulling = runtime.store.pull();
  await runtime.leave();
  listed.resolve();
  await pulling;
  expect(storage.drafts.kept.size).toBe(0);
  expect(runtime.store.read("note:new")).toBeNull();
  await heard;
  otherTab.close();
});

test("a draft the account will never take does not hold the others back, and is only told again when it changes", async () => {
  const { network, repository } = notesServer();
  const runtime = createBrowserDrafts({
    personId: "ana",
    routes: "/api/drafts",
    fetch: network.fetch,
    storage: { drafts: memoryDraftStorage(), outbox: memoryOutboxStorage() },
    clock: createFakeClock(),
    channel: null,
    environment: null,
  });
  await runtime.store.load();
  const tooBig = "x".repeat(300 * 1024);
  runtime.store.keep("report:new", { text: tooBig }, null);
  runtime.store.keep("note:new", { text: "small" }, null);
  await runtime.store.push();
  await runtime.store.push();
  expect((await repository.find("ana", "note:new"))?.values).toEqual({ text: "small" });
  expect(runtime.store.state("report:new")).toBe("device");
  const writesOf = (key: string) =>
    network.received.filter(
      ({ method, path }) => method === "PUT" && decodeURIComponent(path).endsWith(key),
    ).length;
  expect(writesOf("report:new")).toBe(1);
  runtime.store.keep("report:new", { text: "shorter" }, null);
  await runtime.store.push();
  expect(runtime.store.state("report:new")).toBe("account");
  runtime.stop();
});

test("a draft the account could not take for a moment is told again by the retry, without anybody typing", async () => {
  const { network, repository } = notesServer();
  const clock = createFakeClock();
  const environment = page();
  environment.online = true;
  let isDown = true;
  const told = Promise.withResolvers<void>();
  const runtime = createBrowserDrafts({
    personId: "ana",
    routes: "/api/drafts",
    fetch: async (input, init) => {
      if (isDown) return new Response(null, { status: 503 });
      const response = await network.fetch(input, init);
      if (init?.method === "PUT") told.resolve();
      return response;
    },
    storage: { drafts: memoryDraftStorage(), outbox: memoryOutboxStorage() },
    clock,
    channel: null,
    environment,
  });
  await runtime.store.load();
  runtime.store.keep("note:new", { text: "typed" }, null);
  await runtime.store.push();
  clock.advance(3_000);
  await runtime.store.push();
  expect(runtime.store.state("note:new")).toBe("device");
  isDown = false;
  clock.advance(15_000);
  await told.promise;
  expect((await repository.find("ana", "note:new"))?.values).toEqual({ text: "typed" });
  runtime.stop();
});

test("httpSend waits on what the server cannot answer now and returns the fields of any other refusal", async () => {
  const answers = [
    () => Promise.reject(new TypeError("Failed to fetch")),
    () => Promise.resolve(new Response(null, { status: 401 })),
    () => Promise.resolve(new Response(null, { status: 503 })),
    () => Promise.resolve(new Response(null, { status: 429 })),
    () =>
      Promise.resolve(
        Response.json(
          { error: { code: "invalid_value", fields: { name: "required" } } },
          { status: 422 },
        ),
      ),
    () => Promise.resolve(new Response("<html>", { status: 400 })),
    () => Promise.resolve(new Response(null, { status: 201 })),
  ];
  const send = httpSend(undefined, () => (answers.shift() as () => Promise<Response>)());
  const request: OutboxRequest = { method: "POST", path: "/x", body: {} };
  const results = [];
  for (let index = 0; index < 7; index += 1) results.push(await send(request));
  expect(results).toEqual([
    { outcome: "unreached" },
    { outcome: "unreached" },
    { outcome: "unreached" },
    { outcome: "unreached" },
    { outcome: "refused", code: "invalid_value", fields: { name: "required" } },
    { outcome: "refused", code: "invalid_value", fields: {} },
    { outcome: "taken" },
  ]);
});
