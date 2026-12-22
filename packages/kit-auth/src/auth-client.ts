// The browser (or native) side: no framework, `fetch` injected, one explicit state at a time.
import {
  AUTH_ERRORS,
  AUTH_PATHS,
  type AuthErrorCode,
  type AuthField,
  type CodePurpose,
  type CodeRequestView,
  type MethodsView,
  type SessionView,
} from "./protocol.ts";

export type { AuthErrorCode, AuthField, CodePurpose, MethodsView, SessionView };

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

export type AuthState =
  | { status: "unknown" }
  | { status: "signed-out" }
  /** A code was asked for and is waited for. The answer is the same whether or not the account exists. */
  | { status: "code-sent"; purpose: CodePurpose; email: string; expiresAt: number }
  | { status: "signed-in"; session: SessionView };

export type AuthAction =
  | "load"
  | "request-code"
  | "verify-code"
  | "sign-in"
  | "set-password"
  | "request-password-reset"
  | "reset-password"
  | "sign-out"
  | "sign-out-everywhere";

export interface ClientError {
  /** `network`: the server was not reached. */
  code: AuthErrorCode | "network";
  message: string;
  field?: AuthField;
  retryAfterSeconds?: number;
}

export interface AuthSnapshot {
  state: AuthState;
  /** The action still waiting for the server, if any: disable its button. */
  pending: AuthAction | null;
  /** The action whose answer made `state` what it is; null while it is the initial one. */
  changedBy: AuthAction | null;
  /** Why the latest action was refused. Cleared when the next one starts. */
  error: ClientError | null;
}

export type AuthResult = { ok: true } | { ok: false; error: ClientError };

export interface AuthClientOptions {
  /** Where the routes are mounted (default `/auth`). */
  baseUrl?: string;
  /** Default: the global `fetch`. On native, inject one that keeps cookies and sends your `Origin`. */
  fetch?: FetchLike;
  /** Default `same-origin`. */
  credentials?: RequestCredentials;
  /** When the server already told you (server rendering). */
  initialState?: AuthState;
}

export interface AuthClient {
  /** The same object until something changes (safe for `useSyncExternalStore`). */
  getSnapshot(): AuthSnapshot;
  subscribe(listener: () => void): () => void;
  /** Asks the server who is signed in. */
  load(): Promise<AuthResult>;
  /** Which ways of signing in are on; null when the server could not be asked. */
  methods(): Promise<MethodsView | null>;
  requestCode(email: string): Promise<AuthResult>;
  verifyCode(input: { email: string; code: string }): Promise<AuthResult>;
  signInWithPassword(input: { email: string; password: string }): Promise<AuthResult>;
  /** `code_required`: the account has no password yet, so go through `requestPasswordReset` and `resetPassword`. */
  setPassword(input: { currentPassword?: string; newPassword: string }): Promise<AuthResult>;
  requestPasswordReset(email: string): Promise<AuthResult>;
  resetPassword(input: { email: string; code: string; newPassword: string }): Promise<AuthResult>;
  /** Leaves the code step and goes back to where the person was. */
  cancelCode(): void;
  signOut(): Promise<AuthResult>;
  signOutEverywhere(): Promise<AuthResult>;
}

type Answer = { ok: true; data: unknown } | { ok: false; error: ClientError };

const UNAVAILABLE: ClientError = { code: "unavailable", message: AUTH_ERRORS.unavailable.message };

function errorOf(body: unknown): ClientError {
  const error = (body as { error?: ClientError } | null)?.error;
  return error && typeof error.code === "string" && Object.hasOwn(AUTH_ERRORS, error.code)
    ? error
    : UNAVAILABLE;
}

function sessionOf(data: unknown): AuthState | null {
  const session = data as SessionView | null;
  return typeof session?.account?.id === "string" ? { status: "signed-in", session } : null;
}

