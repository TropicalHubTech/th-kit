/**
 * What a document store tells the audit: each change in a form, with the
 * value from before and the one after, and where it came from.
 *
 * - **From the user** (`source` absent or `local`): becomes an edit, and
 *   typing in the same field becomes one line (`edit-coalescer.ts`).
 * - **From the server** (`source: 'remote'`): the return of a calculation or
 *   a re-read. One recalculation fires dozens of row updates; here they
 *   become **one** summary, or the record fills with what the screen knows.
 *
 * Domain knowledge (field names, derived fields, personal-data scopes) is
 * configuration. The reactive framework's `untrack` is injected (identity by
 * default), so the core stays framework-free.
 */
import { createBurst } from "./burst.ts";
import { clipAuditText, type AuditKind } from "./event.ts";
import { createEditCoalescer } from "./edit-coalescer.ts";
import { describeLine, diffFields, type FieldChange, type LineFields } from "./field-diff.ts";
import type { AuditLocale } from "./locale.ts";
import { resolveTextSanitizer, type SanitizeTextOption } from "./redact.ts";
import { resolveTimers, type AuditTimers } from "./timers.ts";

/** Where a change came from: the user (`local`) or the server (`remote`). */
export type MutationSource = "local" | "remote";

/** Options of `createMutationAuditor`; timers may be overridden (see `AuditTimers`). */
export type MutationAuditorOptions = Partial<AuditTimers> & {
  /** Receives every event the auditor produces (usually the recorder's `record`). */
  record: (kind: AuditKind, text: string, at?: number) => void;
  /** Words used to write every sentence. */
  locale: AuditLocale;
  /** Human names of fields; unknown fields appear by key. */
  fieldLabels?: Readonly<Record<string, string>>;
  /** Fields the screen recalculates by itself (skipped on item updates). */
  derivedField?: RegExp;
  /** Scopes that hold personal data: the record says "filled", never the value. Default: none. */
  redactedScopes?: ReadonlySet<string>;
  /** Fields (by key, in any scope) that hold personal data: "filled"/"empty" only. Default: none. */
  redactedFields?: Iterable<string>;
  /** Redacts every value before it is cut (same hook as the recorder's). Default: the default redactor (e-mail, CPF, CNPJ, phone); `false` turns it off. */
  sanitizeText?: SanitizeTextOption;
  /** Names of the item fields the audit reads (e.g. `{ code: 'sku' }`). Default: `code`. */
  lineFields?: LineFields;
  /** Wraps every read of store state (e.g. Solid's `untrack`). Default: identity. */
  untrack?: <T>(read: () => T) => T;
  /** Silence that closes a summary of a server return, in milliseconds. Default: 800. */
  burstQuietMs?: number;
};

const DEFAULT_BURST_QUIET_MS = 800;
const MAX_LISTED_LINES = 4;
const MAX_OPEN_EDITS = 40;

/** How lines left the document: `removed` from the view, `deleted` for good. */
export type RemovalMode = "removed" | "deleted";

/** Deprecated spellings of `RemovalMode`, still accepted and normalized (a dev-only warning names the new value). */
export type DeprecatedRemovalMode = "removida" | "excluida" | "excluída";

const DEPRECATED_REMOVAL_MODES: ReadonlyMap<string, RemovalMode> = new Map([
  ["removida", "removed"],
  ["excluida", "deleted"],
  ["excluída", "deleted"],
]);
const warnedRemovalModes = new Set<string>();

function isDevelopment(): boolean {
  try {
    const host = globalThis as { process?: { env?: { NODE_ENV?: string } } };
    return host.process?.env?.NODE_ENV !== "production";
  } catch {
    return false;
  }
}

/** Maps a deprecated `how` to the current value; warns once per value, only outside production. */
export function normalizeRemovalMode(how: RemovalMode | DeprecatedRemovalMode): RemovalMode {
  const mapped = DEPRECATED_REMOVAL_MODES.get(how);
  if (!mapped) return how === "deleted" ? "deleted" : "removed";
  if (isDevelopment() && !warnedRemovalModes.has(how)) {
    warnedRemovalModes.add(how);
    (globalThis as { console?: { warn: (message: string) => void } }).console?.warn(
      `[th-audit] linesRemoved: "${how}" is deprecated, use "${mapped}".`,
    );
  }
  return mapped;
}

