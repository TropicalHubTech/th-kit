// A client for UI tests: the real state machine over a server that lives in the test.
import { type AuthClient, type AuthState, createAuthClient } from "./auth-client.ts";
import { AUTH_ERRORS, AUTH_PATHS, type AuthErrorCode, type AuthField } from "./protocol.ts";

export interface FakeAuthClient extends AuthClient {
  /** What reached the fake server, in order. */
  calls: { path: string; body: unknown }[];
  /** The next request is refused with this code. */
  failNext(code: AuthErrorCode, field?: AuthField): void;
}

export interface FakeAuthOptions {
  /** Start signed in as this address. */
  signedInAs?: string;
  /** The code the fake accepts (default `12345678`). */
  code?: string;
  initialState?: AuthState;
  /** `false` for an account that never chose a password: `setPassword` answers `code_required`, as the server does. */
  hasPassword?: boolean;
}

export function createFakeAuthClient(options: FakeAuthOptions = {}): FakeAuthClient {
  const code = options.code ?? "12345678";
  const calls: FakeAuthClient["calls"] = [];
  let email = options.signedInAs ?? null;
  let hasPassword = options.hasPassword ?? true;
  let failure: { code: AuthErrorCode; field?: AuthField } | null = null;

  const refuse = (refusal: { code: AuthErrorCode; field?: AuthField }): Response => {
    const { status, message } = AUTH_ERRORS[refusal.code];
    return Response.json({ error: { ...refusal, message } }, { status });
  };
  const session = () => ({
    account: { id: "fake-account", email },
    expiresAt: "2999-01-01T00:00:00.000Z",
  });

  const client = createAuthClient({
    baseUrl: "",
    ...(options.initialState
      ? { initialState: options.initialState }
      : options.signedInAs
        ? {
            initialState: {
              status: "signed-in",
              session: {
                account: { id: "fake-account", email: options.signedInAs },
                expiresAt: "2999-01-01T00:00:00.000Z",
              },
            },
          }
        : {}),
    async fetch(path, init) {
      const body = typeof init?.body === "string" ? JSON.parse(init.body) : undefined;
      calls.push({ path, body });
      if (failure) {
        const refusal = failure;
        failure = null;
        return refuse(refusal);
      }
      switch (path) {
        case AUTH_PATHS.methods:
          return Response.json({ code: true, password: true });
        case AUTH_PATHS.session:
          return email ? Response.json(session()) : refuse({ code: "unauthenticated" });
        case AUTH_PATHS.requestCode:
        case AUTH_PATHS.requestPasswordReset:
          return Response.json({ expiresInSeconds: 600 });
        case AUTH_PATHS.verifyCode:
        case AUTH_PATHS.resetPassword:
          if (body.code !== code) return refuse({ code: "invalid_code", field: "code" });
          email = body.email;
          hasPassword ||= path === AUTH_PATHS.resetPassword;
          return Response.json(session());
        case AUTH_PATHS.signInWithPassword:
          email = body.email;
          return Response.json(session());
        case AUTH_PATHS.setPassword:
          if (!email) return refuse({ code: "unauthenticated" });
          if (!hasPassword) return refuse({ code: "code_required" });
          if (!body.currentPassword)
            return refuse({ code: "invalid_credentials", field: "currentPassword" });
          return Response.json(session());
        default:
          email = null;
          return Response.json({ ok: true });
      }
    },
  });

  return Object.assign(client, {
    calls,
    failNext(next: AuthErrorCode, field?: AuthField) {
      failure = { code: next, ...(field ? { field } : {}) };
    },
  });
}
