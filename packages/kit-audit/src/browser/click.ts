/**
 * A click becomes `clicked on "Save"` (accessible name of the control, never
 * the content of a field). Names can carry personal data, so the caller can
 * leave controls out with `ignoreSelector` (nothing is ignored by default, not
 * even `[data-audit-ignore]`) and redact the name with `redactName`.
 */
import { clipAuditText, type TextSanitizer } from "../core/index.ts";
import type { BrowserLocale } from "./locale.ts";

/** CSS selector of what a person understands as "a button": where a click is recorded. */
export const CLICKABLE_SELECTOR =
  'button, a[href], summary, [role="button"], [role="tab"], [role="menuitem"], [role="option"], [role="checkbox"], [role="switch"], [role="radio"], [role="combobox"]';

type ClickTarget = {
  closest?: (selector: string) => ClickTarget | null;
  getAttribute?: (name: string) => string | null;
  hasAttribute?: (name: string) => boolean;
  textContent?: string | null;
};

/** Options of `describeClick`. */
export type ClickOptions = {
  /** Sentences used for the click line. */
  locale: BrowserLocale;
  /** Controls matching this selector (or inside one) are never recorded. Default: none ignored. */
  ignoreSelector?: string | undefined;
  /** Rewrites the accessible name before it is recorded; return '' to hide it. Never receives field content. Default: the name as is. */
  redactName?: ((name: string) => string) | undefined;
  /** Redacts the name BEFORE it is cut at 48 characters. Default: no redaction. */
  sanitizeText?: TextSanitizer | undefined;
};

/** Returns the text of a click (the control's accessible name, never field content), or `null` when there is nothing to say. */
export function describeClick(target: unknown, options: ClickOptions): string | null {
  try {
    return describeClickUnsafe(target, options);
  } catch {
    // An odd element or a faulty hook: the click is simply not recorded.
    return null;
  }
}

function describeClickUnsafe(target: unknown, options: ClickOptions): string | null {
  const root = target as ClickTarget | null;
  if (options.ignoreSelector && (root?.closest?.(options.ignoreSelector) ?? null) !== null) {
    return null;
  }
  const element = root?.closest?.(CLICKABLE_SELECTOR);
  if (!element) return null;
  let name = clipAuditText(
    element.getAttribute?.("aria-label") ||
      element.getAttribute?.("title") ||
      element.textContent ||
      "",
    48,
    options.sanitizeText,
  );
  if (options.redactName && name) {
    try {
      name = clipAuditText(options.redactName(name), 48, options.sanitizeText);
    } catch {
      name = ""; // never leak a name the redactor could not handle
    }
  }
  const testId = clipAuditText(
    element.getAttribute?.("data-testid") ?? "",
    40,
    options.sanitizeText,
  );
  const disabled =
    element.getAttribute?.("aria-disabled") === "true" ||
    element.hasAttribute?.("disabled") === true;
  const label = name || testId;
  if (!label) return null;
  return options.locale.clicked(label, name ? testId : "", disabled);
}
