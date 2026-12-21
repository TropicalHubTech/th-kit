// An unstable network: every read survives a short failure, inside its deadline, and an error says what got in the way without
// ever saying where.
import { afterAll, describe, expect, test } from "bun:test";
import type { Caller } from "./caller.ts";
import { SlackError } from "./errors.ts";
import { downloadFile, uploadFile } from "./files.ts";
import type { SlackFileRef } from "./messages.ts";
import { createTestWorld, type FakeSlack } from "./testing.ts";
import { createTransport, type TransportOptions } from "./transport.ts";

const file: SlackFileRef = {
  id: "F1",
  name: "doc.txt",
  mimeType: "text/plain",
  size: null,
  isExternal: false,
  isUnavailable: false,
  urlPrivate: "https://files.slack.com/files-pri/T1-F1/doc.txt",
  urlPrivateDownload: null,
  permalink: null,
};

const ok = () => new Response("hello", { headers: { "content-type": "text/plain" } });

/** A network error shaped as Bun's (`code`, and the address in `path`). */
const broken = (code: string) =>
  Object.assign(new TypeError("failed https://files.slack.com/x?t=xoxp-secret"), {
    code,
    path: "https://files.slack.com/x?t=xoxp-secret",
  });

/** A caller whose fetch plays `steps` (the last one repeats), over a clock only the sleeps and `tick` move. */
function scripted(steps: ((tick: (ms: number) => void) => Response)[], more?: TransportOptions) {
  let at = 0;
  const waits: number[] = [];
  const seen: string[] = [];
  const transport = createTransport({
    now: () => at,
    sleep: async (ms) => {
      waits.push(ms);
      at += ms;
    },
    fetch: async (url) => {
      seen.push(url);
      const step = steps[Math.min(seen.length, steps.length) - 1]!;
      return step((ms) => (at += ms));
    },
    ...more,
  });
  const caller = { userToken: async () => "xoxp-secret", transport } as unknown as Caller;
  return { caller, transport, waits, seen };
}

const throws =
  (error: unknown): (() => Response) =>
  () => {
    throw error;
  };
const answers =
  (status: number, headers: Record<string, string> = {}, body = ""): (() => Response) =>
  () =>
    new Response(status === 200 || body ? body : null, { status, headers });
const cutBody = () =>
  new Response(
    new ReadableStream({
      start(controller) {
        controller.enqueue(new TextEncoder().encode("hel"));
      },
      pull(controller) {
        controller.error(broken("ECONNRESET"));
      },
    }),
    { headers: { "content-type": "text/plain" } },
  );

const failureOfDownload = (caller: Caller) =>
  downloadFile(caller, file).then(
    () => {
      throw new Error("the download should have failed");
    },
    (error: unknown) => error as SlackError,
  );

describe("a failed download says what got in the way, and never where", () => {
  const cases = [
    ["a name that did not resolve", broken("ENOTFOUND"), "dns"],
    ["a temporary resolver failure", new TypeError("x", { cause: broken("EAI_AGAIN") }), "dns"],
    ["a refused connection", broken("ECONNREFUSED"), "refused"],
    ["a connection that dropped", broken("ECONNRESET"), "disconnected"],
    [
      "a socket closed under Node",
      new TypeError("x", { cause: broken("UND_ERR_SOCKET") }),
      "disconnected",
    ],
    ["a timeout", new DOMException("x", "TimeoutError"), "timeout"],
    ["a broken handshake", broken("EPROTO"), "tls"],
    ["anything else", new TypeError("x https://files.slack.com/x?t=xoxp-secret"), "network"],
  ] as const;

  test.each(cases)("%s", async (_name, cause, failure) => {
    const { caller } = scripted([throws(cause)]);
    const error = await failureOfDownload(caller);
    expect(error).toMatchObject({ name: "SlackError", kind: "unavailable", failure });
    expect(error.message).toContain(`(${failure})`);
    expect(Bun.inspect(error)).not.toContain("xoxp-secret");
    expect(Bun.inspect(error)).not.toContain("files.slack.com");
  });

  test("an answer that is not the file is told apart from a network that failed", async () => {
    for (const [step, kind, status] of [
      [answers(200, { "content-type": "text/html" }, "<html>"), "forbidden", null],
      [answers(302), "unavailable", 302],
      [answers(302, { location: "https://wifi.example/login" }), "unsupported", null],
      [answers(503), "unavailable", 503],
    ] as const) {
      const { caller } = scripted([step]);
      expect(await failureOfDownload(caller)).toMatchObject({
        kind,
        status,
        failure: "bad_answer",
      });
    }
  });
});

