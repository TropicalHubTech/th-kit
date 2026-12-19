/**
 * Every sentence the core writes comes from a locale: the core itself has no
 * language. `ptBR` (subpath `@tropicalhub/audit-core/locale/pt-br`) is the
 * default of the adapters.
 */
export type AuditLocale = {
  /** Word shown for an empty value (`undefined`, `null` or an empty string). */
  emptyValue: string;
  /** Word shown for `true`. */
  yesValue: string;
  /** Word shown for `false`. */
  noValue: string;
  /** Word shown for `NaN` and infinite numbers. */
  invalidNumber: string;
  /** Personal data: says only that the field was filled. */
  filledValue: string;
  /** Character that replaces the decimal point in numbers. */
  decimalSeparator: string;
  /** `base (×3)` */
  repeated: (base: string, count: number) => string;
  /** Warning that `count` events were discarded because the buffer overflowed. */
  droppedEvents: (count: number) => string;
  /** `before → after` line of an edit. */
  edit: (label: string, before: string, after: string) => string;
  /** Summary of a burst of server changes. */
  serverReturn: (entries: number, details: string, rest: number) => string;
  /** Summary of a bulk update by the user. */
  bulkUpdate: (entries: number, details: string, rest: number) => string;
  /** `line 3 (code 100234)`; `position` is `-1` when unknown. */
  line: (position: number, code: string) => string;
  /** Sentence for lines added; `where` comes from `lineAddedAfter`/`lineAddedBefore` and is empty at the end of the list. */
  linesAdded: (count: number, where: string, listed: string) => string;
  /** Place suffix for a line added after the line at `position`. */
  lineAddedAfter: (position: number) => string;
  /** Place suffix for lines added before the line at `position`. */
  lineAddedBefore: (position: number) => string;
  /** Sentence for lines removed (`removed` from the view, `deleted` for good); `reason` may be empty. */
  linesRemoved: (
    count: number,
    how: "removed" | "deleted",
    listed: string,
    reason: string,
  ) => string;
  /** Sentence for a whole document loaded in place of the previous one. */
  documentReplaced: (lineCount: number) => string;
};

/** Sentences used to summarize an HTTP call (shared by browser and server adapters). */
export type RequestLocale = {
  /** Text shown instead of a status code when no response arrived. */
  noResponse: string;
  /** Human text for a call cancelled or timed out (replaces the technical browser message). */
  abortedRequest: string;
  /** ` · target campos: a, b`; `target` may be empty. */
  requestFields: (target: string, keys: string[]) => string;
  /** Suffix that shows the correlation id of a call. */
  requestId: (id: string) => string;
  /** Warning for a call that took too long: method, path and time only. */
  slowRequest: (method: string, path: string, ms: number) => string;
};

/** Opening sentences of the device telemetry lines (`formatDeviceLine`, `formatBenchLine`, `formatHealthLine`); they carry no `=`. */
export type DeviceHealthLocale = {
  /** Sentence before the pairs of the device profile line. */
  device: string;
  /** Sentence before the pairs of the CPU benchmark line. */
  bench: string;
  /** Sentence before the pairs of the per-minute health line. */
  health: string;
};
