import { createMemoryAccessStore, SYSTEM } from "@tropicalhub/kit-access";
import { afterAll, describe, expect, test } from "bun:test";
import {
  answer,
  askForTools,
  createFakeProvider,
  createMemoryLedger,
  provisionAssistants,
  runToolLoop,
} from "@tropicalhub/kit-ai";
import { runAbuseSuite } from "@tropicalhub/kit-ai/testing";
import { createMemoryAccounts, createMemoryAuthStore } from "@tropicalhub/kit-auth";
import { createMcpTestClient } from "@tropicalhub/kit-mcp/testing";
import { runChannelAuthorizationMatrix } from "@tropicalhub/kit-realtime/testing";
import { createFakeHubspot } from "@tropicalhub/kit-hubspot";
import { createFakeMailProvider } from "@tropicalhub/kit-mail";
import { createFakeClock, createMemoryQueue, enqueue } from "@tropicalhub/kit-queue";
import { runTool } from "@tropicalhub/kit-tools";
import {
  buildWorker,
  chargeCard,
  createHubspotReceiptProvider,
  createReceiptMailer,
} from "./receipt-mail.ts";
import { channels, ORDER_TOKEN } from "./order-channel.ts";
import { syncContact } from "./crm-sync.ts";
import { registry, startMcp } from "./mcp-server.ts";
import { createNoteEngine, sent } from "./approval-flow.ts";
import { createCodeMailer, createShopAuth } from "./login.ts";
import { createShopAccess, listOrders } from "./shop-access.ts";
import { createNoteFiles, noteFilePolicy } from "./note-files.ts";
import {
  commentForm,
  createNoteRequest,
  createNotesApp,
  noteForm,
  openBrowser,
} from "./note-drafts.ts";
import { draftKeyOf } from "@tropicalhub/kit-drafts";
import { auditScreen, serveAudit } from "./screen-audit.ts";
import type { AuditBatch } from "@tropicalhub/kit-audit";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createUploadClient } from "@tropicalhub/kit-upload/client";
import { createTestTransport } from "@tropicalhub/kit-upload/testing";
import { checkStock, myOrders } from "./stock-tool.ts";
import { stockHelper } from "./stock-assistant.ts";
import { improveNotes } from "./eval-loop.ts";
import { createInbox } from "./slack-inbox.ts";
import { createTestWorld } from "@tropicalhub/kit-slack/testing";

// The conformance suites run on the examples: the same few lines a project writes to prove its own declarations.
runAbuseSuite({
  assistant: stockHelper,
  normalText: "Is the hammer in stock?",
  replyWith: (text) => ({ reply: text }),
  context: { principal: null },
});
runChannelAuthorizationMatrix(channels, [
  { kind: "order", existingKey: ORDER_TOKEN, missingKey: "tok_zzzzzzzzzzzzzzzzzzzz" },
]);

describe("an assistant answering through its tool", () => {
  test("asks the tool, reads the result as data and replies", async () => {
    const provider = createFakeProvider();
    const ledger = createMemoryLedger();
    await provisionAssistants(ledger, [stockHelper]);
    provider.script(askForTools({ name: "check_stock", input: { sku: "hammer" } }), {
      reply: "Yes, the hammer is in stock.",
    });
    const result = await answer(
      stockHelper,
      { provider, ledger },
      { reference: "demo:1", question: "Is the hammer in stock?", context: { principal: null } },
    );
    expect(result).toMatchObject({
      ok: true,
      value: { reply: "Yes, the hammer is in stock." },
      toolRuns: [{ name: "check_stock", outcome: "ok", output: { name: "Hammer", inStock: true } }],
    });
  });
});

