import { expect, test } from "bun:test";
import { createDraftStore } from "./draft-store.ts";
import { draftKeyOf } from "./draft-key.ts";
import { keptValues, restoredValues } from "./fields.ts";
import { memoryDraftStorage, memoryOutboxStorage } from "./memory.ts";
import { createOutbox, type OutboxEntry, type OutboxRequest, type SendResult } from "./outbox.ts";
import { isExpired, reconcile } from "./reconcile.ts";
import { createFakeClock, createFakeDraftAccount } from "./testing.ts";

const RECORD = "0a3c1f6e-2b4d-4e8f-9a1b-3c5d7e9f1a2b";

test("the same place gives the same key, the top of the app is `new`, and a name that could not be kept is refused", () => {
  expect(draftKeyOf({ form: "invoice", subjectId: RECORD })).toBe(`invoice:${RECORD}`);
  expect(draftKeyOf({ form: "client", subjectId: null })).toBe("client:new");
  expect(draftKeyOf({ form: "order", subjectId: "1042" })).toBe("order:1042");
  expect(draftKeyOf({ form: "comment", subjectId: RECORD, part: "answer-1" })).toBe(
    `comment:${RECORD}:answer-1`,
  );
  expect(() => draftKeyOf({ form: "Invoice Form", subjectId: null })).toThrow("not a draft key");
  expect(() => draftKeyOf({ form: "invoice", subjectId: "a:b" })).toThrow("not a draft key");
});

test("a field left out is never kept, and never comes back from an older draft that had it", () => {
  const values = { email: "ana@example.com", code: "48151623", file: { name: "a.pdf" } };
  expect(keptValues(values, ["code", "file"])).toEqual({ email: "ana@example.com" });
  const restored = restoredValues(
    { email: "", code: "", file: null },
    { email: "bia@example.com", code: "11112222", gone: "field of an old form" },
    ["code", "file"],
  );
  expect(restored).toEqual({ email: "bia@example.com", code: "", file: null });
});

test("a file is never kept, alone, in a list or inside a value, and the form gets its own back", () => {
  const file = new File(["%PDF"], "contract.pdf");
  const kept = keptValues({
    name: "Coffee",
    contract: file,
    annexes: [file],
    cover: { file, n: 1 },
  });
  expect(kept).toEqual({ name: "Coffee", cover: { n: 1 } });
  const starting = { name: "", contract: null, annexes: [] as File[], cover: { n: 0 } };
  expect(restoredValues(starting, kept)).toEqual({
    name: "Coffee",
    contract: null,
    annexes: [],
    cover: { n: 1 },
  });
});

test("a draft not written for 30 days has expired, and the browser drops it when it reads", async () => {
  const now = "2026-12-20T12:00:00.000Z";
  expect(isExpired({ savedAt: "2026-11-20T12:00:00.001Z" }, now)).toBe(false);
  expect(isExpired({ savedAt: "2026-11-20T12:00:00.000Z" }, now)).toBe(true);
  expect(isExpired({ savedAt: "2026-12-10T12:00:00.000Z" }, now, 10)).toBe(true);
  const storage = memoryDraftStorage();
  const old = {
    key: "client:new",
    values: {},
    base: null,
    isRemoved: false,
    isSynced: true,
    refusal: null,
  };
  await storage.write({ ...old, savedAt: "2026-11-01T00:00:00.000Z" });
  await storage.write({ ...old, key: "holiday:new", savedAt: "2026-12-19T00:00:00.000Z" });
  const store = createDraftStore({
    storage,
    account: createFakeDraftAccount(),
    clock: createFakeClock(now),
  });
  await store.load();
  expect(store.read("client:new")).toBeNull();
  expect(store.read("holiday:new")).not.toBeNull();
  expect([...storage.kept.keys()]).toEqual(["holiday:new"]);
});

/** Two browsers of the same person, one account, a clock that each test moves. */
function twoBrowsers() {
  const account = createFakeDraftAccount();
  const clock = createFakeClock();
  const browser = () => createDraftStore({ storage: memoryDraftStorage(), account, clock });
  return {
    account,
    laptop: browser(),
    phone: browser(),
    tick: () => clock.advance(1_000),
  };
}

