"use client";
/**
 * React wiring of the audit: one browser session per mounted provider
 * (restarted when `restartKey` changes), torn down on unmount. The audit
 * never throws into the tree: outside a provider the hook is a no-op.
 *
 * Plain `createElement` (no JSX) so the package builds without a JSX setup.
 * Browser only: on the server (no `window`) nothing starts.
 */
import {
  createContext,
  createElement,
  useContext,
  useEffect,
  useMemo,
  useRef,
  type ReactNode,
} from "react";
import type { AuditKind } from "../core/index.ts";
import {
  startBrowserAudit,
  type BrowserAudit,
  type BrowserAuditOptions,
} from "../browser/index.ts";

/** Props of `AuditProvider`. */
export type AuditProviderProps = {
  /** Options of the browser audit; read when the session starts. */
  options: BrowserAuditOptions;
  /** A new value closes the session and opens another (e.g. the open object id). Default: never restarts. */
  restartKey?: string | number;
  /** Starts nothing while `false` (e.g. before the user is known). Default `true`. */
  enabled?: boolean;
  /** Replaces `startBrowserAudit` (tests, custom wiring). Default: `startBrowserAudit`. */
  start?: (options: BrowserAuditOptions) => BrowserAudit;
  /** The tree that can use `useAudit`. */
  children?: ReactNode;
};

/** What `useAudit` returns. */
export type UseAudit = {
  /** `undefined` until the session starts (and outside a provider). */
  sessionId: string | undefined;
  /** Records a line; a no-op when there is no active session. */
  record: (kind: AuditKind, text: string) => void;
};

type AuditContextValue = { current: BrowserAudit | undefined };

const AuditContext = createContext<AuditContextValue | null>(null);

/**
 * React provider that starts one browser audit session while mounted and stops it on unmount.
 *
 * @example
 * ```ts
 * createElement(
 *   AuditProvider,
 *   { options: { userId: () => user.id, version: '1.0.0', transport }, restartKey: orderId },
 *   children
 * )
 * ```
 */
export function AuditProvider(props: AuditProviderProps): ReactNode {
  const { options, restartKey, enabled = true, start, children } = props;
  const holder = useMemo<AuditContextValue>(() => ({ current: undefined }), []);
  // Latest options without restarting the session on every render.
  const latest = useRef({ options, start });
  latest.current = { options, start };

  useEffect(() => {
    if (!enabled || typeof window === "undefined") return undefined;
    let audit: BrowserAudit | undefined;
    try {
      audit = (latest.current.start ?? startBrowserAudit)(latest.current.options);
    } catch {
      // Auditing never breaks the screen.
      return undefined;
    }
    holder.current = audit;
    return () => {
      holder.current = undefined;
      try {
        audit.stop();
      } catch {
        // Same rule on the way out.
      }
    };
  }, [enabled, restartKey, holder]);

  return createElement(AuditContext.Provider, { value: holder }, children);
}

/** Returns the active session id and a `record` function; both are inert outside a provider. */
export function useAudit(): UseAudit {
  const holder = useContext(AuditContext);
  return useMemo<UseAudit>(
    () => ({
      get sessionId() {
        return holder?.current?.sessionId;
      },
      record(kind, text) {
        try {
          holder?.current?.record(kind, text);
        } catch {
          // Auditing never breaks the screen.
        }
      },
    }),
    [holder],
  );
}
