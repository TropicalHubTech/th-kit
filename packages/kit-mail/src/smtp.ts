// A very small SMTP client over Bun's TCP sockets, only for local development (a catcher such as Mailhog on localhost:1025).
// No TLS, no AUTH, and it refuses any host but loopback, so it can never be pointed at a real server by mistake.
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { buildMimeMessage } from "./mime.ts";
import {
  bareAddress,
  MailDeliveryError,
  recipientsOf,
  type MailMessage,
  type MailProvider,
  type SendResult,
} from "./types.ts";

export interface SmtpTarget {
  host: string;
  port: number;
}

const LOOPBACK = new Set(["localhost", "127.0.0.1", "::1"]);

/** `"localhost:1025"` to a target. Anything but a loopback host throws. */
export function parseSmtpTarget(value: string): SmtpTarget {
  const [host, port] = value.split(":");
  if (!host || !port || !Number.isInteger(Number(port)))
    throw new Error(
      `The dev SMTP target must look like host:port, got "${value}". Example: "localhost:1025".`,
    );
  if (!LOOPBACK.has(host))
    throw new Error(
      `The dev SMTP forwarder only accepts a loopback host (localhost), got "${host}". Use the Resend provider for real delivery.`,
    );
  return { host, port: Number(port) };
}

/** Sends one message and resolves when the server accepted it (250 after DATA). */
export async function sendViaSmtp(
  target: SmtpTarget,
  message: MailMessage,
  messageId: string,
): Promise<void> {
  // Dot-stuffing: a line that starts with "." would end the DATA section early.
  const data = buildMimeMessage(message, messageId).replace(/\r\n\./g, "\r\n..");
  const script: { send: string | null; expect: number }[] = [
    { send: null, expect: 220 },
    { send: "EHLO localhost", expect: 250 },
    { send: `MAIL FROM:<${bareAddress(message.from)}>`, expect: 250 },
    ...recipientsOf(message).map((recipient) => ({
      send: `RCPT TO:<${bareAddress(recipient)}>`,
      expect: 250,
    })),
    { send: "DATA", expect: 354 },
    { send: `${data}.`, expect: 250 },
    { send: "QUIT", expect: 221 },
  ];

  let buffer = "";
  let wake: (() => void) | null = null;
  let drained: (() => void) | null = null;
  let closed = false;
  const socket = await Bun.connect({
    hostname: target.host,
    port: target.port,
    socket: {
      data(_socket, chunk) {
        buffer += chunk.toString();
        wake?.();
      },
      drain() {
        drained?.();
      },
      close() {
        closed = true;
        wake?.();
        drained?.();
      },
      error() {
        closed = true;
        wake?.();
        drained?.();
      },
    },
  }).catch((error: unknown) => {
    throw new MailDeliveryError("smtp_unreachable", { retryable: true, cause: error });
  });

  /** The socket takes what fits in its buffer and answers how much: the rest waits for the drain. */
  async function write(text: string): Promise<void> {
    let rest: Uint8Array = Buffer.from(text);
    for (;;) {
      // Set before writing, so a drain that comes right after is not lost.
      const drain = new Promise<void>((resolve) => {
        drained = resolve;
      });
      rest = rest.subarray(Math.max(0, socket.write(rest)));
      if (rest.byteLength === 0) return;
      if (closed) throw new MailDeliveryError("smtp_connection_closed", { retryable: true });
      await drain;
    }
  }

  // One reply may span several lines ("250-..." continues, "250 ..." ends it).
  async function readReply(): Promise<number> {
    for (;;) {
      const lines = buffer.split("\r\n");
      const complete = lines.slice(0, -1);
      const last = complete.at(-1);
      if (last && /^\d{3} /.test(last)) {
        buffer = lines.at(-1) ?? "";
        return Number(last.slice(0, 3));
      }
      if (closed) throw new MailDeliveryError("smtp_connection_closed", { retryable: true });
      await new Promise<void>((resolve) => {
        wake = resolve;
      });
    }
  }

  try {
    let step = 0;
    for (const entry of script) {
      if (entry.send !== null) await write(`${entry.send}\r\n`);
      const code = await readReply();
      step++;
      if (code !== entry.expect)
        throw new MailDeliveryError(`smtp_unexpected_reply_${code}_at_${step}`, {
          retryable: code >= 400 && code < 500,
        });
    }
  } finally {
    socket.end();
  }
}

export interface DevProviderOptions {
  /** `"localhost:1025"`: hand every message to a local SMTP catcher. */
  smtp?: string;
  /** Also keep every message as files you can open (`.html`, `.txt`, `.json`). */
  outboxDir?: string;
}

const slug = (value: string): string =>
  value
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^a-zA-Z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .toLowerCase()
    .slice(0, 50);

/** Development driver: nothing leaves the machine. Give `smtp`, `outboxDir` or both; with neither it throws at boot. */
export function createDevProvider(options: DevProviderOptions): MailProvider {
  if (!options.smtp && !options.outboxDir)
    throw new Error(
      'createDevProvider needs smtp ("localhost:1025"), outboxDir, or both: otherwise the message would go nowhere.',
    );
  const target = options.smtp ? parseSmtpTarget(options.smtp) : null;
  let counter = 0;
  return {
    name: "dev",
    async send(message): Promise<SendResult> {
      counter++;
      const id = `dev-${Date.now()}-${counter}`;
      if (options.outboxDir) {
        const base = join(options.outboxDir, `${id}-${slug(message.subject)}`);
        await mkdir(options.outboxDir, { recursive: true });
        await Promise.all([
          Bun.write(`${base}.html`, message.html),
          Bun.write(`${base}.txt`, message.text),
          Bun.write(
            `${base}.json`,
            JSON.stringify(
              {
                id,
                from: message.from,
                to: recipientsOf(message),
                subject: message.subject,
                headers: message.headers ?? {},
                tags: message.tags ?? {},
                attachments: (message.attachments ?? []).map((file) => file.filename),
              },
              null,
              2,
            ),
          ),
        ]);
      }
      if (target) await sendViaSmtp(target, message, `${id}@dev.local`);
      return { id, provider: "dev" };
    },
  };
}
