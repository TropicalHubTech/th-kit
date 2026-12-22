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

/** Names that say "this is not the real thing". One must be a whole label of the host, before its last two (`dev.br` is a domain). */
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
  /** Other addresses of this machine the pages are opened at in development, e.g. a web server on a port of its own. */
  localOrigins?: readonly string[];
  /**
   * Asks for it on a test host: the value of a variable such as `QUICK_SIGN_IN`, which must be the host name of `publicUrl`.
   * Anything else refuses to start, so a variable copied into production never turns it on.
   */
  requestedHost?: string | undefined;
  /** Test hosts whose name carries no label of `TEST_HOST_LABELS`. Write them in the code, where a review sees them. */
  testHosts?: readonly string[];
  /**
   * Whether a request already passed the access code or password of the test host. It is asked at every request, because a gate on
   * the pages alone leaves these routes open. Without it the test host is refused.
   */
  accessGate?: ((request: Request) => boolean | Promise<boolean>) | undefined;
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
  const requested = place.requestedHost?.trim().toLowerCase().replace(/\.$/, "");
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
  const host = url.hostname.replace(/\.$/, "");
  if (requested !== host)
    throw refuse(`requestedHost must be exactly the host name of publicUrl, "${host}".`);
  if (url.protocol !== "https:") throw refuse("a test host must be served over https.");
  const isNamedAsTest = host
    .split(".")
    .slice(0, -2)
    .some((label) => TEST_HOST_LABELS.includes(label));
  if (!isNamedAsTest && !place.testHosts?.includes(host))
    throw refuse(
      `"${host}" does not look like a test host. Use a name with one of these between dots (${TEST_HOST_LABELS.join(", ")}), or list it in testHosts.`,
    );
  if (typeof place.accessGate !== "function")
    throw refuse(
      "a test host needs an access code, and accessGate to say which requests passed it.",
    );
  return {
    mode: "test-host",
    warning: `Quick sign-in is on at ${host}: whoever passes the access gate signs in as anybody. Only with invented data.`,
  };
}

/** The port of an address of this machine, null for any other address. */
function localPortOf(address: string): string | null {
  const url = URL.canParse(address) ? new URL(address) : null;
  return url && LOCAL_NAMES.has(url.hostname)
    ? url.port || (url.protocol === "https:" ? "443" : "80")
    : null;
}

/**
 * Whether a request was made on this very machine, to one of `origins`. A tunnel brings strangers to the same port: the name they
 * asked for, the address they came from or the headers the tunnel adds say so. In doubt it is a stranger, who still has the normal
 * sign-in. A bare TCP tunnel leaves no mark at all: never open one to a process where the quick sign-in is on.
 */
export function isFromThisMachine(
  request: Request,
  server: PeerSource,
  origins: readonly string[],
): boolean {
  const { headers } = request;
  // Both have to be local: a page of somebody else's can write the forwarded one, never `Host`.
  const reached = localPortOf(`http://${headers.get("host") ?? ""}`);
  const asked = localPortOf(
    `http://${headers.get("x-forwarded-host") ?? headers.get("host") ?? ""}`,
  );
  const cameFrom = headers.get("x-forwarded-for")?.split(",") ?? [];
  return (
    LOCAL_ADDRESS.test(server.requestIP(request)?.address ?? "") &&
    reached !== null &&
    asked !== null &&
    origins.some((origin) => localPortOf(origin) === asked) &&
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
  /** Default `/quick-sign-in` under the mount point of `http`. */
  path?: string;
  /** Why the list or the access gate failed (the caller only got `unavailable`). */
  onError?: (error: unknown) => void;
}

export type QuickSignInHandler = (request: Request, server: PeerSource) => Promise<Response>;

export interface QuickSignInRoutes extends QuickSignInDecision {
  /** Spread into `Bun.serve({ routes })`. Empty where the quick sign-in is off. */
  routes: Record<string, { GET: QuickSignInHandler; POST: QuickSignInHandler }>;
  /** Whether this request may use what is only for who tests: for other shortcuts of yours. */
  accepts(request: Request, server: PeerSource): Promise<boolean>;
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
  http: Pick<AuthRoutes<Account>, "basePath" | "route" | "signedIn">,
  options: QuickSignInOptions<Account, Person>,
): QuickSignInRoutes {
  const decision = decideQuickSignIn(options.place);
  const { mode } = decision;
  if (mode === "off") return { ...decision, routes: {}, accepts: async () => false };

  const { publicUrl, localOrigins = [], accessGate } = options.place;
  const origins = [publicUrl ?? "", ...localOrigins];
  const accepts = async (request: Request, server: PeerSource) =>
    mode === "test-host"
      ? (await accessGate?.(request)) === true
      : isFromThisMachine(request, server, origins);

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
      [options.path ?? `${http.basePath}${QUICK_SIGN_IN_PATH}`]: {
        GET: async (request, server) => {
          try {
            if (!(await accepts(request, server))) return refusal("method_disabled");
            return Response.json(
              { people: await options.people() },
              { headers: { "cache-control": "no-store" } },
            );
          } catch (error) {
            options.onError?.(error);
            return refusal("unavailable");
          }
        },
        POST: async (request, server) => {
          try {
            if (!(await accepts(request, server))) return refusal("method_disabled");
          } catch (error) {
            options.onError?.(error);
            return refusal("unavailable");
          }
          return enter.POST(request, server);
        },
      },
    },
  };
}
