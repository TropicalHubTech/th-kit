/**
 * Ready-made redactors for the `sanitizeText` hook: e-mail, Brazilian CPF,
 * CNPJ and phone numbers, and secrets (the query of an address, tokens and
 * passwords). Text that merely looks like one is left alone:
 * CPF and CNPJ need valid check digits (unless written with punctuation),
 * and a bare run of digits is never taken for a phone.
 */

import type { TextSanitizer } from "./event.ts";
import { maskOpaqueSegments } from "./request.ts";

/**
 * The effective `sanitizeText` of a session: a function, `false` to turn
 * redaction off, or nothing for the default redactor (e-mail, CPF, CNPJ,
 * Brazilian phone numbers and secrets). Used by every adapter so that all texts go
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
  /**
   * Redact secrets: the user, query, hash and opaque segments of an address,
   * `Bearer` and `Basic` credentials, signed tokens (JWT), keys with a known
   * prefix, and the value of a field named as a password, token, secret or key
   * (`password=x`, `"token":"x"`). Default: true.
   */
  secret?: boolean;
  /** Extra rules, applied after the built-in ones. Default: none. */
  custom?: ReadonlyArray<{ pattern: RegExp; replacement: string }>;
  /** What replaces each kind of data. Default: `[e-mail]`, `[cpf]`, `[cnpj]`, `[telefone]`, `[segredo]`. */
  placeholders?: Partial<Record<RedactedKind, string>>;
};

type RedactedKind = "email" | "cpf" | "cnpj" | "phone" | "secret";

// Starts only where a word starts: a long text without `@` is read once, not once per letter.
const EMAIL =
  /(?<![\p{L}\p{M}\p{N}_.+-])[\p{L}\p{M}\p{N}_.+-]+(?:@|%40)[\p{L}\p{M}\p{N}_-]+(?:\.[\p{L}\p{M}\p{N}_-]+)+/giu;
// Candidates are matched loosely, then validated.
const CNPJ =
  /(?<!\d)\d{2}\.?\d{3}\.?\d{3}\/?\d{4}-?\d{2}(?!\d)|(?<![\dA-Za-z])[\dA-Z]{2}\.?[\dA-Z]{3}\.?[\dA-Z]{3}\/?[\dA-Z]{4}-?\d{2}(?![\dA-Za-z])/g;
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

const WORD = /[^\s"'<>`]+/g;
const SCHEME = /[a-z][a-z0-9+.-]{1,19}:\/\//i;
const SECRET_NAME =
  "(?:password|passwd|pwd|senha|secret|token|api[_-]?key|authorization|signature)";
const NAMED_VALUE = new RegExp(`(${SECRET_NAME}=)[^\\s"'&;,]+`, "gi");
const NAMED_JSON_VALUE = new RegExp(`(${SECRET_NAME}(["'])\\s*:\\s*(["']))[^"']+`, "gi");
const CREDENTIALS = /\b(bearer|basic)\s+(?=[a-z_.~+/-]*\d)[\w.~+/-]{12,}=*/gi;
const SIGNED_TOKEN = /\beyJ[\w-]{4,}\.[\w-]+(?:\.[\w-]*)?/g;
const KNOWN_KEY =
  /(?<![\w-])(?:(?:sk|pk|rk|gh[opsur]|xox[abeprs]|pat-(?:na|eu|ap)\d)[-_]|github_pat_|AKIA)(?=[a-z_-]*\d)[\w-]{12,}/gi;

/** What a request line would keep of an address found in a text: no user, query, hash or opaque segment. */
function redactAddress(word: string): string {
  // Most words are no address: a look for the two marks costs far less than the pattern.
  if (!word.includes("?") && !word.includes("://")) return word;
  const scheme = SCHEME.exec(word);
  const start = scheme ? scheme.index + scheme[0].length : 0;
  const rest = word.slice(start);
  const cut = scheme ? rest.search(/[?#]/) : rest.indexOf("?");
  // Without a scheme, only a path followed by `?name=` is an address.
  if (!scheme && (cut < 0 || !rest.slice(0, cut).includes("/") || !rest.includes("=", cut))) {
    return word;
  }
  const ending = cut < 0 ? "" : (/[)\].,;:]{1,3}$/.exec(rest)?.[0] ?? "");
  let address = cut < 0 ? rest : rest.slice(0, cut);
  if (scheme) {
    const host = address.split("/", 1)[0] ?? "";
    address = address.slice(host.lastIndexOf("@") + 1);
  }
  return `${word.slice(0, start)}${maskOpaqueSegments(address)}${ending}`;
}

function redactSecrets(text: string, placeholder: string): string {
  // A function, so a `$` in the placeholder is never read as a group. Each pattern runs only on a text with a mark it needs.
  let out = text.includes("?") || text.includes("://") ? text.replace(WORD, redactAddress) : text;
  out = out
    .replace(CREDENTIALS, (_, scheme: string) => `${scheme} ${placeholder}`)
    .replace(SIGNED_TOKEN, () => placeholder)
    .replace(KNOWN_KEY, () => placeholder);
  if (out.includes("="))
    out = out.replace(NAMED_VALUE, (_, name: string) => `${name}${placeholder}`);
  if (out.includes(":"))
    out = out.replace(NAMED_JSON_VALUE, (_, name: string) => `${name}${placeholder}`);
  return out;
}

function allSame(digits: string): boolean {
  return /^(\d)\1+$/.test(digits);
}

function checkDigit(digits: string, weights: number[]): number {
  // A digit counts for itself; a letter of the newer CNPJ, for its character code less 48.
  const sum = weights.reduce(
    (total, weight, index) => total + (digits.charCodeAt(index) - 48) * weight,
    0,
  );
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

/** Whether the value is a CNPJ, of digits or with letters, with valid check digits (punctuation ignored, repeated digits refused). */
export function isValidCnpj(value: string): boolean {
  const digits = value.replace(/[^\dA-Z]/g, "");
  if (!/^[\dA-Z]{12}\d{2}$/.test(digits) || allSame(digits)) return false;
  const first = checkDigit(digits, [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2]);
  const second = checkDigit(digits, [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2]);
  return first === Number(digits[12]) && second === Number(digits[13]);
}

const PUNCTUATION = /[.\-/]/;

/**
 * Builds a `sanitizeText` function that replaces e-mail, CPF, CNPJ and
 * Brazilian phone numbers, secrets (and any custom rule) with placeholders.
 *
 * @example
 * const redact = createTextRedactor({ phone: false })
 * redact('write to someone@example.com') // 'write to [e-mail]'
 */
export function createTextRedactor(options: RedactOptions = {}): (text: string) => string {
  const on = (key: RedactedKind) => options[key] !== false;
  const mark = (key: RedactedKind, fallback: string) => options.placeholders?.[key] ?? fallback;

  // A custom rule replaces every occurrence, with or without the `g` flag.
  const customRules = (options.custom ?? []).map((rule) => ({
    pattern: rule.pattern.global
      ? rule.pattern
      : new RegExp(rule.pattern.source, `${rule.pattern.flags}g`),
    replacement: rule.replacement,
  }));

  return (text) => {
    // Before the e-mail: the `user:password@host` of an address looks like one.
    let out = on("secret") ? redactSecrets(text, mark("secret", "[segredo]")) : text;
    if (on("email") && (out.includes("@") || out.includes("%40")))
      out = out.replace(EMAIL, mark("email", "[e-mail]"));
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
