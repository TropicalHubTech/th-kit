import { afterEach, describe, expect, test } from "bun:test";
import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  createDevProvider,
  createFakeMailProvider,
  createResendProvider,
  MailDeliveryError,
  parseRetryAfter,
  parseSmtpTarget,
  type MailMessage,
} from "./index.ts";

const message: MailMessage = {
  from: "Shop <noreply@example.com>",
  to: ["buyer@example.com"],
  subject: "Order 1 — Shop",
  html: "<p>Ol\u00e1, a\u00e7\u00e3o</p>",
  text: "Ol\u00e1, a\u00e7\u00e3o",
  idempotencyKey: "job-42",
  tags: { template: "receipt" },
};

function fakeFetch(respond: (request: Request) => Response | Promise<Response>) {
  const calls: Request[] = [];
  const impl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const request = new Request(input, init);
    calls.push(request);
    return respond(request);
  }) as unknown as typeof fetch;
  return { impl, calls };
}

describe("resend-compatible provider", () => {
  test("posts the message with the key, the idempotency key and the tags, and returns the id", async () => {
    const { impl, calls } = fakeFetch(() => Response.json({ id: "re_123" }));
    const provider = createResendProvider({ apiKey: "re_secret", fetch: impl });
    const result = await provider.send({
      ...message,
      headers: { "List-Unsubscribe": "<https://x>" },
    });
    expect(result).toEqual({ id: "re_123", provider: "resend" });
    const request = calls[0] as Request;
    expect(request.url).toBe("https://api.resend.com/emails");
    expect(request.headers.get("authorization")).toBe("Bearer re_secret");
    expect(request.headers.get("idempotency-key")).toBe("job-42");
    expect(await request.json()).toMatchObject({
      to: ["buyer@example.com"],
      subject: "Order 1 — Shop",
      tags: [{ name: "template", value: "receipt" }],
      headers: { "List-Unsubscribe": "<https://x>" },
    });
  });

  test("a custom base URL is honoured (any Resend-compatible API)", async () => {
    const { impl, calls } = fakeFetch(() => Response.json({ id: "x" }));
    await createResendProvider({
      apiKey: "k",
      baseUrl: "https://mail.internal/api/",
      fetch: impl,
    }).send(message);
    expect(calls[0]?.url).toBe("https://mail.internal/api/emails");
  });

  test("errors are typed: rate limit and 5xx are retryable (with the provider's wait), 4xx and bad keys are permanent, and the body never leaks", async () => {
    const outcome = async (status: number, headers: Record<string, string> = {}) => {
      const { impl } = fakeFetch(
        () =>
          new Response(JSON.stringify({ message: "buyer@example.com is not allowed" }), {
            status,
            headers,
          }),
      );
      try {
        await createResendProvider({ apiKey: "k", fetch: impl }).send(message);
        return null;
      } catch (error) {
        return error as MailDeliveryError;
      }
    };
    const limited = await outcome(429, { "retry-after": "30" });
    expect(limited).toBeInstanceOf(MailDeliveryError);
    expect(limited).toMatchObject({
      kind: "retryable",
      retryable: true,
      status: 429,
      retryAfterMs: 30_000,
    });
    expect(await outcome(503)).toMatchObject({ kind: "retryable", retryAfterMs: null });
    expect(await outcome(409)).toMatchObject({ retryable: true });
    const rejected = await outcome(422);
    expect(rejected).toMatchObject({ kind: "permanent", retryable: false, status: 422 });
    expect(await outcome(401)).toMatchObject({ kind: "permanent" });
    expect(rejected?.message).toBe("mail_provider_http_422");
    expect(JSON.stringify(rejected)).not.toContain("buyer@example.com");
  });

  test("a network failure is retryable, and a hostile Retry-After is capped", async () => {
    const provider = createResendProvider({
      apiKey: "k",
      fetch: (async () => {
        throw new Error("ECONNRESET");
      }) as unknown as typeof fetch,
    });
    await expect(provider.send(message)).rejects.toMatchObject({
      kind: "retryable",
      message: "mail_provider_unreachable",
    });
    expect(parseRetryAfter("999999")).toBe(3_600_000);
    expect(parseRetryAfter("nonsense")).toBeNull();
  });
});

describe("fake provider", () => {
  test("records messages, dedupes by idempotency key like a real provider, and fails on demand", async () => {
    const provider = createFakeMailProvider();
    const first = await provider.send(message);
    const again = await provider.send(message);
    expect(again).toEqual(first);
    expect(provider.sent.length).toBe(1);
    provider.failNextWith(new MailDeliveryError("down", { retryable: true }));
    await expect(provider.send({ ...message, idempotencyKey: "other" })).rejects.toThrow("down");
    expect(provider.attempts.map((attempt) => attempt.failed)).toEqual([false, false, true]);
    await provider.send({ ...message, idempotencyKey: "other" });
    expect(provider.sent.length).toBe(2);
  });
});

