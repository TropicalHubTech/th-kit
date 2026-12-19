/**
 * Solid wiring of the audit: one session per open object (and per opening of
 * the screen). Reopening opens another session and never erases the previous
 * one. The sending loop lives in `audit-core` (outside Solid, tested with a
 * fake clock); here the recorder is only tied to the open object and torn
 * down on exit.
 *
 * Browser only: the server renders the page with nobody's session.
 */
import {
  createEffect,
  createMemo,
  createSignal,
  on,
  onCleanup,
  untrack,
  type Accessor,
} from "solid-js";
import {
  createMutationAuditor,
  installMutationAuditor,
  resolveTextSanitizer,
  type AuditTransport,
  type MutationAuditorOptions,
} from "../core/index.ts";
import { ptBR } from "../core/locale/pt-br.ts";
import {
  startBrowserAudit,
  type BrowserAudit,
  type BrowserAuditOptions,
} from "../browser/index.ts";

/** Options of `createAudit`: the browser audit options (minus the ones Solid supplies) plus reactive accessors. */
export type CreateAuditOptions = Omit<
  BrowserAuditOptions,
  "transport" | "userId" | "userName" | "subject" | "sessionId"
> & {
  /** Called with the running audit each time a session starts (so `span`, `device.*` and `record` are usable outside the provider). Never throws into the page. */
  onReady?: (audit: BrowserAudit) => void;
  /** Id of the open object; an empty id audits nothing. A change closes the session and opens another. */
  objectId: Accessor<string>;
  /** Id of the current user, read at each batch without restarting the session; declared by the screen and never verified. */
  userId: Accessor<string>;
  /** Display name of the user, read at each batch. Optional; only valid outside production (the destination ignores it there). */
  userName?: Accessor<string>;
  /** Returns the transport that delivers the batches of the given object. */
  transport: (objectId: string) => AuditTransport;
  /** Returns a phrase about the open object, written on the first line. Default: none. */
  subject?: (objectId: string) => string;
  /** Text of "document loaded" when the document arrives; empty until then. Default: nothing is written. */
  documentSummary?: Accessor<string>;
  /** Domain configuration of the mutation auditor (field labels, redacted scopes and fields, names of the line fields). The value before and after is recorded, cut at 40 characters; a field in a redacted scope or list is only `filled` or `empty`. Default: none. */
  mutations?: Pick<
    MutationAuditorOptions,
    | "fieldLabels"
    | "derivedField"
    | "redactedScopes"
    | "redactedFields"
    | "burstQuietMs"
    | "lineFields"
  >;
};

/**
 * Starts a browser audit session for each open object and records field changes; torn down on cleanup.
 * Returns an accessor of the running audit (`undefined` while no session is open); `onReady` gets the same instance.
 *
 * @example
 * ```ts
 * createAudit({
 *   objectId: () => params.id,
 *   userId: () => user().id,
 *   version: '1.0.0',
 *   transport: (id) => createHttpTransport({ url: `/api/audit/${id}` })
 * })
 * ```
 */
export function createAudit(options: CreateAuditOptions): Accessor<BrowserAudit | undefined> {
  const [current, setCurrent] = createSignal<BrowserAudit>();
  /** Memo: only a change of object restarts the session, not every URL change. */
  const objectId = createMemo(() => options.objectId());
  const documentSummary = createMemo(() => options.documentSummary?.() ?? "");

  createEffect(
    on(objectId, (id) => {
      if (!id || typeof window === "undefined") return;

      const {
        objectId: _objectId,
        userId,
        userName,
        transport,
        subject,
        documentSummary: _summary,
        onReady,
        mutations,
        ...rest
      } = options;
      const audit = startBrowserAudit({
        ...rest,
        // Read at the time of each batch, without restarting the session.
        userId: () => untrack(userId),
        ...(userName ? { userName: () => untrack(userName) } : {}),
        transport: transport(id),
        ...(subject ? { subject: subject(id) } : {}),
      });

      setCurrent(audit);
      try {
        onReady?.(audit);
      } catch {
        // The host's callback never breaks the audit.
      }

      const mutationAuditor = createMutationAuditor({
        record: audit.record,
        locale: options.locale ?? ptBR,
        untrack,
        sanitizeText: resolveTextSanitizer(options.sanitizeText),
        ...mutations,
      });
      audit.recorder.onBeforeFlush(mutationAuditor.flushAll);
      const uninstallMutations = installMutationAuditor(mutationAuditor);

      // The document arrives after the boot; each new document opens a line.
      createEffect(
        on(documentSummary, (summary) => {
          if (summary) audit.record("open", summary);
        }),
      );

      onCleanup(() => {
        audit.stop();
        uninstallMutations();
        setCurrent((previous) => (previous === audit ? undefined : previous));
      });
    }),
  );
  return current;
}