test("between the browser and the account the newer draft wins, in either direction", async () => {
  const { account, laptop, phone, tick } = twoBrowsers();
  laptop.keep("client:new", { name: "Coffee" }, null);
  await laptop.push();
  tick();
  phone.keep("client:new", { name: "Coffee Harbour" }, null);
  await phone.push();
  await laptop.pull();
  expect(laptop.read("client:new")?.values).toEqual({ name: "Coffee Harbour" });

  // Without a connection the laptop keeps writing: what it says when it comes back is newer, and stays.
  account.isOnline = false;
  tick();
  laptop.keep("client:new", { name: "Coffee Harbour Ltd" }, null);
  await laptop.push();
  expect(laptop.state("client:new")).toBe("device");
  account.isOnline = true;
  await laptop.push();
  expect(laptop.state("client:new")).toBe("account");
  await phone.pull();
  expect(phone.read("client:new")?.values).toEqual({ name: "Coffee Harbour Ltd" });

  // An older copy that arrives late does not undo the newer one.
  await account.put({
    key: "client:new",
    values: { name: "Coffee" },
    base: null,
    savedAt: "2026-12-20T11:00:00.000Z",
  });
  await phone.pull();
  expect(phone.read("client:new")?.values).toEqual({ name: "Coffee Harbour Ltd" });
});

/** An account with a clock of its own that, like the server, never keeps a draft as written in the future. */
function accountOfServer() {
  const clock = createFakeClock();
  const account = createFakeDraftAccount();
  const put = account.put.bind(account);
  account.put = (draft) =>
    put({ ...draft, savedAt: draft.savedAt > clock.now() ? clock.now() : draft.savedAt });
  return { account, clock };
}

test("a browser whose clock is ahead still takes what another browser writes later", async () => {
  const { account, clock } = accountOfServer();
  const ahead = createFakeClock("2026-12-20T12:10:00.000Z");
  const laptop = createDraftStore({ storage: memoryDraftStorage(), account, clock: ahead });
  const phone = createDraftStore({ storage: memoryDraftStorage(), account, clock });
  laptop.keep("client:new", { name: "Coffee" }, null);
  await laptop.push();
  expect(laptop.state("client:new")).toBe("account");
  clock.advance(60_000);
  await phone.pull();
  phone.keep("client:new", { name: "Coffee Harbour" }, null);
  await phone.push();
  await laptop.pull();
  expect(laptop.read("client:new")?.values).toEqual({ name: "Coffee Harbour" });
});

test("a browser whose clock is behind does not lose what is typed over a draft of another one", async () => {
  const { account, clock } = accountOfServer();
  const behind = createFakeClock("2026-12-20T11:50:00.000Z");
  const laptop = createDraftStore({ storage: memoryDraftStorage(), account, clock: behind });
  const phone = createDraftStore({ storage: memoryDraftStorage(), account, clock });
  phone.keep("client:new", { name: "Coffee" }, null);
  await phone.push();
  await laptop.pull();
  clock.advance(60_000);
  behind.advance(60_000);
  laptop.keep("client:new", { name: "Coffee Harbour" }, null);
  await laptop.push();
  expect(laptop.read("client:new")?.values).toEqual({ name: "Coffee Harbour" });
  expect(account.kept.get("client:new")?.values).toEqual({ name: "Coffee Harbour" });
  await phone.pull();
  expect(phone.read("client:new")?.values).toEqual({ name: "Coffee Harbour" });
});

test("typing is kept in the browser after a pause, in the account after a few seconds, and says where it is", async () => {
  const clock = createFakeClock();
  const storage = memoryDraftStorage();
  const account = createFakeDraftAccount();
  const store = createDraftStore({ storage, account, clock });
  store.keep("note:new", { text: "he" }, null);
  expect(store.state("note:new")).toBe("saving");
  store.keep("note:new", { text: "hello" }, null);
  clock.advance(399);
  expect(storage.kept.size).toBe(0);
  clock.advance(1);
  await store.flush();
  expect(storage.kept.get("note:new")?.values).toEqual({ text: "hello" });
  expect(store.state("note:new")).toBe("device");
  expect(account.kept.size).toBe(0);
  clock.advance(3_000);
  await store.push();
  expect(account.kept.get("note:new")?.values).toEqual({ text: "hello" });
  expect(store.state("note:new")).toBe("account");
});

