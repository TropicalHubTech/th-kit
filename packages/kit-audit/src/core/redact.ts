/**
 * Ready-made redactors for the `sanitizeText` hook: e-mail, Brazilian CPF,
 * CNPJ and phone numbers. Text that merely looks like one is left alone:
 * CPF and CNPJ need valid check digits (unless written with punctuation),
 * and a bare run of digits is never taken for a phone.
 */

import type { TextSanitizer } from "./event.ts";

/**
 * The effective `sanitizeText` of a session: a function, `false` to turn
 * redaction off, or nothing for the default redactor (e-mail, CPF, CNPJ and
 * Brazilian phone numbers). Used by every adapter so that all texts go
 * through the same hook before they are cut.
 */
export type SanitizeTextOption = TextSanitizer | false | undefined;

let defaultRedactor: TextSanitizer | undefined;

/** Resolves a `SanitizeTextOption` to a function, or `undefined` when redaction is off; the default redactor is built once and shared. */
export function resolveTextSanitizer(option: SanitizeTextOption): TextSanitizer | undefined {
  if (option === false) return undefined;
  if (option) return option;
  defaultRedactor ??= createTextRedactor();
  return defaultRedactor;
}

/** Options of `createTextRedactor`. */
export type RedactOptions = {
  /** Redact e-mail addresses. Default: true. */
  email?: boolean;
  /** Redact valid CPF numbers (or any `000.000.000-00` shape). Default: true. */
  cpf?: boolean;
  /** Redact valid CNPJ numbers. Default: true. */
  cnpj?: boolean;
  /** Redact Brazilian phone numbers. Default: true. */
  phone?: boolean;
  /** Extra rules, applied after the built-in ones. Default: none. */
  custom?: ReadonlyArray<{ pattern: RegExp; replacement: string }>;
  /** What replaces each kind of data. Default: `[e-mail]`, `[cpf]`, `[cnpj]`, `[telefone]`. */
  placeholders?: Partial<Record<"email" | "cpf" | "cnpj" | "phone", string>>;
};

// Starts only where a word starts: a long text without `@` is read once, not once per letter.
const EMAIL =
  /(?<![\p{L}\p{M}\p{N}_.+-])[\p{L}\p{M}\p{N}_.+-]+(?:@|%40)[\p{L}\p{M}\p{N}_-]+(?:\.[\p{L}\p{M}\p{N}_-]+)+/giu;
// Candidates are matched loosely, then validated.
const CNPJ = /(?<!\d)\d{2}\.?\d{3}\.?\d{3}\/?\d{4}-?\d{2}(?!\d)/g;
const CPF = /(?<![\d.])\d{3}\.?\d{3}\.?\d{3}-?\d{2}(?![\d-])/g;
const PHONE = new RegExp(
  [
    String.raw`(?<!\d)\+55\s?\(?\d{2}\)?\s?9?\d{4}-?\d{4}(?!\d)`,
    String.raw`(?<!\d)\(\d{2}\)\s?9?\d{4}-?\d{4}(?!\d)`,
    String.raw`(?<!\d)\d{2}\s9\d{4}-?\d{4}(?!\d)`,
    String.raw`(?<!\d)9?\d{4}-\d{4}(?!\d)`,
  ].join("|"),
  "g",
);

function allSame(digits: string): boolean {
  return /^(\d)\1+$/.test(digits);
}

function checkDigit(digits: string, weights: number[]): number {
  const sum = weights.reduce((total, weight, index) => total + Number(digits[index]) * weight, 0);
  const rest = sum % 11;
  return rest < 2 ? 0 : 11 - rest;
}

/** Whether the value has 11 digits with valid CPF check digits (punctuation ignored, repeated digits refused). */
export function isValidCpf(value: string): boolean {
  const digits = value.replace(/\D/g, "");
  if (digits.length !== 11 || allSame(digits)) return false;
  const first = checkDigit(digits, [10, 9, 8, 7, 6, 5, 4, 3, 2]);
  const second = checkDigit(digits, [11, 10, 9, 8, 7, 6, 5, 4, 3, 2]);
  return first === Number(digits[9]) && second === Number(digits[10]);
}

/** Whether the value has 14 digits with valid CNPJ check digits (punctuation ignored, repeated digits refused). */
export function isValidCnpj(value: string): boolean {
  const digits = value.replace(/\D/g, "");
  if (digits.length !== 14 || allSame(digits)) return false;
  const first = checkDigit(digits, [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2]);
  const second = checkDigit(digits, [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2]);
  return first === Number(digits[12]) && second === Number(digits[13]);
}

const PUNCTUATION = /[.\-/]/;

/**
 * Builds a `sanitizeText` function that replaces e-mail, CPF, CNPJ and
 * Brazilian phone numbers (and any custom rule) with placeholders.
 *
 * @example
 * const redact = createTextRedactor({ phone: false })
 * redact('write to someone@example.com') // 'write to [e-mail]'
 */
export function createTextRedactor(options: RedactOptions = {}): (text: string) => string {
  const on = (key: "email" | "cpf" | "cnpj" | "phone") => options[key] !== false;
  const mark = (key: "email" | "cpf" | "cnpj" | "phone", fallback: string) =>
    options.placeholders?.[key] ?? fallback;

  // A custom rule replaces every occurrence, with or without the `g` flag.
  const customRules = (options.custom ?? []).map((rule) => ({
    pattern: rule.pattern.global
      ? rule.pattern
      : new RegExp(rule.pattern.source, `${rule.pattern.flags}g`),
    replacement: rule.replacement,
  }));

  return (text) => {
    let out = text;
    if (on("email")) out = out.replace(EMAIL, mark("email", "[e-mail]"));
    if (on("cnpj")) {
      out = out.replace(CNPJ, (found) => (isValidCnpj(found) ? mark("cnpj", "[cnpj]") : found));
    }
    if (on("cpf")) {
      out = out.replace(CPF, (found) =>
        isValidCpf(found) || (PUNCTUATION.test(found) && /\d{3}\.\d{3}\.\d{3}-\d{2}/.test(found))
          ? mark("cpf", "[cpf]")
          : found,
      );
    }
    if (on("phone")) out = out.replace(PHONE, mark("phone", "[telefone]"));
    for (const rule of customRules) {
      out = out.replace(rule.pattern, rule.replacement);
    }
    return out;
  };
}
