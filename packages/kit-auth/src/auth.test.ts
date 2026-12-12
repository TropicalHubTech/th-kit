import { describe, expect, test } from "bun:test";
import { defineAuth } from "./auth.ts";
import type { AuthDeclaration } from "./declaration.ts";
import { createFakeDelivery, createMemoryAccounts, createMemoryAuthStore } from "./memory.ts";

function declaration(overrides: Partial<AuthDeclaration> = {}): AuthDeclaration {
  const directory = createMemoryAccounts();
  return {
    secret: "declaration-secret-declaration-secret",
    store: createMemoryAuthStore(),
    accounts: directory.accounts,
    methods: { code: true },
    deliverCode: createFakeDelivery().deliver,
    ...overrides,
  };
}

describe("declaration", () => {
  test("a declaration that would weaken a rule is refused at boot with the fix", () => {
    const refused: [Partial<AuthDeclaration>, string][] = [
      [{ secret: "short" }, "at least 32 random characters"],
      [{ methods: {} }, "methods.code: true"],
      [{ methods: { code: {} as never } }, "methods.code is true or false"],
      [{ codes: { digits: 4 } }, "codes.digits must be an integer from 6"],
      [{ codes: { maxAttempts: 100 } }, "codes.maxAttempts"],
      [{ sessions: { idleMs: 60_000_000, absoluteMs: 60_000 } }, "sessions.absoluteMs"],
      [{ limits: { codeRequests: { maxPerEmailFromNetwork: 50 } } }, "lock an address out"],
      [{ limits: { ipv6NetworkPrefix: 128 } }, "limits.ipv6NetworkPrefix"],
      // 3,000 wrong guesses a month against a million codes is a takeover waiting to happen.
      [
        { codes: { digits: 6 }, limits: { failedGuesses: { codes: 100 } } },
        "raise codes.digits or lower limits.failedGuesses.codes",
      ],
      [
        { codes: { digits: 6 }, limits: { failedGuesses: { codes: 10, windowMs: 3_600_000 } } },
        "raise codes.digits or lower limits.failedGuesses.codes",
      ],
      // Seconds written where milliseconds are expected would all but remove the limit.
      [{ limits: { codeRequests: { windowMs: 900 } } }, "limits.codeRequests.windowMs"],
      // A typo must not silently leave a default in place.
      [{ limits: { codeRequests: { maxPerMail: 9 } as never } }, 'unknown key "maxPerMail"'],
      [
        {
          methods: {
            password: { storage: createMemoryAccounts().passwords, minLength: 4 },
          },
        },
        "methods.password.minLength",
      ],
    ];
    for (const [overrides, fix] of refused)
      expect(() => defineAuth(declaration(overrides))).toThrow(fix);
    expect(() => defineAuth(declaration({ codes: { digits: 6 } }))).not.toThrow();
  });

  test("without a hasher of its own, passwords are stored as argon2id", async () => {
    const directory = createMemoryAccounts();
    const delivery = createFakeDelivery();
    const auth = defineAuth(
      declaration({
        accounts: directory.accounts,
        methods: { password: { storage: directory.passwords } },
        deliverCode: delivery.deliver,
      }),
    );
    const email = "owner@example.test";
    directory.add(email);
    const { browserToken } = await auth.requestPasswordReset({
      email,
      ip: "198.51.100.1",
      browserToken: null,
    });
    await auth.settled();
    await auth.resetPassword({
      email,
      code: delivery.codeFor(email),
      browserToken,
      ip: "198.51.100.1",
      newPassword: "a long first password",
    });
    expect(await directory.passwords.findByEmail(email)).toStartWith("$argon2id$");
    await auth.signInWithPassword({ email, password: "a long first password", ip: "198.51.100.1" });
    await expect(
      auth.signInWithPassword({ email, password: "", ip: "198.51.100.1" }),
    ).rejects.toMatchObject({ code: "invalid_credentials" });
  });
});
