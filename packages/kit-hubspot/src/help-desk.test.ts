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

test("a listing that would never end says so, apart from any other unavailability", async () => {
  const repeating = answering(() => ({ results: [{ id: "1" }], paging: { next: { after: "a" } } }));
  const failure = await failureOf(Array.fromAsync(repeating.conversations.threads.listAll()));
  expect([failure.kind, failure.isEndlessListing]).toEqual(["unavailable", true]);

  const { fake, threadId } = setup({ shouldRetryReads: false });
  fake.failNext({ network: true });
  const other = await failureOf(fake.conversations.threads.get(threadId));
  expect([other.kind, other.isEndlessListing]).toEqual(["unavailable", false]);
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

/**
 * A client whose signed URL is `signedUrl` and whose downloads are answered by `hosts`: a string is a redirect to it. As the
 * platform's `fetch`, redirects are followed unless the client says otherwise.
 */
function downloading(signedUrl: string, hosts: Record<string, string>) {
  const asked: { url: string; hasToken: boolean }[] = [];
  const platform = async (url: string, init: RequestInit): Promise<Response> => {
    if (url.includes("/signed-url")) return Response.json({ url: signedUrl });
    asked.push({ url, hasToken: new Headers(init.headers).has("authorization") });
    const next = hosts[url];
    if (next === undefined) return new Response("content");
    if (init.redirect !== "manual") return platform(next, init);
    return new Response(null, { status: 302, headers: { location: next } });
  };
  return { asked, hubspot: createHubspot({ token: "t", now: () => NOW, fetch: platform }) };
}

const FILE_URL = "https://123.cdnp1.hubspotusercontent-na1.net/signed";

describe("downloading", () => {
  test.each([
    "http://127.0.0.1:9/private",
    "http://123.cdnp1.hubspotusercontent-na1.net/plain",
    "https://169.254.169.254/latest",
    "https://files.example.com/elsewhere",
    "https://hubspotusercontent-na1.net.example.com/lookalike",
    "blob:https://api.hubapi.com/inside",
  ])("a redirect to %s is not followed", async (destination) => {
    const { asked, hubspot } = downloading(FILE_URL, { [FILE_URL]: destination });
    const failure = await failureOf(hubspot.files.download("1"));
    expect(failure.kind).toBe("unsupported");
    expect(asked.map((request) => request.url)).toEqual([FILE_URL]);
    const shown = `${Bun.inspect(failure)} ${JSON.stringify(failure)}`;
    expect([shown.includes(destination), shown.includes("cdnp1")]).toEqual([false, false]);
  });

  test("a signed URL outside HubSpot is not asked for", async () => {
    const { asked, hubspot } = downloading("http://localhost:9/private", {});
    expect((await failureOf(hubspot.files.download("1"))).kind).toBe("unsupported");
    expect(asked).toEqual([]);
  });

  test("redirects between HubSpot's hosts are followed, without the token", async () => {
    const other = "https://f.hubspotusercontent-na10.net/file";
    const { asked, hubspot } = downloading(FILE_URL, { [FILE_URL]: other });
    const file = await hubspot.files.download("1");
    expect(new TextDecoder().decode(file.content)).toBe("content");
    expect(asked).toEqual([
      { url: FILE_URL, hasToken: false },
      { url: other, hasToken: false },
    ]);
  });

  test("a chain of redirects is cut", async () => {
    const { asked, hubspot } = downloading(FILE_URL, { [FILE_URL]: FILE_URL });
    const failure = await failureOf(hubspot.files.download("1"));
    expect([failure.kind, asked.length]).toEqual(["unavailable", 4]);
  });
});

/** A client with a short limit per call, downloading a content that takes `delayMs` and stops when the call is aborted. */
function downloadingSlowly(delayMs: number) {
  return createHubspot({
    token: "t",
    now: () => NOW,
    timeoutMs: 20,
    fetch: async (url, init) => {
      if (url.includes("/signed-url")) return Response.json({ url: FILE_URL });
      return new Response(
        new ReadableStream({
          start(controller) {
            const timer = setTimeout(() => {
              controller.enqueue(new TextEncoder().encode("content"));
              controller.close();
            }, delayMs);
            init.signal?.addEventListener("abort", () => {
              clearTimeout(timer);
              controller.error(init.signal?.reason);
            });
          },
        }),
      );
    },
  });
}

describe("the time a download may take", () => {
  test("is not the short limit of an API call", async () => {
    const file = await downloadingSlowly(80).files.download("1");
    expect(new TextDecoder().decode(file.content)).toBe("content");
  });

  test("is the one asked for, and ends the download when it passes", async () => {
    const failure = await failureOf(
      downloadingSlowly(5_000).files.download("1", { timeoutMs: 30 }),
    );
    expect(failure.kind).toBe("unavailable");
  });
});

describe("the limits of a download", () => {
  test.each([
    ["maxBytes", Number.NaN],
    ["maxBytes", Number.POSITIVE_INFINITY],
    ["maxBytes", 0],
    ["maxBytes", -1],
    ["timeoutMs", Number.NaN],
    ["timeoutMs", Number.POSITIVE_INFINITY],
    ["timeoutMs", 0],
    ["timeoutMs", -1],
    ["timeoutMs", 2 ** 31],
    ["timeoutMs", 1e20],
  ])("%s of %s is refused before the URL is asked for", async (name, value) => {
    let calls = 0;
    const hubspot = createHubspot({
      token: "t",
      now: () => NOW,
      fetch: async () => {
        calls += 1;
        return Response.json({ url: FILE_URL });
      },
    });
    const failure = await failureOf(hubspot.files.download("1", { [name]: value }));
    expect([failure.kind, failure.retryable, calls]).toEqual(["validation", false, 0]);
  });

  test("a fraction of a millisecond is rounded up, as timers take whole numbers", async () => {
    const real = AbortSignal.timeout;
    const given: number[] = [];
    AbortSignal.timeout = (ms) => {
      given.push(ms);
      return real.call(AbortSignal, ms);
    };
    try {
      await downloadingSlowly(0).files.download("1", { timeoutMs: 500.5 });
    } finally {
      AbortSignal.timeout = real;
    }
    expect(given).toContain(501);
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
