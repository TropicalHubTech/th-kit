import fc from "fast-check";
import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import { vi } from "../test-kit/vi.ts";
import { AUDIT_KINDS, type AuditEvent, type AuditSendResult } from "./index.ts";
import { createTextRedactor, isValidCnpj, isValidCpf } from "./redact.ts";
import { setup } from "./test-kit.ts";

/** Fixed seed: a failure in CI reproduces locally. */
const FAST = { numRuns: 80, seed: 20_261_103 };

beforeEach(() => {
  vi.useFakeTimers();
});

// The next file runs in the same process, and needs a clock that moves.
afterEach(() => {
  vi.useRealTimers();
});

type Operation =
  | { type: "record"; kind: (typeof AUDIT_KINDS)[number]; text: string }
  | { type: "flush"; result: "ok" | "retry" | "refuse" }
  | { type: "advance"; ms: number };

const operationArb: fc.Arbitrary<Operation> = fc.oneof(
  {
    weight: 6,
    arbitrary: fc.record({
      type: fc.constant("record" as const),
      kind: fc.constantFrom(...AUDIT_KINDS),
      text: fc.string({ unit: "grapheme-ascii", minLength: 1, maxLength: 60 }),
    }),
  },
  {
    weight: 3,
    arbitrary: fc.record({
      type: fc.constant("flush" as const),
      result: fc.constantFrom("ok", "ok", "retry", "refuse"),
    }),
  },
  {
    weight: 2,
    arbitrary: fc.record({
      type: fc.constant("advance" as const),
      ms: fc.integer({ min: 0, max: 40_000 }),
    }),
  },
);

const RESULTS: Record<"ok" | "retry" | "refuse", AuditSendResult> = {
  ok: { ok: true },
  retry: { ok: false, retry: true },
  refuse: { ok: false, retry: false },
};

describe("property: recorder order numbers", () => {
  it("n only grows, never changes meaning and a resend repeats the same event", async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.array(operationArb, { minLength: 1, maxLength: 60 }),
        async (operations) => {
          const t = setup();
          for (const operation of operations) {
            if (operation.type === "record") {
              t.recorder.record(operation.kind, `x${operation.text}`);
            } else if (operation.type === "flush") {
              t.results.length = 0;
              t.results.push(RESULTS[operation.result]);
              await t.recorder.flush();
            } else {
              await t.advance(operation.ms);
            }
          }
          t.results.length = 0;
          t.results.push(RESULTS.ok);
          await t.recorder.flush();

          const meaning = new Map<number, string>();
          let highestSeen = 0;
          for (const batch of t.sent) {
            let previous = 0;
            for (const event of batch.events) {
              expect(event.n).toBeGreaterThan(previous);
              previous = event.n;
              const key = JSON.stringify([event.at, event.kind, event.text]);
              const known = meaning.get(event.n);
              if (known === undefined) {
                // A number seen for the first time is the next one: no gaps.
                expect(event.n).toBe(highestSeen + 1);
                meaning.set(event.n, key);
                highestSeen = event.n;
              } else {
                expect(known).toBe(key);
              }
            }
          }
        },
      ),
      FAST,
    );
  });

  it("a destination that drops seen numbers ends up with each event once, in order", async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.array(operationArb, { minLength: 1, maxLength: 60 }),
        async (operations) => {
          const t = setup();
          const received: AuditEvent[] = [];
          let seq = 0;
          // The destination answers ok but the answer may be lost on the way.
          t.send.mockImplementation(async (batch) => {
            t.sent.push(structuredClone(batch));
            for (const event of batch.events) {
              if (event.n > seq) {
                seq = event.n;
                received.push(event);
              }
            }
            return operations.length % 2 === 0 || received.length % 3 !== 0
              ? { ok: true }
              : { ok: false, retry: true };
          });
          for (const operation of operations) {
            if (operation.type === "record") {
              t.recorder.record(operation.kind, `x${operation.text}`);
            } else if (operation.type === "flush") {
              await t.recorder.flush();
            } else {
              await t.advance(operation.ms);
            }
          }
          for (let round = 0; round < 10; round += 1) {
            await t.advance(40_000);
            await t.recorder.flush();
          }
          const numbers = received.map((event) => event.n);
          expect(numbers).toEqual([...numbers].sort((a, b) => a - b));
          expect(new Set(numbers).size).toBe(numbers.length);
          expect(numbers).toEqual(numbers.map((_, index) => index + 1));
        },
      ),
      FAST,
    );
  });
});

const DIGITS = fc.array(fc.integer({ min: 0, max: 9 }), {
  minLength: 9,
  maxLength: 9,
});