describe("the same tool over MCP", () => {
  const mcp = startMcp();
  afterAll(() => mcp.stop());
  const client = createMcpTestClient(fetch, { url: mcp.url });

  test("lists and calls the very tool the assistant uses", async () => {
    const tools = (await client.call("tools/list")).body.result.tools;
    expect(tools.map((tool: { name: string }) => tool.name)).toEqual(["check_stock"]);
    expect((await client.tool("check_stock", { sku: "saw" })).structuredContent).toEqual({
      name: "Hand saw",
      inStock: false,
    });
  });

  // Parity: a tool is refused identically on both doors, because both go through runTool.
  test("a bad call is refused the same way through the loop and through MCP", async () => {
    const direct = await runTool(checkStock, { sku: 5 }, { principal: null });
    expect(direct).toEqual({ ok: false, reason: "bad_input" });
    const provider = createFakeProvider();
    provider.script(askForTools({ name: "check_stock", input: { sku: 5 } }), { reply: "ok" });
    const loop = await runToolLoop({
      provider,
      request: {
        model: "fake/x",
        system: "s",
        messages: [{ role: "user", content: "q" }],
        schemaName: "r",
        schema: { type: "object" },
        maxOutputTokens: 10,
        temperature: 0,
      },
      tools: [checkStock],
      toolContext: { principal: null },
      maxSteps: 2,
      budgetMicros: 1_000_000,
    });
    expect(loop.toolRuns[0]?.outcome).toBe(direct.ok ? "ok" : direct.reason);
    const viaMcp = await client.tool("check_stock", { sku: 5 });
    expect(viaMcp.isError).toBe(true);
    expect(viaMcp.content[0].text).toStartWith(direct.ok ? "" : direct.reason);
  });

  test("an authenticated tool is hidden and refused for anonymous callers on both doors, and served to a signed-in one", async () => {
    expect(await runTool(myOrders, {}, { principal: null })).toEqual({
      ok: false,
      reason: "forbidden",
    });
    expect(
      (await client.call("tools/call", { name: "my_orders", arguments: {} })).body.error.code,
    ).toBe(-32602);
    const signedIn = createMcpTestClient(fetch, { url: mcp.url, token: "user-token" });
    expect((await signedIn.tool("my_orders", {})).structuredContent).toEqual({ count: 3 });
    expect(registry.names()).toEqual(["check_stock", "my_orders"]);
  });
});

describe("jobs and mail declared once", () => {
  test("a receipt mail and a charge job run on their own queues, and the token is wiped after the send", async () => {
    const queue = createMemoryQueue({ clock: createFakeClock() });
    const provider = createFakeMailProvider();
    const mailer = createReceiptMailer(provider);
    const worker = buildWorker(queue, mailer);
    const link = "https://shop.example.com/receipt?token=SECRET";
    const mail = await mailer.enqueue(queue.store, {
      template: "receipt",
      to: "buyer@example.com",
      props: { orderNumber: "A-1", link },
    });
    const charge = await enqueue(queue.store, chargeCard, { orderNumber: "A-1" });
    expect(await worker.processAvailable()).toBe(2);
    expect(provider.sent[0]?.subject).toBe("Receipt for order A-1");
    expect(provider.sent[0]?.text).toContain(link);
    expect((await queue.store.inspect(mail.id))?.payload).toEqual({});
    expect((await queue.store.inspect(charge.id))?.status).toBe("succeeded");
    await worker.stop();
  });

  test("the same mailer sends through HubSpot transactional mail by changing only the provider", async () => {
    const queue = createMemoryQueue({ clock: createFakeClock() });
    const bodies: Record<string, any>[] = [];
    const hubspotFetch = (async (_url: unknown, init?: RequestInit) => {
      bodies.push(JSON.parse(String(init?.body)));
      return Response.json({ statusId: "st_1", status: "PENDING" });
    }) as unknown as typeof fetch;
    const mailer = createReceiptMailer(createHubspotReceiptProvider("pat-test", hubspotFetch));
    const worker = buildWorker(queue, mailer);
    await mailer.enqueue(queue.store, {
      template: "receipt",
      to: "buyer@example.com",
      props: { orderNumber: "A-1", link: "https://shop.example.com/receipt?token=SECRET" },
    });
    await worker.processAvailable();
    expect(bodies[0]).toMatchObject({
      emailId: 4126643121,
      message: { to: "buyer@example.com" },
      customProperties: { orderNumber: "A-1" },
    });
    await worker.stop();
  });
});

