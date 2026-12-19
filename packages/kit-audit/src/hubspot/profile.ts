/**
 * Everything that used to be a product constant of the record format is
 * configuration here. The default profile is neutral; a consumer with data
 * already written passes its own title, prefix, labels and words and stays
 * readable.
 */
import { AUDIT_KINDS, type AuditKind } from "../core/index.ts";

/** The three words printed in a session header; each is one token (no whitespace). */
export type AuditHeaderWords = {
  /** Word before the user id in the session header. Default: `usuário`. */
  user: string;
  /** Word before the last event number received. Default: `eventos`. */
  events: string;
  /** Word before the error count. Default: `erros`. */
  errors: string;
};

/**
 * Fully resolved, frozen format of the audit record: title, labels, clock zone
 * and size limits. Build it with `createFormatProfile`.
 */
export type AuditFormatProfile = {
  /**
   * First line of the record, printed as `${title} (formato 2)`; the parser
   * accepts any `(formato N)`. Single line. Default: `Registro de auditoria`.
   */
  title: string;
  /**
   * Prefix of the gzip + base64 value written when the text does not fit.
   * One token. Default: `th-gzip-v1:`.
   */
  compressedPrefix: string;
  /** Other gzip prefixes accepted on read only, never written. Default: none. */
  readPrefixes: readonly string[];
  /** IANA time zone of the printed clock. Default: `America/Sao_Paulo`. */
  timeZone: string;
  /**
   * Event kind to printed label (one token, no whitespace). Default: the
   * Portuguese labels (`abre`, `clique`, `edita`, `recebe`, `api`, `ERRO`,
   * `aviso`, `info`, `vai`) and the device telemetry ones (`disp`, `bench`,
   * `saude`).
   */
  labels: Readonly<Record<AuditKind, string>>;
  /** Printed width of the label column, in characters. Default: 7. */
  labelWidth: number;
  /** Words of the session header. Default: `usuário`, `eventos`, `erros`. */
  headerWords: Readonly<AuditHeaderWords>;
  /**
   * Characters the record may take once written; leaves room below the
   * destination limit and must be below `propertyMaxCharacters`.
   * Default: 60000.
   */
  storedBudget: number;
  /** Characters above which the destination refuses the whole object. Default: 65536. */
  propertyMaxCharacters: number;
  /** Highest accepted event order number `n` in a batch. Default: 1000000. */
  maxEventNumber: number;
  /** Most events accepted in one batch; the rest is dropped. Default: 200. */
  maxEventsPerBatch: number;
  /** Characters kept per event text before an ellipsis cuts it. Default: 320. */
  maxTextCharacters: number;
};

/**
 * Values that replace the profile defaults; every field is optional. `labels`
 * and `headerWords` may be partial and are merged over the defaults.
 */
export type AuditFormatProfileOverrides = Partial<
  Omit<AuditFormatProfile, "labels" | "headerWords">
> & {
  labels?: Partial<Record<AuditKind, string>>;
  headerWords?: Partial<AuditHeaderWords>;
};

const DEFAULT_LABELS: Record<AuditKind, string> = {
  open: "abre",
  click: "clique",
  edit: "edita",
  remote: "recebe",
  api: "api",
  error: "ERRO",
  warn: "aviso",
  info: "info",
  nav: "vai",
  device: "disp",
  bench: "bench",
  health: "saude",
};

const DEFAULT_PROFILE = {
  title: "Registro de auditoria",
  compressedPrefix: "th-gzip-v1:",
  readPrefixes: [] as string[],
  timeZone: "America/Sao_Paulo",
  labelWidth: 7,
  headerWords: { user: "usuário", events: "eventos", errors: "erros" },
  storedBudget: 60_000,
  propertyMaxCharacters: 65_536,
  maxEventNumber: 1_000_000,
  maxEventsPerBatch: 200,
  maxTextCharacters: 320,
};

function assertPositiveInteger(name: string, value: number): void {
  if (!Number.isSafeInteger(value) || value < 1) {
    throw new RangeError(`audit profile: ${name} must be a positive integer`);
  }
}

