/**
 * Describes in human text what changed in an object.
 *
 * Pure: takes the value from before and the new piece and returns the
 * differences. The caller reads the "before" **before** applying the change
 * (a reactive store reflects the new value right after).
 *
 * Domain knowledge (column names, derived fields, personal-data scopes) is
 * configuration of the consumer, never baked into the core.
 */
import { clipAuditText, formatAuditValue, type TextSanitizer } from "./event.ts";
import type { AuditLocale } from "./locale.ts";

/** One changed field, with both values already formatted (and redacted when needed). */
export type FieldChange = {
  /** Field key in the object. */
  key: string;
  /** Human name of the field (its key when no label is configured). */
  label: string;
  /** Formatted value before the change. */
  before: string;
  /** Formatted value after the change. */
  after: string;
};

/** Options of `diffFields`. */
export type FieldDiffOptions = {
  /** Words used to format values. */
  locale: AuditLocale;
  /** Human names of fields; an unknown field appears by its key. */
  fieldLabels?: Readonly<Record<string, string>> | undefined;
  /** Fields the screen recalculates by itself: consequence, not what the person did. */
  derivedField?: RegExp | undefined;
  /** Skips derived fields (use on the rows of a grid). Default: false. */
  skipDerived?: boolean;
  /** Personal data: says only whether the field was filled, never the value. Default: false (values are recorded, redacted by `sanitize`). */
  redact?: boolean;
  /** Fields (by key) that hold personal data: only "filled" or "empty" is recorded. */
  redactKeys?: ReadonlySet<string> | undefined;
  /** Redacts each value before it is cut. Default: none. */
  sanitize?: TextSanitizer | undefined;
};

function sameValue(a: unknown, b: unknown): boolean {
  const empty = (value: unknown) => value === undefined || value === null || value === "";
  if (empty(a) && empty(b)) return true;
  if (typeof a === "number" && typeof b === "number") {
    return Math.abs(a - b) < 1e-9;
  }
  return a === b;
}

/** The personal-data policy: "filled" or "empty", never the value. */
export function describePresence(value: unknown, locale: AuditLocale): string {
  return formatAuditValue(value, locale) === locale.emptyValue
    ? locale.emptyValue
    : locale.filledValue;
}

/**
 * Lists the fields of `patch` whose value differs from `before`, formatted for
 * the record. Nested objects and unchanged values are skipped.
 *
 * @param before The object as it was; read it BEFORE applying the change.
 * @param patch The new values by key.
 * @param options Labels, locale and privacy settings.
 * @example
 * diffFields({ qty: 1 }, { qty: 2 }, { locale: ptBR })
 * // [{ key: 'qty', label: 'qty', before: '1', after: '2' }]
 */
export function diffFields(
  before: object,
  patch: object,
  options: FieldDiffOptions,
): FieldChange[] {
  const { locale } = options;
  const current = before as Record<string, unknown>;
  const changes: FieldChange[] = [];
  for (const [key, value] of Object.entries(patch)) {
    if (value === undefined && !(key in current)) continue;
    if (options.skipDerived && options.derivedField?.test(key)) continue;
    if (typeof value === "object" && value !== null) continue;
    if (sameValue(current[key], value)) continue;
    const redact = options.redact || options.redactKeys?.has(key) === true;
    changes.push({
      key,
      label: options.fieldLabels?.[key] ?? key,
      before: redact
        ? describePresence(current[key], locale)
        : formatAuditValue(current[key], locale, 40, options.sanitize),
      after: redact
        ? describePresence(value, locale)
        : formatAuditValue(value, locale, 40, options.sanitize),
    });
  }
  return changes;
}

/** Names of the item fields the audit reads; each defaults to its own name (`code`, `description`, `quantity`, `price`). */
export type LineFields = {
  /** Field that identifies the line in the record (e.g. `sku`). Default: `code`. */
  code?: string;
  /** Field with the line description. Default: `description`. Not written to the record yet. */
  description?: string;
  /** Field with the line quantity. Default: `quantity`. Not written to the record yet. */
  quantity?: string;
  /** Field with the line price. Default: `price`. Not written to the record yet. */
  price?: string;
};

/**
 * Describes a line of a document as `line 3 (code 100234)`; the position is
 * `-1` when unknown. The code is redacted by `sanitize` and cut at 24 characters.
 *
 * @param item The line; only its code field is read (`code`, or `lineFields.code`).
 * @param index Zero-based position of the line.
 * @param locale Words used to write the sentence.
 * @param sanitize Optional privacy hook for the code. Default: none.
 * @param lineFields Names of the item fields. Default: `code`.
 */
export function describeLine(
  item: { [field: string]: unknown },
  index: number,
  locale: AuditLocale,
  sanitize?: TextSanitizer,
  lineFields?: LineFields,
): string {
  const raw = item[lineFields?.code ?? "code"];
  const code = typeof raw === "string" || typeof raw === "number" ? String(raw) : "";
  return locale.line(index, clipAuditText(code, 24, sanitize));
}