test("sent in one browser, the draft is gone from the account and from the other browser", async () => {
  const { account, laptop, phone, tick } = twoBrowsers();
  laptop.keep("holiday:new", { name: "Carnival" }, null);
  await laptop.push();
  await phone.pull();
  expect(phone.read("holiday:new")).not.toBeNull();
  tick();
  laptop.remove("holiday:new");
  expect(laptop.read("holiday:new")).toBeNull();
  await laptop.push();
  expect(account.kept.has("holiday:new")).toBe(false);
  await phone.pull();
  expect(phone.read("holiday:new")).toBeNull();
});

test("what is typed while the browser is still writing is not undone when the write ends", async () => {
  const storage = memoryDraftStorage();
  const writes: PromiseWithResolvers<void>[] = [];
  const store = createDraftStore({
    storage: {
      ...storage,
      write: async (draft) => {
        const gate = Promise.withResolvers<void>();
        writes.push(gate);
        await gate.promise;
        await storage.write(draft);
      },
    },
    account: createFakeDraftAccount(),
    clock: createFakeClock(),
  });
  store.keep("note:new", { text: "hel" }, null);
  const first = store.flush();
  store.keep("note:new", { text: "hello" }, null);
  for (const gate of writes.splice(0)) gate.resolve();
  await first;
  expect(store.read("note:new")?.values).toEqual({ text: "hello" });
  const second = store.flush();
  for (const gate of writes.splice(0)) gate.resolve();
  await second;
  expect(storage.kept.get("note:new")?.values).toEqual({ text: "hello" });
});

test("a list of the account asked for before a write ended neither takes the draft away nor brings back one already sent", async () => {
  const account = createFakeDraftAccount();
  const clock = createFakeClock();
  const listed = Promise.withResolvers<void>();
  const store = createDraftStore({
    storage: memoryDraftStorage(),
    account: {
      ...account,
      // The server answers with what it had when it was asked, and the answer takes long to arrive.
      list: async () => {
        const drafts = await account.list();
        await listed.promise;
        return drafts;
      },
    },
    clock,
  });
  store.keep("client:new", { name: "Sent already" }, null);
  await store.push();
  const pulling = store.pull();
  await Promise.resolve();
  clock.advance(1_000);
  store.keep("note:new", { text: "typed offline" }, null);
  store.remove("client:new");
  await store.push();
  await store.push();
  expect([...account.kept.keys()]).toEqual(["note:new"]);
  listed.resolve();
  await pulling;
  expect(store.read("note:new")?.values).toEqual({ text: "typed offline" });
  expect(store.read("client:new")).toBeNull();
});

test("the account answers before the browser has read its drafts: the newer one, still not sent, is not written over", async () => {
  const account = createFakeDraftAccount();
  const clock = createFakeClock();
  const storage = memoryDraftStorage();
  const store = () => createDraftStore({ storage, account, clock });
  const before = store();
  before.keep("note:new", { text: "old" }, null);
  await before.push();
  account.isOnline = false;
  clock.advance(1_000);
  before.keep("note:new", { text: "typed offline" }, null);
  await before.flush();

  account.isOnline = true;
  const disk = Promise.withResolvers<void>();
  const reloaded = createDraftStore({
    storage: { ...storage, readAll: () => disk.promise.then(() => storage.readAll()) },
    account,
    clock,
  });
  const loading = reloaded.load();
  const pulling = reloaded.pull();
  // The account has every chance to answer first.
  for (let turn = 0; turn < 20; turn += 1) await Promise.resolve();
  disk.resolve();
  await Promise.all([loading, pulling]);
  expect(reloaded.read("note:new")?.values).toEqual({ text: "typed offline" });
  expect(storage.kept.get("note:new")?.values).toEqual({ text: "typed offline" });
});

