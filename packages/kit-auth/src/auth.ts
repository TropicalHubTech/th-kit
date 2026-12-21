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
import { createGate, type GatePlace } from "./gate.ts";
import { networkKeys } from "./network.ts";
import { type CodePurpose, type MethodsView, normalizeEmail } from "./protocol.ts";
import type {
  AccountRef,
  AttemptAction,
  AttemptKeys,
  PasswordHasher,
  SessionRecord,
} from "./types.ts";

const MINUTE = 60_000;
const HOUR = 3_600_000;
const DAY = 86_400_000;
/** How long one change may hold an account, and how long another waits for it. */
const LEASE_MS = MINUTE;
/** Everything counted against an address, for `forgetLimits`. */
const ADDRESS_ACTIONS: readonly AttemptAction[] = [
  "sign-in-code",
  "password-reset-code",
  "password",
  "second-step",
  "code-guess",
  "password-guess",
  "code-mail",
];
const LEASE_WAIT_MS = 10_000;
/** How long a browser that signed in stays known for its address. */
const KNOWN_BROWSER_MS = 180 * DAY;
/** Longest password read: hashing cost grows with the input, and nothing legitimate is longer. */
const MAX_PASSWORD_LENGTH = 1024;
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export const argon2idHasher: PasswordHasher = {
  hash: (password) => Bun.password.hash(password, { algorithm: "argon2id" }),
  verify: (password, hash) => Bun.password.verify(password, hash),
};

/** Signed proof that a browser signed in to an address. It opens nothing: it only keeps strangers from using up its limit. */
export interface KnownBrowser {
  token: string;
  expiresAt: Date;
}

export interface IssuedSession<Account extends AccountRef = AccountRef> {
  /** Keep it apart from the session and past sign-out; send it back as `knownBrowser`. */
  knownBrowser: KnownBrowser;
  /** The secret the browser keeps. The store has only its hash. */
  token: string;
  sessionId: string;
  /** The absolute limit of the session. */
  expiresAt: Date;
  account: Account;
}

export interface AuthSession<Account extends AccountRef = AccountRef> {
  sessionId: string;
  account: Account;
  expiresAt: Date;
}

export interface CodeRequest {
  email: string;
  /** The visitor's address (see `clientAddress`); what the network limits count. */
  ip: string;
  /** The token the asking browser already holds, if any. */
  browserToken: string | null;
  /** The `knownBrowser.token` of an earlier sign-in on this browser. */
  knownBrowser?: string | null;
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
  ip: string;
  /** The `knownBrowser.token` of an earlier sign-in here: strangers' wrong codes do not use up its room. */
  knownBrowser?: string | null | undefined;
}

export interface PasswordSignIn {
  email: string;
  password: string;
  ip: string;
  /** The `knownBrowser.token` of an earlier sign-in on this browser. */
  knownBrowser?: string | null;
}

export interface PasswordChange {
  sessionToken: string;
  currentPassword?: string;
  newPassword: string;
  ip: string;
}

export interface PasswordReset extends CodeRedemption {
  newPassword: string;
}