function withCheckDigits(base: number[], weights: number[][]): string {
  const digits = [...base];
  for (const set of weights) {
    const sum = set.reduce((total, w, i) => total + digits[i]! * w, 0);
    const rest = sum % 11;
    digits.push(rest < 2 ? 0 : 11 - rest);
  }
  return digits.join("");
}

const validCpfArb = DIGITS.map((base) =>
  withCheckDigits(base, [
    [10, 9, 8, 7, 6, 5, 4, 3, 2],
    [11, 10, 9, 8, 7, 6, 5, 4, 3, 2],
  ]),
).filter((cpf) => !/^(\d)\1+$/.test(cpf));

const validCnpjArb = fc
  .array(fc.integer({ min: 0, max: 9 }), { minLength: 12, maxLength: 12 })
  .map((base) =>
    withCheckDigits(base, [
      [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2],
      [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2],
    ]),
  )
  .filter((cnpj) => !/^(\d)\1+$/.test(cnpj));

const emailArb = fc
  .tuple(
    fc.stringMatching(/^[a-z0-9]{1,12}$/),
    fc.stringMatching(/^[a-z0-9]{1,10}$/),
    fc.constantFrom("com", "com.br", "org", "net"),
  )
  .map(([user, domain, tld]) => `${user}@${domain}.${tld}`);

const phoneArb = fc
  .tuple(
    fc.integer({ min: 11, max: 99 }),
    fc.stringMatching(/^[0-9]{4}$/),
    fc.stringMatching(/^[0-9]{4}$/),
    fc.constantFrom("mobile", "landline", "intl"),
  )
  .map(([area, first, last, shape]) =>
    shape === "mobile"
      ? `(${area}) 9${first}-${last}`
      : shape === "landline"
        ? `(${area}) ${first}-${last}`
        : `+55 ${area} 9${first}-${last}`,
  );

const maskCpf = (cpf: string) =>
  `${cpf.slice(0, 3)}.${cpf.slice(3, 6)}.${cpf.slice(6, 9)}-${cpf.slice(9)}`;
const maskCnpj = (cnpj: string) =>
  `${cnpj.slice(0, 2)}.${cnpj.slice(2, 5)}.${cnpj.slice(5, 8)}/${cnpj.slice(8, 12)}-${cnpj.slice(12)}`;

const FILLER = fc.constantFrom("Pessoa ", "contato: ", "preencheu ", "", "em ");
const TAIL = fc.constantFrom("", " ok", ", ", " e saiu");

describe("property: the default redactor", () => {
  const redact = createTextRedactor();

  it("no valid e-mail survives", () => {
    fc.assert(
      fc.property(FILLER, emailArb, TAIL, (head, email, tail) => {
        expect(redact(`${head}${email}${tail}`)).not.toContain(email);
      }),
      FAST,
    );
  });

  it("no valid CPF survives, with or without punctuation", () => {
    fc.assert(
      fc.property(FILLER, validCpfArb, fc.boolean(), TAIL, (head, cpf, masked, tail) => {
        const written = masked ? maskCpf(cpf) : cpf;
        const out = redact(`${head}${written}${tail}`);
        expect(out).not.toContain(written);
        expect(out).toContain("[cpf]");
      }),
      FAST,
    );
  });

  it("no valid CNPJ survives, with or without punctuation", () => {
    fc.assert(
      fc.property(FILLER, validCnpjArb, fc.boolean(), TAIL, (head, cnpj, masked, tail) => {
        const written = masked ? maskCnpj(cnpj) : cnpj;
        const out = redact(`${head}${written}${tail}`);
        expect(out).not.toContain(written);
      }),
      FAST,
    );
  });

  it("no formatted Brazilian phone survives", () => {
    fc.assert(
      fc.property(FILLER, phoneArb, TAIL, (head, phone, tail) => {
        expect(redact(`${head}${phone}${tail}`)).not.toContain(phone);
      }),
      FAST,
    );
  });

  it("is idempotent: redacting twice equals redacting once", () => {
    fc.assert(
      fc.property(fc.string({ unit: "grapheme", maxLength: 80 }), emailArb, (noise, email) => {
        const once = redact(`${noise} ${email}`);
        expect(redact(once)).toBe(once);
      }),
      FAST,
    );
  });

  it("text without sensitive data comes back unchanged", () => {
    fc.assert(
      fc.property(fc.stringMatching(/^[A-Za-z ]{0,80}$/), (text) => {
        expect(redact(text)).toBe(text);
      }),
      FAST,
    );
  });
});

describe("sanity of the generators", () => {
  it("produces valid CPF and CNPJ", () => {
    fc.assert(
      fc.property(validCpfArb, validCnpjArb, (cpf, cnpj) => {
        expect(isValidCpf(cpf)).toBe(true);
        expect(isValidCnpj(cnpj)).toBe(true);
      }),
      { numRuns: 400, seed: FAST.seed },
    );
  });
});
