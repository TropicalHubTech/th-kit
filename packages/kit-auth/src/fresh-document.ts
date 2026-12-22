// Whose page this is. Screens, caches and requests kept in memory belong to whoever was signed in when the document opened, so
// when the person changes the only safe way on is a new document: navigating inside the same one mixes two people, and an answer
// meant for the first can leave the second on a screen that never finishes loading.
import type { AuthClient, AuthSnapshot } from "./auth-client.ts";

let isLeaving = false;

/**
 * Opens `path` as a new document, in place of the current one. Only an address of this same origin is followed; any other (a `next`
 * somebody else wrote, a `javascript:` address) opens `/`.
 */
export function openFreshDocument(path: string): void {
  const { location } = window;
  const parsed = URL.canParse(path, location.href) ? new URL(path, location.href) : null;
  // The protocol too: outside http every origin reads "null", that of a `javascript:` address included.
  const isOwn = parsed?.origin === location.origin && parsed.protocol === location.protocol;
  const target = isOwn ? parsed.href : "/";
  isLeaving = true;
  // The browser may bring this document back from its cache: by then it is no longer leaving.
  window.addEventListener("pagehide", () => (isLeaving = false), { once: true });
  location.replace(target);
  // An address that differs only after the `#` moves inside the same document.
  if (target.includes("#") && target.split("#")[0] === location.href.split("#")[0])
    location.reload();
}

/**
 * Whether a new document is already on its way. A request of the old one may still come back refused because its session is gone:
 * ask this before treating the refusal as a session that ended.
 */
export const isLeavingDocument = (): boolean => isLeaving;

export interface PersonChangeOptions {
  /** Where whoever just signed in goes. */
  signedIn: string | (() => string);
  /** Where whoever signed out goes. */
  signedOut: string;
  /** Where to go when the session ended by itself (default `signedOut`). */
  sessionEnded?: string;
  /** Default `openFreshDocument`. */
  open?: (path: string) => void;
}

const SIGN_OUTS: readonly AuthSnapshot["changedBy"][] = ["sign-out", "sign-out-everywhere"];

/** The account of a snapshot, null when nobody is signed in, undefined when the state does not say. */
function personOf({ state }: AuthSnapshot): string | null | undefined {
  if (state.status === "signed-in") return state.session.account.id;
  return state.status === "signed-out" ? null : undefined;
}

/**
 * Opens a new document whenever the person of `client` changes, whatever changed it: any way of signing in, signing out or a session
 * that ended. It knows what `client` knows: call `client.load()` when the page comes back into view, or when a request of yours
 * answers 401, to notice another tab or an ended session. Call this once per document; the answer stops it.
 */
export function openFreshOnPersonChange(
  client: Pick<AuthClient, "getSnapshot" | "subscribe">,
  options: PersonChangeOptions,
): () => void {
  const open = options.open ?? openFreshDocument;
  let person = personOf(client.getSnapshot());
  return client.subscribe(() => {
    const snapshot = client.getSnapshot();
    const { changedBy } = snapshot;
    const next = personOf(snapshot);
    if (next === undefined || next === person) return;
    const isSignOut = SIGN_OUTS.includes(changedBy);
    // The first answer about who is signed in is who this document was opened for, unless somebody signed in or out meanwhile.
    const isFirstAnswer =
      person === undefined && (next === null ? !isSignOut : changedBy === "load");
    person = next;
    if (isFirstAnswer) return;
    const { signedIn, signedOut, sessionEnded = signedOut } = options;
    if (next === null) open(isSignOut ? signedOut : sessionEnded);
    else open(typeof signedIn === "string" ? signedIn : signedIn());
  });
}