export interface Auth<Account extends AccountRef = AccountRef> {
  readonly methods: MethodsView;
  /** Sends a sign-in code when an active account has the address; the answer is the same when none does. */
  requestCode(input: CodeRequest): Promise<CodeRequested>;
  /** Trades a sign-in code for a session, only from the browser that asked. */
  verifyCode(input: CodeRedemption): Promise<IssuedSession<Account>>;
  signInWithPassword(input: PasswordSignIn): Promise<IssuedSession<Account>>;
  /** The password rules of signing in with no session: for an application that has a second step of its own. */
  verifyPassword(input: PasswordSignIn): Promise<Account>;
  /**
   * Opens a session after your own proof (second step, single sign-on, accepted invitation). Pass the account as it was read
   * when that proof started: `unauthenticated` if it was disabled or signed out everywhere since.
   */
  openSession(account: AccountRef): Promise<IssuedSession<Account>>;
  /**
   * Changes the password of the signed-in person, who proves the current one. Ends every other session and answers a fresh
   * one. An account without a password gets `code_required`: its first one is set with a reset code.
   */
  setPassword(input: PasswordChange): Promise<IssuedSession<Account>>;
  requestPasswordReset(input: CodeRequest): Promise<CodeRequested>;
  /** Sets a new password with a reset code. Ends every other session and signs this browser in. */
  resetPassword(input: PasswordReset): Promise<IssuedSession<Account>>;
  /** The account behind a session token, or null when it no longer counts. Extends a used session. */
  authenticate(token: string | null | undefined): Promise<AuthSession<Account> | null>;
  signOut(token: string | null | undefined): Promise<void>;
  /**
   * Ends one session by its id, for a request already authenticated (`authenticate` answers the id and you no longer hold the
   * token). Never pass an id a visitor sent: whoever names it ends it.
   */
  signOutSession(sessionId: string): Promise<void>;
  /** Ends every session of the account (and every sign-in still in flight). Call it when you disable an account. */
  endAllSessions(accountId: string): Promise<number>;
  /**
   * For an operator helping someone locked out: stops counting what was asked and guessed against this address. What its
   * network and site asked stays counted.
   */
  forgetLimits(email: string): Promise<void>;
  /** Waits for the deliveries and clean-ups started so far (tests; a process shutting down). */
  settled(): Promise<void>;
}

