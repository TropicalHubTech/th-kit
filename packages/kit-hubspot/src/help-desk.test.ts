import { describe, expect, test } from "bun:test";
import { createHubspot } from "./client.ts";
import { HubspotError } from "./errors.ts";
import { createFakeHubspot } from "./fake.ts";
import { HUBSPOT_OPERATIONS } from "./operations.ts";

const NOW = Date.parse("2026-10-01T00:00:00Z");

function setup(options: Parameters<typeof createFakeHubspot>[0] = {}) {
  const fake = createFakeHubspot({ env: {}, now: () => NOW, ...options });
  const threadId = fake.seedThread({ ticketId: "100" });
  fake.seedMessage(threadId, { text: "Broken." });
  return { fake, threadId };
}

const reply = {
  text: "Fixed.",
  senderActorId: "A-7",
  channelId: "1002",
  channelAccountId: "500",
  recipients: [
    { deliveryIdentifiers: [{ type: "HS_EMAIL_ADDRESS", value: "visitor@example.com" }] },
  ],
};

async function failureOf(promise: Promise<unknown>): Promise<HubspotError> {
  try {
    await promise;
  } catch (error) {
    if (error instanceof HubspotError) return error;
    throw error;
  }
  throw new Error("expected a HubspotError");
}

/** Every method of the client, by its dotted name. */
function methodsOf(value: object, prefix = ""): string[] {
  return Object.entries(value).flatMap(([name, member]) =>
    typeof member === "function" ? [`${prefix}${name}`] : methodsOf(member, `${prefix}${name}.`),
  );
}

describe("the operation catalog", () => {
  test("every method of the client is declared, and nothing else", () => {
    const methods = methodsOf(createHubspot({ token: "t" })).filter((name) => name !== "request");
    expect(methods.sort()).toEqual(Object.keys(HUBSPOT_OPERATIONS).sort());
  });

  test("only a GET, a search or a batch read is a read, and only a message reaches a customer", () => {
    for (const [name, spec] of Object.entries(HUBSPOT_OPERATIONS)) {
      const isReadShaped = spec.method === "GET" || /\/(search|batch\/read)$/.test(spec.path);
      expect([name, spec.access === "read"]).toEqual([name, isReadShaped]);
    }
    const facing = Object.entries(HUBSPOT_OPERATIONS)
      .filter(([, spec]) => spec.isCustomerFacing)
      .map(([name]) => name);
    expect(facing).toEqual(["conversations.messages.send"]);
  });
});

describe("sending", () => {
  test("a lost answer is unknown_outcome, is not sent again, and the thread shows what left", async () => {
    const { fake, threadId } = setup();
    fake.failNext({ network: true, applied: true });
    const failure = await failureOf(fake.conversations.messages.send(threadId, reply));
    expect(failure.kind).toBe("unknown_outcome");
    expect(fake.calls.filter((call) => call.method === "POST")).toHaveLength(1);
    const { results } = await fake.conversations.messages.list(threadId);
    expect(results.map((entry) => [entry.direction, entry.text])).toEqual([
      ["INCOMING", "Broken."],
      ["OUTGOING", "Fixed."],
    ]);
  });

  test("without a recipient or a user to sign it, nothing leaves", async () => {
    const { fake, threadId } = setup();
    for (const message of [
      { ...reply, recipients: [] },
      { ...reply, senderActorId: "V-7" },
    ])
      expect((await failureOf(fake.conversations.messages.send(threadId, message))).kind).toBe(
        "validation",
      );
    expect(fake.calls).toEqual([]);
  });
});

/** A client whose every call gets the same answer. */
const answering = (body: () => unknown) =>
  createHubspot({ token: "t", now: () => NOW, fetch: async () => Response.json(body()) });