test("leaving the account leaves nothing of the person in the browser", async () => {
  const storage = memoryDraftStorage();
  const store = createDraftStore({
    storage,
    account: createFakeDraftAccount(),
    clock: createFakeClock(),
  });
  store.keep("note:new", { text: "private" }, null);
  await store.flush();
  await store.clear();
  expect(store.read("note:new")).toBeNull();
  expect(storage.kept.size).toBe(0);
});

test("a draft of a change keeps what only the person changed, takes what only somebody else changed, and names what both did", () => {
  const base = { name: "Support", months: "12", fee: "10,000.00", notes: "a" };
  const draft = { name: "Support 2027", months: "12", fee: "12,000.00", notes: "a" };
  const current = { name: "Support", months: "24", fee: "11,000.00", notes: "a" };
  expect(reconcile(base, draft, current)).toEqual({
    values: { name: "Support 2027", months: "24", fee: "12,000.00", notes: "a" },
    conflicts: ["fee"],
  });
  // Both changed it to the same thing: nothing to choose.
  expect(reconcile(base, draft, { ...current, fee: "12,000.00" }).conflicts).toEqual([]);
});

const entryOf = (draftKey: string, requests: OutboxRequest[]): OutboxEntry => ({
  id: crypto.randomUUID(),
  draftKey,
  label: draftKey,
  place: "/",
  requests,
  sentCount: 0,
  queuedAt: new Date().toISOString(),
  keepsDraft: false,
});
const post = (path: string): OutboxRequest => ({ method: "POST", path, body: { id: path } });

test("what waited for the connection is sent once, in order, even when two pages try at the same time", async () => {
  const storage = memoryOutboxStorage();
  const sent: string[] = [];
  let isOnline = false;
  const send = async (request: OutboxRequest): Promise<SendResult> => {
    if (!isOnline) return { outcome: "unreached" };
    sent.push(request.path);
    return { outcome: "taken" };
  };
  // One lock for the two pages, as the browser gives across tabs.
  let turn = Promise.resolve();
  const exclusively = (run: () => Promise<void>) => {
    turn = turn.then(run);
    return turn;
  };
  const taken: string[] = [];
  const page = () =>
    createOutbox({ storage, send, exclusively, onTaken: (entry) => taken.push(entry.draftKey) });
  const [first, second] = [page(), page()];
  await first.add(entryOf("invoice:new", [post("/a")]));
  await first.add(entryOf("client:new", [post("/b"), post("/c")]));
  await first.flush();
  expect(sent).toEqual([]);
  expect(first.entries()).toHaveLength(2);

  isOnline = true;
  await Promise.all([first.flush(), second.flush(), first.flush()]);
  expect(sent).toEqual(["/a", "/b", "/c"]);
  expect(taken).toEqual(["invoice:new", "client:new"]);
  expect(first.entries()).toEqual([]);
});

test("a request that the server took and whose answer was lost goes again with the same key, and each request has its own", async () => {
  const storage = memoryOutboxStorage();
  const keys: (string | undefined)[] = [];
  let answers = 0;
  const outbox = createOutbox({
    storage,
    send: async (request) => {
      keys.push(request.idempotencyKey);
      return answers++ === 0 ? { outcome: "unreached" } : { outcome: "taken" };
    },
  });
  await outbox.add(entryOf("invoice:new", [post("/a"), post("/b")]));
  await outbox.flush();
  await outbox.flush();
  const [first, again, second] = keys;
  expect(first).toBeDefined();
  expect(again).toBe(first);
  expect(second).not.toBe(first);
  // The key the app gave is the one that goes.
  const own = createOutbox({
    storage: memoryOutboxStorage(),
    send: async (request) => {
      keys.push(request.idempotencyKey);
      return { outcome: "taken" };
    },
  });
  await own.add(entryOf("note:new", [{ ...post("/c"), idempotencyKey: "mine" }]));
  await own.flush();
  expect(keys.at(-1)).toBe("mine");
});

