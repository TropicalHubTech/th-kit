// The mechanics of signing in: codes, passwords, sessions and limits, over the stores and callbacks the application declares.
import { randomUUID } from "node:crypto";
import {
  generateCode,
  generateToken,
  hashToken,
  keyedHash,
  safeEqualHex,
  TOKEN_PATTERN,
} from "./crypto.ts";
import { type AuthDeclaration, type RequestLimit, readDeclaration } from "./declaration.ts";
import { AuthError } from "./errors.ts";
import { networkKeys } from "./network.ts";
import type { CodePurpose, MethodsView } from "./protocol.ts";
import type {
  AccountRef,
  AttemptAction,
  AttemptKeys,
  PasswordHasher,
  SessionRecord,
} from "./types.ts";

const MINUTE = 60_000;
const DAY = 86_400_000;
/** Longest password read: hashing cost grows with the input, and nothing legitimate is longer. */
const MAX_PASSWORD_LENGTH = 1024;
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export const argon2idHasher: PasswordHasher = {
  hash: (password) => Bun.password.hash(password, { algorithm: "argon2id" }),
  verify: (password, hash) => Bun.password.verify(password, hash),
};

export interface IssuedSession {
  /** The secret the browser keeps. The store has only its hash. */
  token: string;
  sessionId: string;
  /** The absolute limit of the session. */
  expiresAt: Date;
  account: AccountRef;
}

export interface AuthSession {
  sessionId: string;
  account: AccountRef;
  expiresAt: Date;
}

export interface CodeRequest {
  email: string;
  /** The visitor's address (see `clientAddress`); what the network limits count. */
  ip: string;
  /** The token the asking browser already holds, if any. */
  browserToken: string | null;
}

export interface CodeRequested {
  /** Keep it in the asking browser: the code is redeemed only with it. */
  browserToken: string;
  expiresInMs: number;
}

export interface CodeRedemption {
  email: string;
  code: string;
  browserToken: string | null;
}

export interface PasswordSignIn {
  email: string;
  password: string;
  ip: string;
}

export interface PasswordChange {
  sessionToken: string;
  /** Required when the account already has a password. */
  currentPassword?: string;
  newPassword: string;
  ip: string;
}

export interface PasswordReset extends CodeRedemption {
  newPassword: string;
}

export interface Auth {
  readonly methods: MethodsView;
  /** Sends a sign-in code when an active account has the address; the answer is the same when none does. */
  requestCode(input: CodeRequest): Promise<CodeRequested>;
  /** Trades a sign-in code for a session, only from the browser that asked. */
  verifyCode(input: CodeRedemption): Promise<IssuedSession>;
  signInWithPassword(input: PasswordSignIn): Promise<IssuedSession>;
  /** Sets or changes the password of the signed-in person. Ends every other session and answers a fresh one. */
  setPassword(input: PasswordChange): Promise<IssuedSession>;
  requestPasswordReset(input: CodeRequest): Promise<CodeRequested>;
  /** Sets a new password with a reset code. Ends every other session and signs this browser in. */
  resetPassword(input: PasswordReset): Promise<IssuedSession>;
  /** The account behind a session token, or null when it no longer counts. Extends a used session. */
  authenticate(token: string | null | undefined): Promise<AuthSession | null>;
  signOut(token: string | null | undefined): Promise<void>;
  /** Ends every session of the account (and every sign-in still in flight). Call it when you disable an account. */
  endAllSessions(accountId: string): Promise<number>;
  /** Waits for the deliveries and clean-ups started so far (tests; a process shutting down). */
  settled(): Promise<void>;
}