export function createAuthClient(options: AuthClientOptions = {}): AuthClient {
  const baseUrl = options.baseUrl ?? "/auth";
  const send = options.fetch ?? ((input: string, init?: RequestInit) => fetch(input, init));
  const listeners = new Set<() => void>();
  let snapshot: AuthSnapshot = {
    state: options.initialState ?? { status: "unknown" },
    pending: null,
    changedBy: null,
    error: null,
  };
  let beforeCode: AuthState = { status: "signed-out" };
  /** Raised by every action that may change who is signed in, so an older answer cannot undo a newer one. */
  let generation = 0;
  let inFlight: AuthAction[] = [];

  function set(patch: Partial<AuthSnapshot>): void {
    snapshot = { ...snapshot, ...patch };
    for (const listener of listeners) listener();
  }

  async function ask(path: string, body?: unknown): Promise<Answer> {
    let response: Response;
    try {
      response = await send(`${baseUrl}${path}`, {
        method: body === undefined ? "GET" : "POST",
        credentials: options.credentials ?? "same-origin",
        ...(body === undefined
          ? {}
          : { headers: { "content-type": "application/json" }, body: JSON.stringify(body) }),
      });
    } catch {
      return {
        ok: false,
        error: {
          code: "network",
          message: "Could not reach the server. Check the connection and try again.",
        },
      };
    }
    const data: unknown = await response.json().catch(() => null);
    if (!response.ok) return { ok: false, error: errorOf(data) };
    return data === null ? { ok: false, error: UNAVAILABLE } : { ok: true, data };
  }

  /** `next` turns a successful answer into the new state, or null when the answer is not what the route promises. */
  async function run(
    action: AuthAction,
    path: string,
    body: unknown,
    next: (data: unknown) => AuthState | null,
  ): Promise<AuthResult> {
    const isRead = action === "load";
    const started = isRead ? generation : ++generation;
    inFlight.push(action);
    set({ pending: action, error: null });
    const answer = await ask(path, body);
    inFlight.splice(inFlight.indexOf(action), 1);
    const pending = inFlight.at(-1) ?? null;
    const isStale = started !== generation;
    const state = answer.ok ? next(answer.data) : null;

    if (state) {
      // A change the server made stands even if a newer action started meanwhile; an old read does not.
      set(isRead && isStale ? { pending } : { pending, state, changedBy: action });
      return { ok: true };
    }
    const error = answer.ok ? UNAVAILABLE : answer.error;
    if (isStale) set({ pending });
    else if (error.code !== "unauthenticated") set({ pending, error });
    // A code step survives: the person has not finished signing in yet.
    else if (snapshot.state.status === "code-sent" && isRead) set({ pending });
    else
      set({
        pending,
        state: { status: "signed-out" },
        changedBy: action,
        error: isRead ? null : error,
      });
    return isRead && error.code === "unauthenticated" ? { ok: true } : { ok: false, error };
  }

  function codeSent(purpose: CodePurpose, email: string) {
    return (data: unknown): AuthState | null => {
      const seconds = (data as CodeRequestView | null)?.expiresInSeconds;
      if (typeof seconds !== "number") return null;
      if (snapshot.state.status !== "code-sent") beforeCode = snapshot.state;
      return {
        status: "code-sent",
        purpose,
        email: email.trim().toLowerCase(),
        expiresAt: Date.now() + seconds * 1000,
      };
    };
  }

  const signedOut = (): AuthState => ({ status: "signed-out" });

  return {
    getSnapshot: () => snapshot,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    load: () => run("load", AUTH_PATHS.session, undefined, sessionOf),
    async methods() {
      const answer = await ask(AUTH_PATHS.methods);
      return answer.ok ? (answer.data as MethodsView) : null;
    },
    requestCode: (email) =>
      run("request-code", AUTH_PATHS.requestCode, { email }, codeSent("sign-in", email)),
    verifyCode: (input) => run("verify-code", AUTH_PATHS.verifyCode, input, sessionOf),
    signInWithPassword: (input) => run("sign-in", AUTH_PATHS.signInWithPassword, input, sessionOf),
    setPassword: (input) => run("set-password", AUTH_PATHS.setPassword, input, sessionOf),
    requestPasswordReset: (email) =>
      run(
        "request-password-reset",
        AUTH_PATHS.requestPasswordReset,
        { email },
        codeSent("password-reset", email),
      ),
    resetPassword: (input) => run("reset-password", AUTH_PATHS.resetPassword, input, sessionOf),
    cancelCode() {
      if (snapshot.state.status !== "code-sent") return;
      generation += 1;
      set({ state: beforeCode, changedBy: null, error: null });
    },
    signOut: () => run("sign-out", AUTH_PATHS.signOut, {}, signedOut),
    signOutEverywhere: () =>
      run("sign-out-everywhere", AUTH_PATHS.signOutEverywhere, {}, signedOut),
  };
}