describe("dev provider", () => {
  const cleanups: (() => Promise<void> | void)[] = [];
  afterEach(async () => {
    for (const cleanup of cleanups.splice(0)) await cleanup();
  });

  test("refuses a non-loopback host and a configuration that would send nowhere", () => {
    expect(() => parseSmtpTarget("smtp.example.com:25")).toThrow(/loopback/);
    expect(() => parseSmtpTarget("localhost")).toThrow(/host:port/);
    expect(parseSmtpTarget("localhost:1025")).toEqual({ host: "localhost", port: 1025 });
    expect(() => createDevProvider({})).toThrow(/goes nowhere|go nowhere/);
  });

  test("forwards to a local SMTP catcher over TCP with dot-stuffing, and writes the files", async () => {
    const received: string[] = [];
    let data = "";
    let inData = false;
    const server = Bun.listen({
      hostname: "127.0.0.1",
      port: 0,
      socket: {
        open(socket) {
          socket.write("220 catcher ready\r\n");
        },
        data(socket, chunk) {
          for (const line of chunk.toString().split("\r\n")) {
            if (inData) {
              if (line === ".") {
                inData = false;
                socket.write("250 queued\r\n");
              } else data += `${line}\n`;
              continue;
            }
            if (!line) continue;
            received.push(line);
            if (line.startsWith("EHLO")) socket.write("250 hello\r\n");
            else if (line === "DATA") {
              inData = true;
              socket.write("354 go ahead\r\n");
            } else if (line === "QUIT") socket.write("221 bye\r\n");
            else socket.write("250 ok\r\n");
          }
        },
      },
    });
    cleanups.push(() => server.stop(true));
    const dir = await mkdtemp(join(tmpdir(), "th-kit-mail-"));
    cleanups.push(() => rm(dir, { recursive: true, force: true }));
    const provider = createDevProvider({ smtp: `localhost:${server.port}`, outboxDir: dir });
    const result = await provider.send({
      ...message,
      text: "line one\n.starts with a dot",
      headers: { "X-Test": "1" },
    });
    expect(result.provider).toBe("dev");
    expect(received).toContain("MAIL FROM:<noreply@example.com>");
    expect(received).toContain("RCPT TO:<buyer@example.com>");
    expect(data).toContain("X-Test: 1");
    expect(data).toContain("multipart/alternative");
    const files = (await readdir(dir)).sort();
    expect(files.map((file) => file.split(".").pop())).toEqual(["html", "json", "txt"]);
    const envelope = JSON.parse(
      await readFile(join(dir, files.find((file) => file.endsWith(".json")) as string), "utf8"),
    );
    expect(envelope).toMatchObject({ subject: "Order 1 — Shop", to: ["buyer@example.com"] });
  });

  test("a message larger than what the socket takes at once arrives whole", async () => {
    let received = 0;
    let tail = "";
    const server = Bun.listen({
      hostname: "127.0.0.1",
      port: 0,
      socket: {
        open: (socket) => void socket.write("220 catcher ready\r\n"),
        data(socket, chunk) {
          received += chunk.byteLength;
          tail = (tail + chunk.toString("latin1")).slice(-16);
          if (tail.endsWith("\r\n.\r\n")) socket.write("250 queued\r\n");
          else if (tail.endsWith("DATA\r\n")) socket.write("354 go ahead\r\n");
          else if (tail.endsWith("QUIT\r\n")) socket.write("221 bye\r\n");
          else if (chunk.byteLength < 200 && tail.endsWith("\r\n")) socket.write("250 ok\r\n");
        },
      },
    });
    cleanups.push(() => server.stop(true));
    const content = new Uint8Array(12 * 1024 * 1024);
    await createDevProvider({ smtp: `localhost:${server.port}` }).send({
      ...message,
      attachments: [{ filename: "big.bin", contentType: "application/octet-stream", content }],
    });
    // Base64 makes three bytes into four.
    expect(received).toBeGreaterThan((content.byteLength * 4) / 3);
  });

  test("an unreachable catcher is a retryable delivery error", async () => {
    const free = Bun.listen({ hostname: "127.0.0.1", port: 0, socket: { data() {} } });
    const port = free.port;
    free.stop(true);
    await expect(
      createDevProvider({ smtp: `localhost:${port}` }).send(message),
    ).rejects.toMatchObject({ kind: "retryable", message: "smtp_unreachable" });
  });
});
