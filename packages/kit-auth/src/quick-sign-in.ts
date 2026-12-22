// Signing in as somebody with one click, to test with several accounts. It is a way around the login, so where it exists is an
// allowlist and never "anywhere but production": a developer's own machine, or a test host that asked for it by its own name and
// has a door in front of it. Everything else, an address nobody declared included, counts as production.
import type { Auth } from "./auth.ts";
import { AuthDeclarationError, AuthError } from "./errors.ts";
import type { AuthRoutes, PeerSource } from "./http.ts";
import { AUTH_ERRORS, type ErrorBody } from "./protocol.ts";
import { QUICK_SIGN_IN_PATH, type QuickSignInPerson } from "./quick-sign-in-protocol.ts";
import type { AccountRef } from "./types.ts";

export type { QuickSignInPerson } from "./quick-sign-in-protocol.ts";

/** Names that say "this is not the real thing". One must be a whole label of the host, and not the last one. */
export const TEST_HOST_LABELS: readonly string[] = [
  "staging",
  "homolog",
  "homologacao",
  "dev",
  "test",
  "qa",
  "sandbox",
  "preview",
];

const LOCAL_NAMES = new Set(["localhost", "127.0.0.1", "[::1]"]);
const LOCAL_ADDRESS = /^(::1|(::ffff:)?127(\.\d+){3})$/i;
/** What a web server on this same machine adds when it passes a request on. */
const OWN_HEADERS = new Set([
  "x-forwarded-for",
  "x-forwarded-host",
  "x-forwarded-port",
  "x-forwarded-proto",
]);
/** Any other header of this kind was written by something standing in the middle. */
const IN_THE_MIDDLE = /^(x-|cf-|via$|forwarded$|true-client-ip$)/;

export interface QuickSignInPlace {
  /** The address people open, e.g. `https://app.example.com`. Missing or unreadable counts as production. */
  publicUrl: string | undefined;
  /**
   * Whether whoever started this process is developing on throwaway data. Say it from your launcher; the real application running
   * on somebody's machine is not development. It counts only when `publicUrl` is this machine.
   */
  isDevelopment: boolean;
  /**
   * Asks for it on a test host: the value of a variable such as `QUICK_SIGN_IN`, which must be the host name of `publicUrl`.
   * Anything else refuses to start, so a variable copied into production never turns it on.
   */
  requestedHost?: string | undefined;
  /** Test hosts whose name carries no label of `TEST_HOST_LABELS`. Write them in the code, where a review sees them. */
  testHosts?: readonly string[];
  /** Whether something asks for a code or a password before any page of the test host opens. Without it the host is refused. */
  hasAccessGate: boolean;
}

export type QuickSignInMode = "off" | "this-machine" | "test-host";

export interface QuickSignInDecision {
  mode: QuickSignInMode;
  /** Log it at every start, when there is one. */
  warning: string | null;
}

/** Where the quick sign-in exists. Call it at boot: a request for it that does not fit throws, with the fix in the message. */
export function decideQuickSignIn(place: QuickSignInPlace): QuickSignInDecision {
  const url =
    place.publicUrl && URL.canParse(place.publicUrl) ? new URL(place.publicUrl) : undefined;
  const requested = place.requestedHost?.trim().toLowerCase();
  if (!requested) {
    const isLocal = url !== undefined && LOCAL_NAMES.has(url.hostname);
    return {
      mode: isLocal && place.isDevelopment === true ? "this-machine" : "off",
      warning: null,
    };
  }
  const refuse = (fix: string) =>
    new AuthDeclarationError(`Quick sign-in: ${fix} In production leave requestedHost empty.`);
  if (!url) throw refuse("publicUrl must be the address of the test host.");
  const host = url.hostname;
  if (requested !== host)
    throw refuse(`requestedHost must be exactly the host name of publicUrl, "${host}".`);
  if (url.protocol !== "https:") throw refuse("a test host must be served over https.");
  const isNamedAsTest = host
    .split(".")
    .slice(0, -1)
    .some((label) => TEST_HOST_LABELS.includes(label));
  if (!isNamedAsTest && !place.testHosts?.includes(host))
    throw refuse(
      `"${host}" does not look like a test host. Use a name with one of these between dots (${TEST_HOST_LABELS.join(", ")}), or list it in testHosts.`,
    );
  if (place.hasAccessGate !== true)
    throw refuse("a test host needs an access code in front of every page (hasAccessGate).");
  return {
    mode: "test-host",
    warning: `Quick sign-in is on at ${host}: whoever passes the access gate signs in as anybody. Only with invented data.`,
  };
}

