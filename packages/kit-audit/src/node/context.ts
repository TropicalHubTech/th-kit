/** Request-scoped identity, so any code running inside a request can record under the right session. */
import { AsyncLocalStorage } from "node:async_hooks";

/** Identity of the request being handled, stored for the whole async call chain. */
export type AuditRequestContext = {
  /** Session id declared by the client (validated). */
  sessionId: string;
  /** Id of the request, from the request header when valid, otherwise generated. */
  requestId: string;
  /** The request itself, kept so late recordings can resolve their transport. */
  request?: unknown;
};

const storage = new AsyncLocalStorage<AuditRequestContext>();

/** Runs `run` with `context` as the current request context and returns its result. */
export function runWithAuditContext<T>(context: AuditRequestContext, run: () => T): T {
  return storage.run(context, run);
}

/** Runs `run` outside any request, so what it does is not recorded under the one being handled. */
export function runOutsideAuditContext<T>(run: () => T): T {
  return storage.exit(run);
}

/** Returns the context of the request being handled, or `undefined` outside one. */
export function currentAuditContext(): AuditRequestContext | undefined {
  return storage.getStore();
}