test("sending again from the same draft replaces what waited, and a refusal goes back to the draft", async () => {
  const refused: string[] = [];
  const outbox = createOutbox({
    storage: memoryOutboxStorage(),
    send: async () => ({
      outcome: "refused",
      code: "invalid_value",
      fields: { name: "already_exists" },
    }),
    onRefused: (entry, refusal) => refused.push(`${entry.draftKey} ${refusal.fields.name}`),
  });
  await outbox.add(entryOf("client:new", [post("/old")]));
  await outbox.add(entryOf("client:new", [post("/new")]));
  expect(outbox.entries().map((entry) => entry.requests[0]?.path)).toEqual(["/new"]);
  await outbox.flush();
  expect(refused).toEqual(["client:new already_exists"]);
  expect(outbox.entries()).toEqual([]);
});

test("what is given up or replaced while the queue is going is not sent, not even the rest of the one on its way", async () => {
  const storage = memoryOutboxStorage();
  const sent: string[] = [];
  const taken: string[] = [];
  const arrived = Promise.withResolvers<void>();
  const answer = Promise.withResolvers<void>();
  const outbox = createOutbox({
    storage,
    send: async ({ path }) => {
      sent.push(path);
      arrived.resolve();
      await answer.promise;
      return { outcome: "taken" };
    },
    onTaken: (entry) => taken.push(entry.draftKey),
  });
  await outbox.add(entryOf("invoice:new", [post("/a1"), post("/a2")]));
  await outbox.add(entryOf("client:new", [post("/b")]));
  await outbox.add(entryOf("note:new", [post("/old")]));
  const flushing = outbox.flush();
  await arrived.promise;
  await outbox.discard("invoice:new");
  await outbox.discard("client:new");
  await outbox.add(entryOf("note:new", [post("/new")]));
  answer.resolve();
  await flushing;
  await outbox.flush();
  expect(sent).toEqual(["/a1", "/new"]);
  expect(taken).toEqual(["note:new"]);
  expect(await storage.readAll()).toEqual([]);
});

test("a browser that cannot store the queue still sends what was queued, and sends it once", async () => {
  const storage = memoryOutboxStorage();
  const full = () => Promise.reject(new Error("quota exceeded"));
  const sent: string[] = [];
  const send = async ({ path }: OutboxRequest): Promise<SendResult> => {
    sent.push(path);
    return { outcome: "taken" };
  };
  const unwritable = createOutbox({ storage: { ...storage, write: full }, send });
  await unwritable.add(entryOf("invoice:new", [post("/a"), post("/b")]));
  await unwritable.flush();
  await unwritable.flush();
  expect(sent).toEqual(["/a", "/b"]);
  expect(unwritable.entries()).toEqual([]);

  const unremovable = createOutbox({ storage: { ...storage, remove: full }, send });
  await unremovable.add(entryOf("client:new", [post("/c")]));
  await unremovable.flush();
  await unremovable.flush();
  expect(sent).toEqual(["/a", "/b", "/c"]);
  expect(unremovable.entries()).toEqual([]);
});

test("a send cut in the middle goes on from the request that did not arrive, also after a reload", async () => {
  const storage = memoryOutboxStorage();
  const sent: string[] = [];
  let reachable = 1;
  const outbox = createOutbox({
    storage,
    send: async (request) => {
      if (reachable-- <= 0) return { outcome: "unreached" };
      sent.push(request.path);
      return { outcome: "taken" };
    },
  });
  await outbox.add(entryOf("invoice:new", [post("/a"), post("/b")]));
  await outbox.flush();
  expect(sent).toEqual(["/a"]);
  // Reloaded: the queue is read again from the browser.
  const reloaded = createOutbox({
    storage,
    send: async (request) => {
      sent.push(request.path);
      return { outcome: "taken" };
    },
  });
  await reloaded.load();
  expect(reloaded.isWaiting("invoice:new")).toBe(true);
  await reloaded.flush();
  expect(sent).toEqual(["/a", "/b"]);
  expect(await storage.readAll()).toEqual([]);
});