/**
 * Whether a request was made on this very machine. A tunnel brings strangers to the same port: the name they asked for, the address
 * they came from or the headers the tunnel adds say so. In doubt it is a stranger, who still has the normal sign-in.
 */
export function isFromThisMachine(request: Request, server: PeerSource): boolean {
  const { headers } = request;
  const host = `http://${headers.get("x-forwarded-host") ?? headers.get("host") ?? ""}`;
  const cameFrom = headers.get("x-forwarded-for")?.split(",") ?? [];
  return (
    LOCAL_ADDRESS.test(server.requestIP(request)?.address ?? "") &&
    URL.canParse(host) &&
    LOCAL_NAMES.has(new URL(host).hostname) &&
    cameFrom.every((address) => LOCAL_ADDRESS.test(address.trim())) &&
    [...headers.keys()].every((name) => OWN_HEADERS.has(name) || !IN_THE_MIDDLE.test(name))
  );
}

/** One entry made this way, for your log: never to be read as the person having signed in. */
export interface QuickSignInEntry {
  accountId: string;
  method: "quick";
  mode: Exclude<QuickSignInMode, "off">;
  /** The visitor's address, as `createAuthRoutes` finds it. */
  ip: string;
}

export interface QuickSignInOptions<
  Account extends AccountRef,
  Person extends QuickSignInPerson = QuickSignInPerson,
> {
  place: QuickSignInPlace;
  /** Who may be chosen: the active people. Every field you return reaches the browser, so return only what the screen shows. */
  people: () => Promise<readonly Person[]>;
  findAccount: (id: string) => Promise<Account | null>;
  /** Writes the entry in your log. When it fails nobody is signed in. */
  record: (entry: QuickSignInEntry) => void | Promise<void>;
  /** Default `/auth/quick-sign-in`. */
  path?: string;
  /** Why the list could not be read (the caller only got `unavailable`). */
  onError?: (error: unknown) => void;
}

export type QuickSignInHandler = (request: Request, server: PeerSource) => Promise<Response>;

export interface QuickSignInRoutes extends QuickSignInDecision {
  /** Spread into `Bun.serve({ routes })`. Empty where the quick sign-in is off. */
  routes: Record<string, { GET: QuickSignInHandler; POST: QuickSignInHandler }>;
  /** Whether this request may use what is only for who tests: for other shortcuts of yours. */
  accepts(request: Request, server: PeerSource): boolean;
}

function refusal(code: "method_disabled" | "unavailable"): Response {
  const { status, message } = AUTH_ERRORS[code];
  return Response.json({ error: { code, message } } satisfies ErrorBody, {
    status,
    headers: { "cache-control": "no-store" },
  });
}

/** `GET` lists who may be chosen and `POST { accountId }` opens the same session the normal sign-in does. */
export function createQuickSignInRoutes<
  Account extends AccountRef,
  Person extends QuickSignInPerson = QuickSignInPerson,
>(
  auth: Pick<Auth<Account>, "openSession" | "signOut">,
  http: Pick<AuthRoutes<Account>, "route" | "signedIn">,
  options: QuickSignInOptions<Account, Person>,
): QuickSignInRoutes {
  const decision = decideQuickSignIn(options.place);
  const { mode } = decision;
  if (mode === "off") return { ...decision, routes: {}, accepts: () => false };

  const accepts = (request: Request, server: PeerSource) =>
    mode === "test-host" || isFromThisMachine(request, server);

  const enter = http.route(async ({ readBody, ip }) => {
    const { accountId } = await readBody();
    if (typeof accountId !== "string" || accountId === "") throw new AuthError("invalid_request");
    const account = await options.findAccount(accountId);
    if (account?.active !== true) throw new AuthError("unauthenticated");
    const issued = await auth.openSession(account);
    try {
      await options.record({ accountId: account.id, method: "quick", mode, ip });
    } catch (error) {
      await auth.signOut(issued.token);
      throw error;
    }
    return http.signedIn(issued);
  });

  return {
    ...decision,
    accepts,
    routes: {
      [options.path ?? `/auth${QUICK_SIGN_IN_PATH}`]: {
        GET: async (request, server) => {
          if (!accepts(request, server)) return refusal("method_disabled");
          try {
            return Response.json(
              { people: await options.people() },
              { headers: { "cache-control": "no-store" } },
            );
          } catch (error) {
            options.onError?.(error);
            return refusal("unavailable");
          }
        },
        POST: async (request, server) =>
          accepts(request, server) ? enter.POST(request, server) : refusal("method_disabled"),
      },
    },
  };
}