type Line = { [field: string]: unknown };
type Row = Line & { id: string };
type IndexedLine = { item: Line; index: number };

/**
 * Creates the auditor that turns document store changes into audit events:
 * edits by the user, summaries of server returns and line additions/removals.
 *
 * @example
 * const auditor = createMutationAuditor({ record: recorder.record, locale: ptBR })
 * auditor.fieldsUpdate('Header', { note: 'a' }, { note: 'b' })
 * auditor.flushAll()
 */
export function createMutationAuditor(options: MutationAuditorOptions) {
  const timers = resolveTimers(options);
  const { locale } = options;
  const untrack = options.untrack ?? (<T>(read: () => T): T => read());
  const redactedScopes = options.redactedScopes ?? new Set<string>();
  const redactedFields = new Set(options.redactedFields ?? []);
  const sanitize = resolveTextSanitizer(options.sanitizeText);

  const coalescer = createEditCoalescer({
    emit: (text, at) => options.record("edit", text, at),
    locale,
    ...timers,
  });

  const burstBase = {
    record: options.record,
    quietMs: options.burstQuietMs ?? DEFAULT_BURST_QUIET_MS,
    ...timers,
  };
  const remoteBurst = createBurst({
    ...burstBase,
    kind: "remote",
    describe: locale.serverReturn,
  });
  const bulkBurst = createBurst({
    ...burstBase,
    kind: "edit",
    describe: locale.bulkUpdate,
  });

  function noteChanges(
    scope: string,
    idPrefix: string,
    changes: FieldChange[],
    source: MutationSource,
  ): void {
    if (changes.length === 0) return;
    if (source === "remote") {
      remoteBurst.add(scope, changes);
      return;
    }
    // A spreadsheet import edits hundreds of lines in one tick: past this many
    // open edits it stops being typing and becomes one bulk summary.
    if (coalescer.pending >= MAX_OPEN_EDITS) {
      bulkBurst.add(scope, changes);
      return;
    }
    const at = timers.now();
    for (const change of changes) {
      coalescer.note(
        `${idPrefix}:${change.key}`,
        `${scope} ${change.label}`,
        change.before,
        change.after,
        at,
      );
    }
  }

  function describeLines(lines: IndexedLine[]): string {
    const shown = lines
      .slice(0, MAX_LISTED_LINES)
      .map(({ item, index }) => describeLine(item, index, locale, sanitize, options.lineFields));
    const rest = lines.length - shown.length;
    return rest > 0 ? `${shown.join(", ")} (+${rest})` : shown.join(", ");
  }

  function kindOf(source: MutationSource): AuditKind {
    return source === "remote" ? "remote" : "edit";
  }

  function recordAdded(lines: IndexedLine[], where: string, source: MutationSource): void {
    if (lines.length === 0) return;
    options.record(kindOf(source), locale.linesAdded(lines.length, where, describeLines(lines)));
  }

  function recordRemoved(
    lines: IndexedLine[],
    how: RemovalMode,
    source: MutationSource,
    reason?: string,
  ): void {
    if (lines.length === 0) return;
    options.record(
      kindOf(source),
      locale.linesRemoved(
        lines.length,
        how,
        describeLines(lines),
        reason ? clipAuditText(reason, 40, sanitize) : "",
      ),
    );
  }

  // Every method reads store state: `untrack` keeps a caller's effect from
  // subscribing to the fields the auditor looks at.
  return {
    /** Records a change to one line of the document; `index` is its zero-based position and `patch` the new values. */
    itemUpdate(args: {
      item: Row;
      index: number;
      patch: object;
      /** Origin of the change. Default: `local`. */
      source?: MutationSource;
      /** Keys of this item that hold personal data (added to `redactedFields`). */
      redactFields?: readonly string[];
    }): void {
      untrack(() => {
        const changes = diffFields(args.item, args.patch, {
          locale,
          fieldLabels: options.fieldLabels,
          derivedField: options.derivedField,
          skipDerived: true,
          redactKeys: args.redactFields
            ? new Set([...redactedFields, ...args.redactFields])
            : redactedFields,
          sanitize,
        });
        noteChanges(
          describeLine(args.item, args.index, locale, sanitize, options.lineFields),
          `item:${args.item.id}`,
          changes,
          args.source ?? "local",
        );
      });
    },

    /** Records a change to the fields of a scope (e.g. a form section); `before` is the object as it was and `source` defaults to `local`. */
    fieldsUpdate(
      scope: string,
      before: object,
      patch: object,
      source: MutationSource = "local",
    ): void {
      untrack(() =>
        noteChanges(
          scope,
          `field:${scope}`,
          diffFields(before, patch, {
            locale,
            fieldLabels: options.fieldLabels,
            redact: redactedScopes.has(scope),
            redactKeys: redactedFields,
            sanitize,
          }),
          source,
        ),
      );
    },

    /** Lines appended at the end of `existing` (the lines before the change). */
    linesAppended(
      items: readonly Line[],
      existing: readonly unknown[],
      source: MutationSource = "local",
    ): void {
      untrack(() => {
        const first = existing.length;
        recordAdded(
          items.map((item, offset) => ({ item, index: first + offset })),
          "",
          source,
        );
      });
    },

    /** One line put after `afterId`, or at the end when that id is absent. */
    lineInsertedAfter(
      afterId: string,
      item: Line,
      existing: readonly Row[],
      source: MutationSource = "local",
    ): void {
      untrack(() => {
        const after = existing.findIndex((row) => row.id === afterId);
        recordAdded(
          [{ item, index: after < 0 ? existing.length : after + 1 }],
          after < 0 ? "" : locale.lineAddedAfter(after + 1),
          source,
        );
      });
    },

    /** Lines put before `targetId`, or at the end when that id is absent. */
    linesInsertedBefore(
      targetId: string,
      items: readonly Line[],
      existing: readonly Row[],
      source: MutationSource = "local",
    ): void {
      untrack(() => {
        const before = existing.findIndex((row) => row.id === targetId);
        const first = before < 0 ? existing.length : before;
        recordAdded(
          items.map((item, offset) => ({ item, index: first + offset })),
          before < 0 ? "" : locale.lineAddedBefore(before + 1),
          source,
        );
      });
    },

    /** The line `itemId` is about to be removed from `existing`; unknown ids are ignored. */
    lineRemoved(itemId: string, existing: readonly Row[], source: MutationSource = "local"): void {
      untrack(() => {
        const index = existing.findIndex((row) => row.id === itemId);
        const item = existing[index];
        if (item) recordRemoved([{ item, index }], "removed", source);
      });
    },

    /** Records several lines removed (`removed` from the view, `deleted` for good; the old `removida`/`excluida` still work but are deprecated), with an optional reason that is redacted and cut at 40 characters. */
    linesRemoved(
      lines: IndexedLine[],
      how: RemovalMode | DeprecatedRemovalMode,
      source: MutationSource = "local",
      reason?: string,
    ): void {
      const mode = normalizeRemovalMode(how);
      untrack(() => recordRemoved(lines, mode, source, reason));
    },

    /** Records that a whole document was loaded in place of the previous one; only the line count is kept. */
    documentReplaced(lineCount: number, source: MutationSource = "local"): void {
      options.record(kindOf(source), locale.documentReplaced(lineCount));
    },

    /** Closes what is pending (typing, server return) before the batch. */
    flushAll(): void {
      coalescer.flushAll();
      remoteBurst.flush();
      bulkBurst.flush();
    },
  };
}

/** The object returned by `createMutationAuditor`. */
export type MutationAuditor = ReturnType<typeof createMutationAuditor>;

let installed: MutationAuditor | null = null;

/** Connects the auditor to the store calls; returns who disconnects it. */
export function installMutationAuditor(auditor: MutationAuditor): () => void {
  installed = auditor;
  return () => {
    if (installed === auditor) installed = null;
  };
}

/** The auditor installed by `installMutationAuditor`, or `null` when none is. */
export function activeMutationAuditor(): MutationAuditor | null {
  return installed;
}