describe("files of a note", () => {
  test("only who edits the note sends and opens them, and only what they really are", async () => {
    const notes = createNoteFiles({ canEdit: (personId) => personId === "ann" });
    const clientOf = (person: string) =>
      createUploadClient({
        policies: [noteFilePolicy],
        storage: null,
        headers: () => ({ "x-person": person }),
        transport: createTestTransport(notes.http.fetch),
      });
    const send = (person: string, content: string) => {
      const client = clientOf(person);
      const file = new File([content], "plan.pdf", { type: "application/pdf" });
      const [id = ""] = client.add({ kind: "note.file", file, input: { noteId: "7" } });
      return client.finished<{ id: string }>(id);
    };
    const { id } = await send("ann", "%PDF-1.7 plan");
    await expect(send("bob", "%PDF-1.7 plan")).rejects.toThrow("not_found");
    await expect(send("ann", "<script>")).rejects.toThrow("type_not_allowed");
    const open = (person: string) =>
      notes.download(new Request("http://localhost/f", { headers: { "x-person": person } }), id);
    expect(await (await open("ann")).text()).toBe("%PDF-1.7 plan");
    expect((await open("bob")).status).toBe(404);
  });
});

describe("an approval workflow", () => {
  test("the note is drafted, held at the gate, and sent only after the approval", async () => {
    const provider = createFakeProvider({ respond: () => ({ text: "A short note." }) });
    const engine = createNoteEngine(provider);
    const waiting = await engine.start({ runId: "note-1", input: { topic: "launch" } });
    expect(waiting).toMatchObject({ status: "waiting_gate", currentStage: "review" });
    expect(sent).toEqual([]);
    await expect(engine.executeAction("note-1", "send")).rejects.toMatchObject({
      code: "approval_required",
    });
    const done = await engine.decide("note-1", "review", {
      decision: "approve",
      decidedBy: "editor",
    });
    expect(done.status).toBe("done");
    expect(sent).toEqual(["A short note."]);
  });
});

describe("sign-in wired to the queue and the mailer", () => {
  test("the code travels as a job, is mailed, is wiped from the queue and signs the person in", async () => {
    const queue = createMemoryQueue({ clock: createFakeClock() });
    const provider = createFakeMailProvider();
    const mailer = createCodeMailer(provider);
    const worker = buildWorker(queue, mailer);
    const directory = createMemoryAccounts();
    const email = "buyer@example.com";
    directory.add(email);
    const auth = createShopAuth({
      secret: "Qm7rT2wXc9LpZ4vN8bKd3HfJ6sYg1AeU",
      store: createMemoryAuthStore(),
      accounts: directory.accounts,
      passwords: directory.passwords,
      mailer,
      queue: queue.store,
    });
    const { browserToken } = await auth.requestCode({
      email,
      ip: "198.51.100.1",
      browserToken: null,
    });
    await auth.settled();
    await worker.processAvailable();
    const code = /\b\d{8}\b/.exec(provider.sent[0]?.text ?? "")?.[0] ?? "";
    const issued = await auth.verifyCode({ email, code, browserToken, ip: "198.51.100.1" });
    expect((await auth.authenticate(issued.token))?.account.email).toBe(email);
    await worker.stop();
  });
});

describe("a contact kept in the CRM", () => {
  test("is created once, and an answer lost on the way does not duplicate it", async () => {
    const hubspot = createFakeHubspot({ env: {}, now: () => Date.parse("2026-10-01T00:00:00Z") });
    const profile = { key: "a-42", firstName: "Ada" };
    hubspot.failNext({ network: true, applied: true });
    expect(await syncContact(hubspot, profile)).toBe("retry");
    expect(await syncContact(hubspot, profile)).toBe("updated");
    expect((await hubspot.search("contacts")).total).toBe(1);
  });
});

describe("eval loop", () => {
  test("the hillclimb finds the change that lifts the held-out score and proposes it, without applying it", async () => {
    const result = await improveNotes("acme", ["a", "b", "c", "d", "e", "f"]);
    expect(result.baseline.heldOut.score).toBe(0);
    expect(result.proposal).toMatchObject({
      surface: "instruction",
      before: "Write a short note.",
      after: "Write a short note and cite the source.",
    });
    expect(result.proposal?.scores.after.heldOut.score).toBe(1);
  });
});

test("a list shows only the stores of the person, and the margin only where they may see it", async () => {
  const access = createShopAccess(createMemoryAccessStore());
  const system = { by: SYSTEM } as const;
  const create = (id: string, permissions: ("orders.read" | "margins.read")[]) =>
    access.createRole({ id, name: id, permissions }, system);
  await create("seller", ["orders.read"]);
  await create("manager", ["orders.read", "margins.read"]);
  const give = (roleId: string, id: string) =>
    access.assign({ subjectId: "sam", roleId, scope: { kind: "store", id } }, system);
  await give("seller", "north");
  await give("manager", "south");
  const order = (id: string, storeId: string) => ({ id, storeId, totalCents: 10, marginCents: 3 });
  const orders = [order("1", "north"), order("2", "south"), order("3", "west")];
  expect(await listOrders(access, "sam", orders)).toEqual([
    { id: "1", storeId: "north", totalCents: 10 },
    { id: "2", storeId: "south", totalCents: 10, marginCents: 3 },
  ]);
});