function assertToken(name: string, value: string): void {
  if (typeof value !== "string" || value === "" || /\s/.test(value)) {
    throw new TypeError(`audit profile: ${name} must be a non-empty text without spaces`);
  }
}

function assertSingleLine(name: string, value: string): void {
  if (typeof value !== "string" || value.trim() === "" || /[\n\r]/.test(value)) {
    throw new TypeError(`audit profile: ${name} must be a non-empty single line`);
  }
}

/**
 * Validates and freezes a format profile; the defaults fill what is not given.
 *
 * @throws `TypeError` or `RangeError` when a label or word has whitespace, a
 *   number is not a positive integer, the time zone is unknown or
 *   `storedBudget` is not below `propertyMaxCharacters`
 * @example
 * const profile = createFormatProfile({ title: 'Audit record', timeZone: 'UTC' })
 */
export function createFormatProfile(
  overrides: AuditFormatProfileOverrides = {},
): AuditFormatProfile {
  const labels = { ...DEFAULT_LABELS, ...overrides.labels };
  const headerWords = {
    ...DEFAULT_PROFILE.headerWords,
    ...overrides.headerWords,
  };
  const profile: AuditFormatProfile = {
    title: overrides.title ?? DEFAULT_PROFILE.title,
    compressedPrefix: overrides.compressedPrefix ?? DEFAULT_PROFILE.compressedPrefix,
    readPrefixes: [...(overrides.readPrefixes ?? DEFAULT_PROFILE.readPrefixes)],
    timeZone: overrides.timeZone ?? DEFAULT_PROFILE.timeZone,
    labels,
    labelWidth: overrides.labelWidth ?? DEFAULT_PROFILE.labelWidth,
    headerWords,
    storedBudget: overrides.storedBudget ?? DEFAULT_PROFILE.storedBudget,
    propertyMaxCharacters: overrides.propertyMaxCharacters ?? DEFAULT_PROFILE.propertyMaxCharacters,
    maxEventNumber: overrides.maxEventNumber ?? DEFAULT_PROFILE.maxEventNumber,
    maxEventsPerBatch: overrides.maxEventsPerBatch ?? DEFAULT_PROFILE.maxEventsPerBatch,
    maxTextCharacters: overrides.maxTextCharacters ?? DEFAULT_PROFILE.maxTextCharacters,
  };

  assertSingleLine("title", profile.title);
  assertToken("compressedPrefix", profile.compressedPrefix);
  for (const prefix of profile.readPrefixes) assertToken("readPrefixes", prefix);
  try {
    new Intl.DateTimeFormat("pt-BR", { timeZone: profile.timeZone });
  } catch {
    throw new RangeError(`audit profile: unknown timeZone ${profile.timeZone}`);
  }
  for (const kind of AUDIT_KINDS) assertToken(`labels.${kind}`, labels[kind]);
  for (const [name, word] of Object.entries(headerWords)) {
    assertToken(`headerWords.${name}`, word);
  }
  for (const name of [
    "labelWidth",
    "storedBudget",
    "propertyMaxCharacters",
    "maxEventNumber",
    "maxEventsPerBatch",
    "maxTextCharacters",
  ] as const) {
    assertPositiveInteger(name, profile[name]);
  }
  if (profile.storedBudget >= profile.propertyMaxCharacters) {
    throw new RangeError("audit profile: storedBudget must be below propertyMaxCharacters");
  }

  Object.freeze(profile.labels);
  Object.freeze(profile.headerWords);
  Object.freeze(profile.readPrefixes);
  return Object.freeze(profile);
}

/** The neutral profile used when none is passed: the defaults of `createFormatProfile`. */
export const DEFAULT_FORMAT_PROFILE: AuditFormatProfile = createFormatProfile();

/** Ceiling of the uncompressed text accepted on write. */
export const AUDIT_MAX_TEXT_CHARACTERS = 1_000_000;
/** Ceiling of the decoded bytes accepted on read (a forged value cannot blow up). */
export const AUDIT_MAX_DECODED_BYTES = 8_000_000;
/** Plain gzip: level 9 costs more CPU and gains little on this kind of text. */
export const AUDIT_GZIP_LEVEL = 6;