describe("a download survives a short failure, and only a short one", () => {
  test("it starts again from the first address after a growing wait, and the bytes are not doubled", async () => {
    const { caller, waits, seen } = scripted([throws(broken("ENOTFOUND")), cutBody, ok]);
    expect(new TextDecoder().decode((await downloadFile(caller, file)).bytes)).toBe("hello");
    expect(seen).toEqual([file.urlPrivate!, file.urlPrivate!, file.urlPrivate!]);
    expect(waits).toEqual([200, 400]);
  });

  test("a file host that failed (5xx, 408) is asked again", async () => {
    for (const status of [500, 503, 408]) {
      const { caller } = scripted([answers(status), ok]);
      expect((await downloadFile(caller, file)).bytes).toHaveLength(5);
    }
  });

  test("it gives up after the attempts of a read", async () => {
    const { caller, seen } = scripted([throws(broken("ENOTFOUND"))]);
    expect(await failureOfDownload(caller)).toMatchObject({ failure: "dns" });
    expect(seen).toHaveLength(3);
  });

  test("no attempt starts once the download's deadline would pass", async () => {
    const { caller, seen } = scripted([
      (tick) => {
        tick(40_000);
        throw broken("ECONNRESET");
      },
    ]);
    await failureOfDownload(caller);
    expect(seen).toHaveLength(2);
  });

  test("an answer that would not change is not asked again", async () => {
    for (const step of [
      answers(401),
      answers(403),
      answers(404),
      answers(410),
      answers(429),
      answers(302),
      answers(200, { "content-type": "text/html" }, "<html>"),
      answers(200, { "content-length": "999999999" }, "x"),
    ]) {
      const { caller, seen } = scripted([step, ok]);
      await failureOfDownload(caller);
      expect(seen).toHaveLength(1);
    }
  });

  test("a token that could not be had is not the file host failing: it is not asked for again", async () => {
    let asked = 0;
    const caller = {
      transport: scripted([ok]).transport,
      userToken: async () => {
        asked++;
        throw new SlackError({ kind: "unavailable", operation: "store", hint: "late" });
      },
    } as unknown as Caller;
    await failureOfDownload(caller);
    expect(asked).toBe(1);
  });

  test("a 429 says how long to wait", async () => {
    const { caller } = scripted([answers(429, { "retry-after": "7" })]);
    expect(await failureOfDownload(caller)).toMatchObject({
      kind: "rate_limited",
      retryAfterMs: 7_000,
    });
  });

  test("an answer that never begins is cut, aborted and asked again before the whole deadline", async () => {
    let calls = 0;
    let first: AbortSignal | undefined;
    const transport = createTransport({
      timeoutMs: 30,
      sleep: async () => {},
      fetch: (_url, init) => {
        if (++calls > 1) return Promise.resolve(ok());
        first = init.signal!;
        return new Promise<Response>(() => {});
      },
    });
    const caller = { userToken: async () => "xoxp-secret", transport } as unknown as Caller;
    expect((await downloadFile(caller, file)).bytes).toHaveLength(5);
    expect(first?.aborted).toBe(true);
  });
});

// Real sockets: what the runtime's own fetch throws is what has to be recognised.
describe("the runtime's own network errors", () => {
  const listen = (answer: string) =>
    Bun.listen({
      hostname: "127.0.0.1",
      port: 0,
      socket: {
        data(socket) {
          socket.write(answer);
          socket.flush();
          socket.end();
        },
      },
    });
  const servers = {
    "before any answer": listen(""),
    "in the middle of the body": listen(
      "HTTP/1.1 200 OK\r\nContent-Type: text/plain\r\nContent-Length: 100\r\n\r\nabc",
    ),
  };
  afterAll(() => Object.values(servers).forEach((server) => server.stop(true)));

  const through = (address: string) => {
    const transport = createTransport({
      maxAttempts: 1,
      fetch: (_url, init) => fetch(address, init),
    });
    return { userToken: async () => "xoxp-secret", transport } as unknown as Caller;
  };

  test("a name that does not exist", async () => {
    const error = await failureOfDownload(through("http://nowhere.invalid/secret-path"));
    expect(error.failure).toBe("dns");
  });

  test.each(Object.entries(servers))("a connection dropped %s", async (_name, server) => {
    const error = await failureOfDownload(through(`http://127.0.0.1:${server.port}/secret-path`));
    expect(error).toMatchObject({ kind: "unavailable", failure: "disconnected" });
    expect(Bun.inspect(error)).not.toContain("secret-path");
  });
});

