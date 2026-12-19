/**
 * Context for the running audit, so any component below the provider can reach `audit.span`,
 * `audit.device.*` and `audit.record` without prop drilling. Plain `.ts` (no JSX) like the rest of the package.
 */
import { createComponent, splitProps, useContext, type Accessor, type JSX } from "solid-js";
import type { BrowserAudit } from "../browser/index.ts";
import { AuditContext } from "./audit-context.ts";
import { createAudit, type CreateAuditOptions } from "./create-audit.ts";

/** Props of `AuditProvider`: the `createAudit` options plus the children. */
export type AuditProviderProps = CreateAuditOptions & { children: JSX.Element };

/** Starts the audit (see `createAudit`) and exposes it to the children through `useAudit`. */
export function AuditProvider(props: AuditProviderProps): JSX.Element {
  // `splitProps` keeps `children` lazy: it must be read inside the provider, not here.
  const [, options] = splitProps(props, ["children"]);
  const audit = createAudit(options);
  return createComponent(AuditContext.Provider, {
    value: audit,
    get children() {
      return props.children;
    },
  });
}

const NO_AUDIT: Accessor<BrowserAudit | undefined> = () => undefined;
let warnedOutsideProvider = false;

/**
 * Accessor of the running audit; `undefined` while no session is open (no object, or on the server).
 * Outside an `AuditProvider` it never throws (an audit must not take the screen down): it warns once
 * in the console and returns an accessor that always reads `undefined`.
 */
export function useAudit(): Accessor<BrowserAudit | undefined> {
  const audit = useContext(AuditContext);
  if (audit) return audit;
  if (!warnedOutsideProvider) {
    warnedOutsideProvider = true;
    console.warn(
      "[th-audit] useAudit() was called outside <AuditProvider>; the audit stays off here (or use the accessor returned by createAudit).",
    );
  }
  return NO_AUDIT;
}
