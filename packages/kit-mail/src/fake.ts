import type { MailMessage, MailProvider, SendResult } from "./types.ts";

export interface FakeMailProvider extends MailProvider {
  /** Every message accepted, in order. A repeated idempotency key is accepted once, like a real provider. */
  readonly sent: MailMessage[];
  /** Every send call, accepted or not, with its idempotency key (to prove retries reuse the key). */
  readonly attempts: { idempotencyKey: string | undefined; failed: boolean }[];
  /** Make the next send fail with this error (once). */
  failNextWith(error: Error): void;
  /** Make every send fail until `clear()`. */
  failAllWith(error: Error): void;
  clear(): void;
}

/** Test driver: keeps every message in memory, never touches the network. */
export function createFakeMailProvider(): FakeMailProvider {
  const sent: MailMessage[] = [];
  const attempts: FakeMailProvider["attempts"] = [];
  const byKey = new Map<string, SendResult>();
  let once: Error | null = null;
  let always: Error | null = null;
  return {
    name: "fake",
    sent,
    attempts,
    failNextWith: (error) => void (once = error),
    failAllWith: (error) => void (always = error),
    clear() {
      sent.length = 0;
      attempts.length = 0;
      byKey.clear();
      once = null;
      always = null;
    },
    async send(message): Promise<SendResult> {
      const failure = once ?? always;
      once = null;
      attempts.push({ idempotencyKey: message.idempotencyKey, failed: failure !== null });
      if (failure) throw failure;
      const known = message.idempotencyKey ? byKey.get(message.idempotencyKey) : undefined;
      if (known) return known;
      sent.push(message);
      const result = { id: `fake-${sent.length}`, provider: "fake" };
      if (message.idempotencyKey) byKey.set(message.idempotencyKey, result);
      return result;
    },
  };
}