describe("the other reads", () => {
  const info = {
    method: "conversations.info",
    token: "t",
    access: "read",
    limiterKey: "k",
    params: {},
  } as const;

  test("a read says what got in the way after its attempts", async () => {
    const { transport, seen } = scripted([throws(broken("ENOTFOUND"))]);
    await expect(transport.call(info)).rejects.toMatchObject({
      kind: "unavailable",
      failure: "dns",
    });
    expect(seen).toHaveLength(3);
  });

  test("a read whose answer was cut, or was never Slack's, says which", async () => {
    for (const [step, failure] of [
      [cutBody, "disconnected"],
      [answers(200, {}, "<html>portal</html>"), "bad_answer"],
    ] as const) {
      const { transport } = scripted([step]);
      await expect(transport.call(info)).rejects.toMatchObject({ kind: "unavailable", failure });
    }
  });

  test("a send that may have arrived is not repeated, and says what happened to its answer", async () => {
    const { transport, seen } = scripted([throws(broken("ECONNRESET"))]);
    await expect(
      transport.call({ ...info, method: "chat.postMessage", access: "write" }),
    ).rejects.toMatchObject({ kind: "unknown_outcome", failure: "disconnected" });
    expect(seen).toHaveLength(1);
  });

  test("bytes that did not reach the upload address are not sent again, and the error says why", async () => {
    const { transport, seen } = scripted([throws(broken("ECONNREFUSED"))]);
    const caller = {
      transport,
      call: async () => ({ file_id: "F1", upload_url: "https://files.slack.com/upload/v1/x" }),
    } as unknown as Caller;
    await expect(
      uploadFile(caller, { filename: "a", bytes: new Uint8Array([1]) }),
    ).rejects.toMatchObject({ kind: "unavailable", failure: "refused" });
    expect(seen).toHaveLength(1);
  });
});

describe("through the client", () => {
  /** A world where `before` sees every request first and may throw. */
  async function world(before: (url: string) => void | Promise<void>) {
    let fake: FakeSlack | undefined;
    const built = await createTestWorld({
      onFake: (made) => void (fake = made),
      slackOptions: {
        fetch: async (url, init) => {
          await before(url);
          return fake!.fetch(url, init);
        },
      },
    });
    return built;
  }

  async function sharedFile(before: (url: string) => void | Promise<void>) {
    const built = await world(before);
    const carol = await built.connect({ appId: "A1", userId: "UCAROL", ownerId: "owner-carol" });
    const session = await built.slack.session(carol.id, "owner-carol");
    const { fileId } = await session.upload({
      filename: "a.txt",
      bytes: new TextEncoder().encode("hello"),
      channel: "GPRIV1",
    });
    return { built, carol, session, fileId };
  }

  const isDownload = (url: string) => url.includes("/files-pri/");

  test("a download whose first request met a DNS failure still arrives", async () => {
    let drop = 1;
    const { built, session, fileId } = await sharedFile((url) => {
      if (isDownload(url) && drop-- > 0) throw broken("ENOTFOUND");
    });
    expect((await session.download(fileId)).bytes).toHaveLength(5);
    await built.stop();
  });

  test("a pause between two attempts ends the download with no further request", async () => {
    let requests = 0;
    let pause: (() => Promise<unknown>) | undefined;
    const { built, carol, session, fileId } = await sharedFile(async (url) => {
      if (!isDownload(url)) return;
      requests++;
      await pause?.();
      throw broken("ECONNRESET");
    });
    pause = () => built.slack.connections.pause(carol.id, "owner-carol");
    await expect(session.download(fileId)).rejects.toMatchObject({ kind: "forbidden" });
    expect(requests).toBe(1);
    await built.stop();
  });

  test("a socket that cannot be opened says why in the log", async () => {
    // Every attempt of the first opening of both apps.
    let failures = 6;
    const built = await world((url) => {
      if (url.endsWith("apps.connections.open") && failures-- > 0) throw broken("ENOTFOUND");
    });
    expect(built.logs).toContainEqual({ event: "socket_problem", appId: "A1", reason: "dns" });
    await built.stop();
  });

  test.each([
    ["error", "network"],
    ["close", "disconnected"],
    [null, "timeout"],
  ] as const)("a socket that ends in %s before hello is logged as %s", async (event, reason) => {
    const built = await createTestWorld({
      listen: {
        helloTimeoutMs: 20,
        baseBackoffMs: 1,
        createSocket: () => ({
          send() {},
          close() {},
          addEventListener(type: string, listener: (value: unknown) => void) {
            if (type === event) setTimeout(() => listener({}), 0);
          },
        }),
      },
    });
    expect(built.logs).toContainEqual({ event: "socket_problem", appId: "A1", reason });
    await built.stop();
  });

  test("a callback that did not take its news is logged by name, with whether it threw or was late", async () => {
    for (const [onGap, reason] of [
      [() => Promise.reject(new Error("no")), "threw"],
      [() => new Promise<void>(() => {}), "late"],
    ] as const) {
      const built = await createTestWorld({
        listen: { onGap, callbackTimeoutMs: 20, baseBackoffMs: 60_000 },
      });
      built.fake.dropConnections("A1");
      const failed = () => built.logs.find((entry) => entry.event === "callback_failed");
      while (!failed()) await Bun.sleep(5);
      expect(failed()).toMatchObject({ name: "onGap", reason });
      await built.stop();
    }
  });
});