describe("reading what HubSpot sends", () => {
  test("an entry of an unknown kind, or with nulls, is kept; only an id is required", async () => {
    const hubspot = answering(() => ({
      results: [{ id: "1", type: "SOMETHING_NEW", text: null, senders: null }, { id: 2 }],
    }));
    const { results } = await hubspot.conversations.messages.list("9");
    expect(results).toEqual([
      { id: "1", type: "SOMETHING_NEW", senders: [], recipients: [], attachments: [] },
      { id: "2", type: "UNKNOWN", senders: [], recipients: [], attachments: [] },
    ]);
    const broken = answering(() => ({ results: [{ status: "OPEN" }] }));
    expect((await failureOf(broken.conversations.threads.list())).kind).toBe("unavailable");
  });

  test("a record with more associations than one answer holds is followed by its cursor", async () => {
    const asked: unknown[] = [];
    const hubspot = createHubspot({
      token: "t",
      now: () => NOW,
      fetch: async (_url, init) => {
        const { inputs } = JSON.parse(String(init.body)) as { inputs: { after?: string }[] };
        asked.push(inputs);
        const isFirst = !inputs[0]?.after;
        return Response.json({
          results: [
            {
              from: { id: "1" },
              to: [{ toObjectId: isFirst ? 10 : 11, associationTypes: [] }],
              ...(isFirst ? { paging: { next: { after: "a" } } } : {}),
            },
          ],
          ...(isFirst
            ? { errors: [{ category: "OBJECT_NOT_FOUND", context: { ids: ["2"] } }] }
            : {}),
        });
      },
    });
    const found = await hubspot.associations.batchList("tickets", "companies", ["1", "2"]);
    expect([...found].map(([id, list]) => [id, list.map((entry) => entry.id)])).toEqual([
      ["1", ["10", "11"]],
    ]);
    expect(asked).toEqual([[{ id: "1" }, { id: "2" }], [{ id: "1", after: "a" }]]);
  });
});

describe("secrets", () => {
  test("a failed download never shows the signed URL", async () => {
    const { fake } = setup();
    const fileId = fake.seedFile({ name: "log.txt", content: "secret content" });
    const hubspot = createHubspot({
      token: "t",
      now: () => NOW,
      fetch: async (url, init) =>
        url.includes("fake-signature")
          ? new Response("denied", { status: 403 })
          : fake.fetch(url, init),
    });
    const failure = await failureOf(hubspot.files.download(fileId));
    expect([failure.kind, failure.status]).toEqual(["unavailable", 403]);
    expect(`${Bun.inspect(failure)} ${JSON.stringify(failure)}`).not.toContain("fake-signature");
  });

  test("what the token function threw comes back to the caller, and is never printed", async () => {
    const stored = new Error("vault has no entry for hs-key-123");
    const hubspot = createHubspot({
      token: () => {
        throw stored;
      },
      now: () => NOW,
    });
    const failure = await failureOf(hubspot.conversations.threads.get("1"));
    expect(failure.tokenFailure()).toBe(stored);
    expect(`${Bun.inspect(failure)} ${JSON.stringify(failure)}`).not.toContain("hs-key-123");
  });
});

describe("retry options", () => {
  test("shouldRetryReads false ends a failed read at once", async () => {
    const { fake, threadId } = setup({ shouldRetryReads: false });
    fake.failNext({ status: 500 });
    const failure = await failureOf(fake.conversations.threads.get(threadId));
    expect([failure.kind, failure.status, fake.calls.length]).toEqual(["unavailable", 500, 1]);
  });

  test("a retry-after of zero is not a wait of zero: the window of the limit is waited", async () => {
    const waits: number[] = [];
    const { fake, threadId } = setup({ sleep: async (ms) => void waits.push(ms) });
    fake.failNext({ status: 429, headers: { "retry-after": "0" } });
    await fake.conversations.threads.get(threadId);
    expect(waits).toEqual([10_000]);
  });

  test("shouldCapRetryWait waits the limit instead of giving up on a long 429", async () => {
    const waits: number[] = [];
    const { fake, threadId } = setup({
      shouldCapRetryWait: true,
      maxRetryWaitMs: 60_000,
      sleep: async (ms) => void waits.push(ms),
    });
    fake.failNext({ status: 429, headers: { "retry-after": "3600" } });
    await fake.conversations.threads.get(threadId);
    expect(waits).toEqual([60_000]);
  });
});

test("an upload takes exactly one destination folder", async () => {
  const { fake } = setup();
  const upload = { content: new Uint8Array([1]), fileName: "a.bin", access: "PRIVATE" } as const;
  for (const destination of [{}, { folderId: "1", folderPath: "/a" }])
    expect((await failureOf(fake.files.upload({ ...upload, ...destination }))).kind).toBe(
      "validation",
    );
  expect(fake.calls).toEqual([]);
});