describe("a Slack inbox", () => {
  test("keeps a message once, visible only to the connections that may see it", async () => {
    const inbox = createInbox();
    const world = await createTestWorld({ listen: { onMessage: inbox.onMessage } });
    const hears = { kinds: ["private_channel"] } as const;
    const alice = await world.connect({ appId: "A1", userId: "UALICE", ownerId: "alice", hears });
    const bob = await world.connect({ appId: "A1", userId: "UBOB", ownerId: "bob", hears });
    world.fake.say({ channel: "GPRIV1", user: "UCAROL", text: "for alice only" });
    await world.settle();
    expect(inbox.forConnection(alice.id)).toEqual(["for alice only"]);
    expect(inbox.forConnection(bob.id)).toEqual([]);
    await world.stop();
  });
});

test("what a screen records ends up as lines of the file, without the calls of the audit itself", async () => {
  const folder = mkdtempSync(join(tmpdir(), "kit-screen-audit-"));
  const path = join(folder, "audit.ndjson");
  const server = serveAudit(path);
  const url = new URL("/audit", server.url).href;
  const audit = auditScreen(url, "42");
  try {
    audit.record("click", "Save order");
    await audit.recorder.flush();
    audit.record("info", "order saved");
    await audit.recorder.flush();
  } finally {
    audit.stop();
    await server.stop(true);
  }
  const lines = (await Bun.file(path).text()).trim().split("\n");
  rmSync(folder, { recursive: true });
  const batches = lines.map((line) => JSON.parse(line) as AuditBatch);
  expect(batches[0]).toMatchObject({ source: "browser", userId: "42" });
  const texts = batches.flatMap((batch) => batch.events.map((event) => event.text));
  expect(texts).toContain("Save order");
  expect(texts).toContain("order saved");
  expect(texts.some((text) => text.includes("/audit"))).toBe(false);
});

describe("drafts of a note", () => {
  test("what is typed follows the person to another browser and not to anybody else, and the pin is never kept", async () => {
    const app = createNotesApp();
    const [laptop, phone, other] = [
      openBrowser(app, "ana"),
      openBrowser(app, "ana"),
      openBrowser(app, "bia"),
    ];
    const form = noteForm();
    const key = draftKeyOf(form);
    laptop.runtime.store.keep(key, { title: "Plan", body: "first lines" }, null);
    await laptop.runtime.store.push();
    await phone.runtime.store.pull();
    await other.runtime.store.pull();
    expect(phone.runtime.store.read(key)?.values).toEqual({ title: "Plan", body: "first lines" });
    expect(other.runtime.store.read(key)).toBeNull();
    // The second form has its own keys, one for each note it comments on.
    expect(draftKeyOf(commentForm({ subjectId: "note-1", part: "answer" }))).toBe(
      "comment:note-1:answer",
    );
  });

  test("a note sent without connection waits, goes once when it is back, even when the answer is lost, and the draft goes with it", async () => {
    const app = createNotesApp();
    const { runtime, network } = openBrowser(app, "ana");
    const key = draftKeyOf(noteForm());
    const id = crypto.randomUUID();
    runtime.store.keep(key, { title: "Plan", body: "text" }, null);
    network.isOnline = false;
    await runtime.queue({
      draftKey: key,
      label: "Note Plan",
      requests: [createNoteRequest({ id, title: "Plan", body: "text" })],
      keepsDraft: false,
    });
    await runtime.outbox.flush();
    expect(app.notes.size).toBe(0);
    // The server takes it and the answer is lost: the next try is the same send.
    network.isOnline = true;
    network.loseAnswers = true;
    await runtime.outbox.flush();
    network.loseAnswers = false;
    await runtime.outbox.flush();
    expect([...app.notes.keys()]).toEqual([id]);
    expect(runtime.outbox.entries()).toEqual([]);
    expect(runtime.store.read(key)).toBeNull();
  });
});