/** Declares how people sign in. Validates the declaration now: a wrong one fails at boot with the fix in the message. */
export function defineAuth(declaration: AuthDeclaration): Auth {
  const { codes, sessions, limits, hasCode, password } = readDeclaration(declaration);
  const { secret, store, accounts, deliverCode } = declaration;
  const now = declaration.now ?? (() => new Date());
  const hasher = password?.hasher ?? argon2idHasher;
  const codePattern = new RegExp(`^\\d{${codes.digits}}$`);
  const pending = new Set<Promise<void>>();
  const longestWindowMs = Math.max(limits.codeRequests.windowMs, limits.passwordAttempts.windowMs);
  let lastPurgeAt = 0;
  let decoy: Promise<string> | undefined;

  /** A hash nobody's password matches, so that checking an unknown account costs what checking a real one does. */
  const decoyHash = (): Promise<string> => (decoy ??= hasher.hash(generateToken()));
  if (password)
    void decoyHash().catch(() => {
      decoy = undefined;
    });

  type During = "delivery" | "purge" | "password-verify";

  function report(error: unknown, during: During): void {
    try {
      declaration.onError?.(error, { during });
    } catch {
      // A failing reporter must not change what the person is told.
    }
  }

  /** Runs `task` after the caller has answered, so that delivering never delays (or colors) the response. */
  function later(during: During, task: () => void | Promise<void>): void {
    const run: Promise<void> = new Promise<void>((resolve) => setTimeout(resolve, 0))
      .then(task)
      .catch((error: unknown) => {
        const { name, status } = (error ?? {}) as { name?: string; status?: number };
        report(
          during === "delivery"
            ? new Error(`code delivery failed (${name ?? "Error"}${status ? ` ${status}` : ""})`)
            : error,
          during,
        );
      })
      .finally(() => pending.delete(run));
    pending.add(run);
  }

  function purgeSoon(): void {
    const at = now().getTime();
    if (at - lastPurgeAt < 10 * MINUTE) return;
    lastPurgeAt = at;
    later("purge", () =>
      store.purge({ dead: new Date(at - DAY), attempts: new Date(at - longestWindowMs) }),
    );
  }

  function parseEmail(value: unknown): string {
    const email = typeof value === "string" ? value.trim().toLowerCase() : "";
    if (email.length > 254 || !EMAIL_PATTERN.test(email))
      throw new AuthError("invalid_email", { field: "email" });
    return email;
  }

  const emailKeyOf = (email: string): string => keyedHash(secret, "email", email);
  const codeHashOf = (purpose: CodePurpose, codeId: string, code: string): string =>
    keyedHash(secret, `code:${purpose}`, `${codeId}:${code}`);
  const tokenOrNull = (token: unknown): string | null =>
    typeof token === "string" && TOKEN_PATTERN.test(token) ? token : null;

  /** Counts the request against the limit, or refuses it. Refused requests are not counted, so a wait always ends. */
  async function takeAttempt(
    action: AttemptAction,
    limit: RequestLimit,
    email: string,
    ip: string,
  ): Promise<AttemptKeys> {
    const at = now();
    const { network, site } = networkKeys(ip, limits.ipv6NetworkPrefix);
    const keys: AttemptKeys = {
      action,
      emailKey: emailKeyOf(email),
      networkKey: keyedHash(secret, "network", network),
      siteKey: keyedHash(secret, "site", site),
    };
    const { windowMs, ...quota } = limit;
    const isAccepted = await store.takeAttempt(
      { ...keys, at },
      { ...quota, since: new Date(at.getTime() - windowMs) },
    );
    if (!isAccepted)
      throw new AuthError("rate_limited", { retryAfterSeconds: Math.ceil(windowMs / 1000) });
    return keys;
  }

  async function sendCode(purpose: CodePurpose, input: CodeRequest): Promise<CodeRequested> {
    const email = parseEmail(input.email);
    const browserToken = tokenOrNull(input.browserToken) ?? generateToken();
    const { emailKey } = await takeAttempt(
      purpose === "sign-in" ? "sign-in-code" : "password-reset-code",
      limits.codeRequests,
      email,
      input.ip,
    );
    purgeSoon();
    const account = await accounts.findByEmail(email);
    const recipient = account?.active ? account : null;
    const at = now();
    const code = generateCode(codes.digits);
    const codeId = randomUUID();
    const expiresAt = new Date(at.getTime() + codes.validForMs);
    // Written whether or not there is an account: the same work, and the same rows.
    await store.replaceCode({
      id: codeId,
      purpose,
      emailKey,
      browserHash: hashToken(browserToken),
      accountId: recipient?.id ?? null,
      codeHash: codeHashOf(purpose, codeId, code),
      attempts: 0,
      createdAt: at,
      expiresAt,
      usedAt: null,
    });
    if (recipient)
      later("delivery", () =>
        deliverCode({
          email,
          code,
          purpose,
          codeId,
          expiresAt,
          validForMinutes: Math.round(codes.validForMs / MINUTE),
        }),
      );
    return { browserToken, expiresInMs: codes.validForMs };
  }

  /** Spends the code and answers its account. Every failure is the same refusal. */
  async function redeemCode(
    purpose: CodePurpose,
    email: string,
    input: CodeRedemption,
  ): Promise<AccountRef> {
    const refused = new AuthError("invalid_code", { field: "code" });
    const code = typeof input.code === "string" ? input.code.replace(/\s/g, "") : "";
    const browserToken = tokenOrNull(input.browserToken);
    if (!browserToken || !codePattern.test(code)) throw refused;
    const at = now();
    const live = await store.findLiveCode(
      { purpose, emailKey: emailKeyOf(email), browserHash: hashToken(browserToken) },
      at,
    );
    if (!live) throw refused;
    if (!(await store.registerCodeAttempt(live.id, codes.maxAttempts, at))) throw refused;
    if (!safeEqualHex(codeHashOf(purpose, live.id, code), live.codeHash)) throw refused;
    if (live.accountId === null || !(await store.consumeCode(live.id, at))) throw refused;
    const account = await accounts.findById(live.accountId);
    // The code proves control of this address: it opens nothing once the address is no longer the account's.
    if (!account?.active || account.email !== email) throw refused;
    return account;
  }

  /**
   * Opens a session for the account as `checked`, the read that showed the sign-in was allowed. Null, with no session left, when
   * the account was disabled or signed out everywhere since. The token leaves only after that second read.
   */
  async function openSession(checked: AccountRef): Promise<IssuedSession | null> {
    const at = now();
    const token = generateToken();
    const absoluteExpiresAt = new Date(at.getTime() + sessions.absoluteMs);
    const record: SessionRecord = {
      id: randomUUID(),
      accountId: checked.id,
      tokenHash: hashToken(token),
      epoch: checked.epoch,
      createdAt: at,
      lastSeenAt: at,
      expiresAt: new Date(at.getTime() + sessions.idleMs),
      absoluteExpiresAt,
      revokedAt: null,
    };
    await store.insertSession(record);
    const discard = () => store.revokeSession(record.id, now());
    const current = await accounts.findById(checked.id).catch(async (error: unknown) => {
      await discard();
      throw error;
    });
    if (!current?.active || current.epoch !== checked.epoch) {
      await discard();
      return null;
    }
    return { token, sessionId: record.id, expiresAt: absoluteExpiresAt, account: current };
  }

  async function authenticate(token: string | null | undefined): Promise<AuthSession | null> {
    const known = tokenOrNull(token);
    if (!known) return null;
    const session = await store.findSession(hashToken(known));
    const at = now();
    if (!session || session.revokedAt) return null;
    if (session.expiresAt <= at || session.absoluteExpiresAt <= at) return null;
    const account = await accounts.findById(session.accountId);
    if (!account?.active || account.epoch !== session.epoch) return null;
    if (at.getTime() - session.lastSeenAt.getTime() >= sessions.touchEveryMs) {
      const slid = Math.min(at.getTime() + sessions.idleMs, session.absoluteExpiresAt.getTime());
      await store.touchSession(session.id, at, new Date(slid));
    }
    return { sessionId: session.id, account, expiresAt: session.absoluteExpiresAt };
  }

  async function endAllSessions(accountId: string): Promise<number> {
    // The epoch first: it is what refuses the sessions, including one written after the sweep below.
    await accounts.bumpEpoch(accountId);
    return store.revokeSessions(accountId, now());
  }

  function requirePassword() {
    if (!password) throw new AuthError("method_disabled");
    return password;
  }

  function parseNewPassword(value: unknown, email: string): string {
    const method = requirePassword();
    if (
      typeof value !== "string" ||
      value.length < method.minLength ||
      value.length > MAX_PASSWORD_LENGTH ||
      method.check?.(value, { email }) === false
    )
      throw new AuthError("weak_password", { field: "newPassword" });
    return value;
  }

  /** One hash verification whatever the case: no account, no password, a refused account or a wrong password look alike. */
  async function checkPassword(
    email: string,
    given: string,
    isEligible: boolean,
  ): Promise<boolean> {
    const stored = await requirePassword().storage.findByEmail(email);
    const isReadable = given.length > 0 && given.length <= MAX_PASSWORD_LENGTH;
    const candidate = isReadable ? given : "-";
    const usable = isEligible && isReadable ? stored : null;
    try {
      const matches = await hasher.verify(candidate, usable ?? (await decoyHash()));
      return usable !== null && matches;
    } catch (error) {
      // A stored value that is not a hash (a marker, another format) must not answer differently from a wrong password.
      // The hasher's own words may quote the stored value: only its kind is reported.
      report(
        new Error(`a stored password hash could not be read (${(error as Error).name})`),
        "password-verify",
      );
      await hasher.verify(candidate, await decoyHash());
      return false;
    }
  }

  /** Writes the new password, ends every session and opens one for this browser. */
  async function replacePassword(accountId: string, hash: string): Promise<IssuedSession> {
    // Before the epoch moves: a sign-in that reads the new epoch must also read the new password.
    await requirePassword().storage.save(accountId, hash);
    await endAllSessions(accountId);
    const account = await accounts.findById(accountId);
    const issued = account?.active ? await openSession(account) : null;
    if (!issued) throw new AuthError("unauthenticated");
    return issued;
  }

  return {
    methods: { code: hasCode, password: password !== null },

    async requestCode(input) {
      if (!hasCode) throw new AuthError("method_disabled");
      return sendCode("sign-in", input);
    },

    async verifyCode(input) {
      if (!hasCode) throw new AuthError("method_disabled");
      const account = await redeemCode("sign-in", parseEmail(input.email), input);
      const issued = await openSession(account);
      if (!issued) throw new AuthError("invalid_code", { field: "code" });
      return issued;
    },

    async signInWithPassword(input) {
      requirePassword();
      const email = parseEmail(input.email);
      const keys = await takeAttempt("password", limits.passwordAttempts, email, input.ip);
      purgeSoon();
      // The account (and its epoch) is read before the password: see `replacePassword`.
      const account = await accounts.findByEmail(email);
      const given = typeof input.password === "string" ? input.password : "";
      const matches = await checkPassword(email, given, account?.active === true);
      if (!account || !matches) throw new AuthError("invalid_credentials");
      await store.forgetAttempts(keys);
      const issued = await openSession(account);
      if (!issued) throw new AuthError("invalid_credentials");
      return issued;
    },

    async setPassword(input) {
      const { storage } = requirePassword();
      const session = await authenticate(input.sessionToken);
      if (!session) throw new AuthError("unauthenticated");
      const { account } = session;
      const next = parseNewPassword(input.newPassword, account.email);
      if ((await storage.findByEmail(account.email)) !== null) {
        const keys = await takeAttempt(
          "password",
          limits.passwordAttempts,
          account.email,
          input.ip,
        );
        const current = typeof input.currentPassword === "string" ? input.currentPassword : "";
        if (!(await checkPassword(account.email, current, true)))
          throw new AuthError("invalid_credentials", { field: "currentPassword" });
        await store.forgetAttempts(keys);
      }
      const hash = await hasher.hash(next);
      // Hashing is slow: a session ended meanwhile (sign out everywhere) must not still change the password.
      if (!(await authenticate(input.sessionToken))) throw new AuthError("unauthenticated");
      return replacePassword(account.id, hash);
    },

    async requestPasswordReset(input) {
      requirePassword();
      return sendCode("password-reset", input);
    },

    async resetPassword(input) {
      requirePassword();
      const email = parseEmail(input.email);
      // Before the code: a refused password must not spend it.
      const next = parseNewPassword(input.newPassword, email);
      const account = await redeemCode("password-reset", email, input);
      const issued = await replacePassword(account.id, await hasher.hash(next));
      // Whoever owns the address is not locked out by the tries made before.
      await store.forgetAttempts({ action: "password", emailKey: emailKeyOf(email) });
      return issued;
    },

    authenticate,

    async signOut(token) {
      const known = tokenOrNull(token);
      if (!known) return;
      const session = await store.findSession(hashToken(known));
      if (session) await store.revokeSession(session.id, now());
    },

    endAllSessions,

    async settled() {
      while (pending.size > 0) await Promise.all(pending);
    },
  };
}