describe("a token that needs a refresh while the network drops", () => {
  const HOURS_13 = 13 * 3600 * 1000;

  /**
   * A rotating world with a file Carol can read. The next `drop` refreshes never leave; with `endsBeforeBytes` the token reaches
   * its end after the last check of who may read the file and before its bytes are asked for.
   */
  async function expired() {
    let fake: FakeSlack | undefined;
    const network = { drop: 0, endsBeforeBytes: false };
    let described = false;
    const built = await createTestWorld({
      rotation: true,
      onFake: (made) => void (fake = made),
      slackOptions: {
        fetch: async (url, init) => {
          if (url.includes("oauth.v2.access") && String(init.body).includes("refresh_token"))
            if (network.drop-- > 0) throw broken("ENOTFOUND");
          const response = await fake!.fetch(url, init);
          // The last check before the bytes: who is in the conversation, asked after its description.
          described ||= url.includes("conversations.info");
          if (described && url.includes("conversations.members") && network.endsBeforeBytes) {
            network.endsBeforeBytes = false;
            fake!.advance(HOURS_13);
          }
          return response;
        },
      },
    });
    const carol = await built.connect({ appId: "A1", userId: "UCAROL", ownerId: "owner-carol" });
    const session = await built.slack.session(carol.id, "owner-carol");
    const { fileId } = await session.upload({
      filename: "a.txt",
      bytes: new TextEncoder().encode("hello"),
      channel: "GPRIV1",
    });
    described = false;
    const end = () => fake!.advance(HOURS_13);
    return { built, session, fileId, network, end };
  }

  test("a download and a read arrive after a short failure", async () => {
    const download = await expired();
    Object.assign(download.network, { drop: 1, endsBeforeBytes: true });
    expect((await download.session.download(download.fileId)).bytes).toHaveLength(5);
    const read = await expired();
    read.end();
    read.network.drop = 1;
    expect((await read.session.conversation("GPRIV1")).id).toBe("GPRIV1");
    await download.built.stop();
    await read.built.stop();
  });

  test("a failure that stays says the read did not happen, not that a write may have", async () => {
    const { built, session, fileId, network } = await expired();
    Object.assign(network, { drop: Number.POSITIVE_INFINITY, endsBeforeBytes: true });
    const said = { kind: "unavailable", failure: "dns" };
    await expect(session.download(fileId)).rejects.toMatchObject(said);
    await expect(session.conversation("GPRIV1")).rejects.toMatchObject(said);
    await built.stop();
  });

  test("a token that never comes does not hold the download past its deadline", async () => {
    const caller = {
      transport: scripted([ok]).transport,
      userToken: () => new Promise<string>(() => {}),
    } as unknown as Caller;
    await expect(downloadFile(caller, file, { timeoutMs: 20 })).rejects.toMatchObject({
      kind: "unavailable",
    });
  });
});
