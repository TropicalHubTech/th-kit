import { describe, expect, test } from "bun:test";
import { defineAuth } from "./auth.ts";
import type { AuthDeclaration } from "./declaration.ts";
import {
  createFakeDelivery,
  createFakeHasher,
  createMemoryAccounts,
  createMemoryAuthStore,
} from "./memory.ts";

function declaration(overrides: Partial<AuthDeclaration> = {}): AuthDeclaration {
  const directory = createMemoryAccounts();
  return {
    secret: "declaration-secret-declaration-secret",
    store: createMemoryAuthStore(),
    accounts: directory.accounts,
    methods: { code: true },
    deliverCode: createFakeDelivery().deliver,
    allowFakes: true,
    ...overrides,
  };
}

describe("declaration", () => {
  test("a declaration that would weaken a rule is refused at boot with the fix", () => {
    const refused: [Partial<AuthDeclaration>, string][] = [
      [{ secret: "short" }, "at least 32 random characters"],
      [{ methods: {} }, "methods.code: true"],
      [{ methods: { code: {} as never } }, "methods.code is true or false"],
      [{ codes: { digits: 4 } }, "codes.digits must be an integer from 7"],
      [{ codes: { maxAttempts: 100 } }, "codes.maxAttempts"],
      [{ sessions: { idleMs: 60_000_000, absoluteMs: 60_000 } }, "sessions.absoluteMs"],
      [{ limits: { codeRequests: { maxPerEmailFromNetwork: 50 } } }, "lock an address out"],
      [{ limits: { ipv6NetworkPrefix: 128 } }, "limits.ipv6NetworkPrefix"],
      // Every code mailed brings one try of its own: the mail ceiling is part of the odds, with the budget.
      [{ codes: { digits: 6 } }, "codes.digits must be an integer from 7"],
      // A browser proof outlives "sign out everywhere", and its holder gets as much again: boot counts both.
      [{ codes: { digits: 7 }, limits: { codesPerHour: 6 } }, "raise codes.digits"],
      [{ codes: { digits: 7 }, limits: { codesPerHour: 20 } }, "lower limits.codesPerHour"],
      [{ codes: { digits: 7 }, limits: { failedGuesses: { codes: 300 } } }, "raise codes.digits"],
      // Seconds written where milliseconds are expected would all but remove the limit.
      [{ limits: { codeRequests: { windowMs: 900 } } }, "limits.codeRequests.windowMs"],
      [
        { limits: { codesPerHour: 4, codesPerHourPerNetwork: 5 } },
        "limits.codesPerHourPerNetwork must be an integer from 1 to 4",
      ],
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
    expect(() => defineAuth(declaration({ codes: { digits: 7 } }))).not.toThrow();
  });

  test("a filler secret is refused, and random ones from the usual commands are not", () => {
    for (const secret of [
      "a".repeat(32),
      `${"x".repeat(31)}y`,
      "ab".repeat(16),
      "password".repeat(4),
      "0123456789".repeat(4),
    ])
      expect(() => defineAuth(declaration({ secret }))).toThrow("openssl rand -hex 32");
    const bytes = (length: number) => Buffer.from(crypto.getRandomValues(new Uint8Array(length)));
    for (let time = 0; time < 2_000; time++)
      for (const secret of [
        bytes(16).toString("hex"),
        bytes(32).toString("hex"),
        bytes(32).toString("base64"),
        bytes(24).toString("base64url"),
      ])
        expect(() => defineAuth(declaration({ secret }))).not.toThrow();
  });

  // A fake hasher stores passwords as a plain digest and a fake delivery reaches nobody.
  test("test fakes boot only when asked for, and never in production", () => {
    const password = { storage: createMemoryAccounts().passwords, hasher: createFakeHasher() };
    const real = () => Promise.resolve();
    const fakes: Partial<AuthDeclaration>[] = [
      { deliverCode: createFakeDelivery().deliver },
      { methods: { password }, deliverCode: real },
    ];
    const before = Bun.env.NODE_ENV;
    for (const fake of fakes) {
      expect(() => defineAuth(declaration({ ...fake, allowFakes: false }))).toThrow("allowFakes");
      try {
        Bun.env.NODE_ENV = "production";
        expect(() => defineAuth(declaration(fake))).toThrow("NODE_ENV is production");
      } finally {
        if (before === undefined) delete Bun.env.NODE_ENV;
        else Bun.env.NODE_ENV = before;
      }
    }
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

describe("accounts", () => {
  test("the application's own account comes back from authenticate, with its fields typed", async () => {
    const account = { id: "a-1", email: "a@example.test", active: true, epoch: 0, role: "admin" };
    const delivery = createFakeDelivery();
    const auth = defineAuth({
      secret: "declaration-secret-declaration-secret",
      store: createMemoryAuthStore(),
      accounts: {
        findByEmail: async () => account,
        findById: async () => account,
        bumpEpoch: async () => {},
      },
      methods: { code: true },
      deliverCode: delivery.deliver,
      allowFakes: true,
    });
    const { browserToken } = await auth.requestCode({
      email: account.email,
      ip: "203.0.113.7",
      browserToken: null,
    });
    await auth.settled();
    const issued = await auth.verifyCode({
      email: account.email,
      code: delivery.codeFor(account.email),
      browserToken,
      ip: "203.0.113.7",
    });
    const session = await auth.authenticate(issued.token);
    const role: string | undefined = session?.account.role;
    expect(role).toBe("admin");
    expect(issued.account.role).toBe("admin");
  });
});