/** Declares how people sign in. Validates the declaration now: a wrong one fails at boot with the fix in the message. */
export function defineAuth<Account extends AccountRef = AccountRef>(
  declaration: AuthDeclaration<Account>,
): Auth<Account> {
  const { codes, sessions, limits, hashing, hasCode, password } = readDeclaration(declaration);
  const { secret, store, accounts, deliverCode } = declaration;
  const now = declaration.now ?? (() => new Date());
  const hasher = password?.hasher ?? argon2idHasher;
  const inGate = createGate(hashing);
  const hashPassword = (plain: string): Promise<string> =>
    inGate(() => hasher.hash(plain), { isPriority: true });
  const codePattern = new RegExp(`^\\d{${codes.digits}}$`);
  const pending = new Set<Promise<void>>();
  const { failedGuesses } = limits;
  const longestWindowMs = Math.max(
    limits.codeRequests.windowMs,
    limits.passwordAttempts.windowMs,
    failedGuesses.windowMs,
    // Which sites asked for an address's mail is remembered for a day.
    DAY,
  );
  // One network may spend only a third of an address's budget, so it takes several to shut a new browser out.
  const budgetLimit = (budget: number, windowMs: number): RequestLimit => ({
    windowMs,
    maxPerEmailFromNetwork: Math.ceil(budget / 3),
    maxPerNetwork: Number.MAX_SAFE_INTEGER,
    maxPerSite: Number.MAX_SAFE_INTEGER,
    maxPerEmailForRepeats: Math.ceil((budget * 2) / 3),
    maxPerEmail: budget,
  });
  const codeGuessLimit = budgetLimit(failedGuesses.codes, failedGuesses.windowMs);
  const passwordGuessLimit = budgetLimit(failedGuesses.passwords, failedGuesses.windowMs);
  // One network is already bounded by the code requests' own limit; a site that asked gets only the first two thirds.
  const codeMailLimit: RequestLimit = {
    ...budgetLimit(limits.codesPerHour, HOUR),
    maxPerEmailFromNetwork: limits.codesPerHourPerNetwork,
  };
  let lastPurgeAt = 0;
  let decoy: Promise<string> | undefined;

  /** A hash nobody's password matches, so that checking an unknown account costs what checking a real one does. */
  const decoyHash = (): Promise<string> =>
    (decoy ??= hashPassword(generateToken()).catch((error: unknown) => {
      decoy = undefined;
      throw error;
    }));
  if (password) void decoyHash().catch(() => {});

  type During = "delivery" | "purge" | "password-verify" | "release";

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

  /** A directory may match more loosely than this package does: a variant it matched is not that account. */
  const isAddressOf = (account: AccountRef, email: string): boolean =>
    normalizeEmail(account.email) === email;

  function parseEmail(value: unknown): string {
    const email = typeof value === "string" ? normalizeEmail(value) : "";
    if (email.length > 254 || !EMAIL_PATTERN.test(email))
      throw new AuthError("invalid_email", { field: "email" });
    return email;
  }

  const emailKeyOf = (email: string): string => keyedHash(secret, "email", email);
  const codeHashOf = (purpose: CodePurpose, codeId: string, code: string): string =>
    keyedHash(secret, `code:${purpose}`, `${codeId}:${code}`);
  const tokenOrNull = (token: unknown): string | null =>
    typeof token === "string" && TOKEN_PATTERN.test(token) ? token : null;

  const knownBrowserMac = (seconds: number, emailKey: string): string =>
    keyedHash(secret, "known-browser", `${seconds}:${emailKey}`);

  function issueKnownBrowser(email: string): KnownBrowser {
    const seconds = Math.floor((now().getTime() + KNOWN_BROWSER_MS) / 1000);
    return {
      token: `${seconds}.${knownBrowserMac(seconds, emailKeyOf(email))}`,
      expiresAt: new Date(seconds * 1000),
    };
  }

  function isKnownBrowser(token: unknown, emailKey: string): boolean {
    if (typeof token !== "string") return false;
    const [seconds = "", mac = ""] = token.split(".");
    if (!/^\d{1,12}$/.test(seconds) || Number(seconds) * 1000 <= now().getTime()) return false;
    return safeEqualHex(knownBrowserMac(Number(seconds), emailKey), mac);
  }

  /** Counts the request against the limit, or refuses it. Refused requests are not counted, so a wait always ends. */
  async function takeAttempt(
    action: AttemptAction,
    limit: RequestLimit,
    email: string,
    ip: string,
    proof: { knownBrowser?: string | null | undefined; isSignedIn?: boolean },
    // How long a site counts as having asked for this address.
    repeatWindowMs = limit.windowMs,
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
    // Strangers stop at `maxPerEmail`. The person's own browser has as much again, so it cannot be crowded out.
    const isOwner = proof.isSignedIn === true || isKnownBrowser(proof.knownBrowser, keys.emailKey);
    const ownCeiling = quota.maxPerEmail * 2;
    const isAccepted = await store.takeAttempt(
      { ...keys, at },
      {
        ...quota,
        ...(isOwner ? { maxPerEmail: ownCeiling, maxPerEmailForRepeats: ownCeiling } : {}),
        since: new Date(at.getTime() - windowMs),
        repeatSince: new Date(at.getTime() - repeatWindowMs),
      },
    );
    if (!isAccepted)
      throw new AuthError("rate_limited", { retryAfterSeconds: Math.ceil(windowMs / 1000) });
    return keys;
  }

  /**
   * Takes one of the `max` places an address has for `action` in the window, or refuses. The place is its own network and
   * site, so only the address is counted.
   */
  async function takePlace(
    action: AttemptAction,
    bucket: string,
    max: number,
    windowMs: number,
  ): Promise<void> {
    const at = now();
    const key = randomUUID();
    const isAccepted = await store.takeAttempt(
      { action, emailKey: bucket, networkKey: key, siteKey: key, at },
      {
        since: new Date(at.getTime() - windowMs),
        repeatSince: new Date(at.getTime() - windowMs),
        maxPerEmailFromNetwork: max,
        maxPerNetwork: max,
        maxPerSite: max,
        maxPerEmailForRepeats: max,
        maxPerEmail: max,
      },
    );
    if (!isAccepted)
      throw new AuthError("rate_limited", { retryAfterSeconds: Math.ceil(windowMs / 1000) });
  }

  /** The person's own browser (or session) is counted apart, so strangers cannot use its room up. */
  const bucketOf = (email: string, isOwner: boolean): string =>
    isOwner ? keyedHash(secret, "own-bucket", email) : emailKeyOf(email);

  async function sendCode(purpose: CodePurpose, input: CodeRequest): Promise<CodeRequested> {
    const email = parseEmail(input.email);
    const browserToken = tokenOrNull(input.browserToken) ?? generateToken();
    const { emailKey } = await takeAttempt(
      purpose === "sign-in" ? "sign-in-code" : "password-reset-code",
      limits.codeRequests,
      email,
      input.ip,
      input,
    );
    // A site that asked that day gets only its share, or two of them would be new again every hour.
    await takeAttempt("code-mail", codeMailLimit, email, input.ip, input, DAY);
    purgeSoon();
    const account = await accounts.findByEmail(email);
    const recipient = account?.active && isAddressOf(account, email) ? account : null;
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
      accountEpoch: recipient?.epoch ?? null,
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

  const refusedCode = () => new AuthError("invalid_code", { field: "code" });

  /**
   * Checks the code and answers its account, with `spend` to use it up: once, and not after every session was ended. Every
   * failure is the same refusal.
   */
  async function checkCode(
    purpose: CodePurpose,
    email: string,
    input: CodeRedemption,
  ): Promise<{ account: Account; spend: () => Promise<void> }> {
    const refused = refusedCode();
    const code = typeof input.code === "string" ? input.code.replace(/\s/g, "") : "";
    const browserToken = tokenOrNull(input.browserToken);
    if (!browserToken || !codePattern.test(code)) throw refused;
    const at = now();
    const live = await store.findLiveCode(
      { purpose, emailKey: emailKeyOf(email), browserHash: hashToken(browserToken) },
      at,
    );
    if (!live) throw refused;
    const attempt = await store.registerCodeAttempt(live.id, codes.maxAttempts, at);
    if (attempt === null) throw refused;
    // A code's first try is never held back: knowing an address must not be enough to stop a code just mailed to its owner.
    // Later tries take from the budget, before the comparison.
    // A later try the budget refuses reads like a spent code: asking for a new one is the way on, not waiting.
    const guess =
      attempt === 1
        ? null
        : await takeAttempt("code-guess", codeGuessLimit, email, input.ip, input).catch(
            (error: unknown) => {
              if (error instanceof AuthError && error.code === "rate_limited") throw refused;
              throw error;
            },
          );
    if (!safeEqualHex(codeHashOf(purpose, live.id, code), live.codeHash)) throw refused;
    // Right code: not a failed guess, whatever happens next.
    if (guess) await store.forgetAttempts(guess);
    if (live.accountId === null) throw refused;
    const account = await accounts.findById(live.accountId);
    // The code proves control of this address: it opens nothing once the address is no longer the account's.
    if (!account?.active || !isAddressOf(account, email)) throw refused;
    // Asked before a reset or a sign out everywhere: whoever holds that code was meant to be shut out.
    if (account.epoch !== live.accountEpoch) throw refused;
    const spend = async () => {
      if (!(await store.consumeCode(live.id, now()))) throw refused;
    };
    return { account, spend };
  }

  /**
   * Opens a session for the account as `checked`, the read that showed the sign-in was allowed. Null, with no session left, when
   * the account was disabled or signed out everywhere since. The token leaves only after that second read.
   */
  async function writeSession(checked: AccountRef): Promise<IssuedSession<Account> | null> {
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
    await store.insertSession(record, sessions.maxPerAccount);
    const discard = () => store.revokeSession(record.id, now());
    const current = await accounts.findById(checked.id).catch(async (error: unknown) => {
      await discard();
      throw error;
    });
    if (!current?.active || current.epoch !== checked.epoch) {
      await discard();
      return null;
    }
    return {
      token,
      sessionId: record.id,
      expiresAt: absoluteExpiresAt,
      account: current,
      knownBrowser: issueKnownBrowser(normalizeEmail(current.email)),
    };
  }

  async function authenticate(
    token: string | null | undefined,
  ): Promise<AuthSession<Account> | null> {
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

  /**
   * Runs `work` while nothing else, in any process, is changing this account's password or ending its sessions. `assertHeld`
   * refuses when so much of the lease has passed that writing would no longer be safe.
   */
  async function withAccountLock<T>(
    accountId: string,
    work: (assertHeld: () => void) => Promise<T>,
  ): Promise<T> {
    const busy = () => new AuthError("rate_limited", { retryAfterSeconds: 5 });
    const holder = randomUUID();
    const deadline = performance.now() + LEASE_WAIT_MS;
    let takenAt: Date;
    for (let pause = 5; ; pause = Math.min(pause * 2, 200)) {
      takenAt = now();
      const until = new Date(takenAt.getTime() + LEASE_MS);
      if (await store.lockAccount({ accountId, holder, now: takenAt, until })) break;
      if (performance.now() >= deadline) throw busy();
      await Bun.sleep(pause * (1 + Math.random()));
    }
    try {
      return await work(() => {
        if (now().getTime() - takenAt.getTime() >= LEASE_MS / 2) throw busy();
      });
    } finally {
      // A failed release only delays the next change until the lease expires.
      await store.unlockAccount(accountId, holder).catch((error: unknown) => {
        report(error, "release");
      });
    }
  }

  /** Only while holding the account's lease. */
  async function bumpAndRevoke(accountId: string): Promise<number> {
    // The epoch first: it is what refuses the sessions, including one written after the sweep below.
    await accounts.bumpEpoch(accountId);
    return store.revokeSessions(accountId, now());
  }

  const endAllSessions = (accountId: string): Promise<number> =>
    withAccountLock(accountId, async () => {
      await store.voidCodes(accountId, now());
      return bumpAndRevoke(accountId);
    });

  /** The password rules of signing in, without opening a session. */
  async function checkCredentials(input: PasswordSignIn): Promise<Account> {
    requirePassword();
    const email = parseEmail(input.email);
    const keys = await takeAttempt("password", limits.passwordAttempts, email, input.ip, input);
    purgeSoon();
    // The account (and its epoch) is read before the password: see `replacePassword`.
    const account = await accounts.findByEmail(email);
    const given = typeof input.password === "string" ? input.password : "";
    const isOwner = isKnownBrowser(input.knownBrowser, emailKeyOf(email));
    const isEligible = account?.active === true && isAddressOf(account, email);
    const place = { isPriority: isOwner, site: keys.siteKey };
    const { matches, guess } = await checkPassword(email, given, isEligible, place, () =>
      takeAttempt("password-guess", passwordGuessLimit, email, input.ip, input),
    );
    if (!account || !matches) throw new AuthError("invalid_credentials");
    await store.forgetAttempts(keys);
    await store.forgetAttempts(guess);
    return account;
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

  /**
   * One hash verification whatever the case: no account, no password, a refused account or a wrong password look alike.
   * `charge` takes the try from the budget only once a place to hash is won, so a refusal for a full queue costs nothing.
   */
  async function checkPassword(
    email: string,
    given: string,
    isEligible: boolean,
    place: GatePlace,
    charge: () => Promise<AttemptKeys>,
  ): Promise<{ matches: boolean; guess: AttemptKeys }> {
    const isReadable = given.length > 0 && given.length <= MAX_PASSWORD_LENGTH;
    const candidate = isReadable ? given : "-";
    // Ready before taking a place: making it takes one too.
    const fallback = await decoyHash();
    return inGate(async () => {
      const guess = await charge();
      const stored = await requirePassword().storage.findByEmail(email);
      const usable = isEligible && isReadable ? stored : null;
      try {
        const matches = await hasher.verify(candidate, usable ?? fallback);
        return { matches: usable !== null && matches, guess };
      } catch (error) {
        // A stored value that is not a hash (a marker, another format) must not answer differently from a wrong password.
        // The hasher's own words may quote the stored value: only its kind is reported.
        report(
          new Error(`a stored password hash could not be read (${(error as Error).name})`),
          "password-verify",
        );
        await hasher.verify(candidate, fallback);
        return { matches: false, guess };
      }
    }, place);
  }

  /** Writes the new password, ends every session and opens one for this browser. Only while holding the account's lease. */
  async function replacePassword(accountId: string, hash: string): Promise<IssuedSession<Account>> {
    // Before the epoch moves: a sign-in that reads the new epoch must also read the new password.
    await requirePassword().storage.save(accountId, hash);
    await bumpAndRevoke(accountId);
    const account = await accounts.findById(accountId);
    const issued = account?.active ? await writeSession(account) : null;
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
      const { account, spend } = await checkCode("sign-in", parseEmail(input.email), input);
      await spend();
      const issued = await writeSession(account);
      if (!issued) throw new AuthError("invalid_code", { field: "code" });
      return issued;
    },

    async signInWithPassword(input) {
      const issued = await writeSession(await checkCredentials(input));
      if (!issued) throw new AuthError("invalid_credentials");
      return issued;
    },

    async verifyPassword(input) {
      const account = await checkCredentials(input);
      const email = parseEmail(input.email);
      const isOwner = isKnownBrowser(input.knownBrowser, emailKeyOf(email));
      // Counted only once the password was right: strangers cannot use these up.
      await takePlace(
        "second-step",
        bucketOf(email, isOwner),
        limits.secondStepsPerAccount,
        limits.passwordAttempts.windowMs,
      );
      return account;
    },

    async openSession(account) {
      const issued = await writeSession(account);
      if (!issued) throw new AuthError("unauthenticated");
      return issued;
    },

    async setPassword(input) {
      const { storage } = requirePassword();
      const session = await authenticate(input.sessionToken);
      if (!session) throw new AuthError("unauthenticated");
      const { account } = session;
      const email = normalizeEmail(account.email);
      const next = parseNewPassword(input.newPassword, email);
      // A first password is a new way in: a session alone (which may be stolen) cannot create it.
      if ((await storage.findByEmail(email)) === null) throw new AuthError("code_required");
      const keys = await takeAttempt("password", limits.passwordAttempts, email, input.ip, {
        isSignedIn: true,
      });
      const current = typeof input.currentPassword === "string" ? input.currentPassword : "";
      const { matches, guess } = await checkPassword(
        email,
        current,
        true,
        { isPriority: true },
        () =>
          takeAttempt("password-guess", passwordGuessLimit, email, input.ip, { isSignedIn: true }),
      );
      if (!matches) throw new AuthError("invalid_credentials", { field: "currentPassword" });
      await store.forgetAttempts(keys);
      await store.forgetAttempts(guess);
      const hash = await hashPassword(next);
      return withAccountLock(account.id, async (assertHeld) => {
        // Checked again here, where nothing can change between the check and the write: a reset or a sign out everywhere
        // made meanwhile ends the change.
        if (!(await authenticate(input.sessionToken))) throw new AuthError("unauthenticated");
        assertHeld();
        return replacePassword(account.id, hash);
      });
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
      const { account, spend } = await checkCode("password-reset", email, input);
      const hash = await hashPassword(next);
      const issued = await withAccountLock(account.id, async (assertHeld) => {
        // Spent here: ending every session while the new password was being hashed voided the code.
        await spend();
        const current = await accounts.findById(account.id);
        if (!current?.active || !isAddressOf(current, email)) throw refusedCode();
        assertHeld();
        // The other codes of the account die here, also one whose new password is being hashed: only one reset wins. A password
        // change does not do this, so one made from a stolen session never stops the owner's reset.
        await store.voidCodes(account.id, now());
        return replacePassword(account.id, hash);
      });
      // Whoever owns the address is not locked out by the tries made before.
      await store.forgetAttempts({ action: "password", emailKey: emailKeyOf(email) });
      // Guesses at the old password say nothing about the new one.
      await store.forgetAttempts({ action: "password-guess", emailKey: emailKeyOf(email) });
      return issued;
    },

    authenticate,

    async signOut(token) {
      const known = tokenOrNull(token);
      if (!known) return;
      const session = await store.findSession(hashToken(known));
      if (session) await store.revokeSession(session.id, now());
    },

    async signOutSession(sessionId) {
      if (sessionId) await store.revokeSession(sessionId, now());
    },

    endAllSessions,

    async forgetLimits(address) {
      const email = parseEmail(address);
      const forget = (action: AttemptAction, emailKey: string) =>
        store.forgetAttempts({ action, emailKey });
      await Promise.all([
        ...ADDRESS_ACTIONS.map((action) => forget(action, emailKeyOf(email))),
        // Second steps of the person's own browser are counted apart.
        forget("second-step", bucketOf(email, true)),
      ]);
    },

    async settled() {
      while (pending.size > 0) await Promise.all(pending);
    },
  };
}
