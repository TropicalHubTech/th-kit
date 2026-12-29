// The declaration of one delivery's acceptance package: what the client opens to review a change. The shape is generic;
// the application declares the packages, the visual theme and which decision store receives the answer.

/** Lowercase letters, digits and hyphens, starting with a letter or digit: the package slug and its file name. */
export const ACCEPTANCE_SLUG_PATTERN = /^[a-z0-9][a-z0-9-]{0,79}$/;

/** Lowercase letters, digits, hyphens and underscores: the kind of a source or destination record type. */
export const ACCEPTANCE_KIND_PATTERN = /^[a-z][a-z0-9_-]{0,39}$/;

/**
 * Where the demand came from: a ticket, an email thread, a call, a Slack conversation, a task or another source. The
 * base keeps the reference opaque; the application decides how to show and open it.
 */
export interface AcceptanceOrigin {
  /** Source kind chosen by the application, such as `ticket`, `email`, `call`, `slack`, `ops` or `internal`. */
  kind: string;
  /** Identifier or subject of the conversation in that source; opaque to the base. */
  reference: string;
  /** Optional public link to the origin. */
  url?: string;
}

/**
 * Where the decision store keeps the answer: an opaque record id, an optional destination record type (HubSpot
 * `tickets`, `deals`, `contacts`, `companies` or a custom object type) and an optional public link to it.
 */
export interface AcceptanceApprovalTarget {
  recordId: string;
  objectType?: string;
  url?: string;
}

export interface AcceptanceStep {
  title: string;
  description?: string;
  href?: string;
  hrefLabel?: string;
  expected: string;
}

export interface AcceptanceLink {
  label: string;
  href: string;
}

export interface AcceptanceComparison {
  title?: string;
  description?: string;
  columns: string[];
  rows: Array<Array<string | number>>;
  note?: string;
}

export interface AcceptancePackage {
  /** Stable package name: the file name and the note marker, not necessarily a ticket. */
  slug: string;
  title: string;
  summary: string;
  origin: AcceptanceOrigin;
  approvalTarget: AcceptanceApprovalTarget;
  owner?: string;
  reviewers?: string[];
  steps: AcceptanceStep[];
  links?: AcceptanceLink[];
  comparison?: AcceptanceComparison;
  evidence?: string[];
  archived?: boolean;
}

/** A package declaration refused at boot or load: `issues` tells what to fix, in order. */
export class AcceptancePackageError extends Error {
  readonly issues: string[];

  constructor(issues: string[]) {
    super(issues.join(" "));
    this.name = "AcceptancePackageError";
    this.issues = issues;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** True for a path relative to the current site (`/deals/1`) or an `https://` address, never for `javascript:` or `//`. */
export function isSafeAcceptanceHref(value: string): boolean {
  const trimmed = value.trim();
  if (!trimmed || /\s/.test(trimmed)) return false;
  if (trimmed.startsWith("/")) return !trimmed.startsWith("//");
  try {
    return new URL(trimmed).protocol === "https:";
  } catch {
    return false;
  }
}

function requiredString(
  record: Record<string, unknown>,
  key: string,
  path: string,
  issues: string[],
  maxLength: number,
): string {
  const value = record[key];
  if (typeof value !== "string" || !value.trim()) {
    issues.push(`${path}.${key} is required.`);
    return "";
  }
  const trimmed = value.trim();
  if (trimmed.length > maxLength) {
    issues.push(`${path}.${key} is at most ${maxLength} characters.`);
    return trimmed.slice(0, maxLength);
  }
  return trimmed;
}

function optionalString(
  record: Record<string, unknown>,
  key: string,
  path: string,
  issues: string[],
  maxLength: number,
): string | undefined {
  const value = record[key];
  if (value === undefined || value === null) return undefined;
  if (typeof value !== "string") {
    issues.push(`${path}.${key} is text.`);
    return undefined;
  }
  const trimmed = value.trim();
  if (!trimmed) return undefined;
  if (trimmed.length > maxLength) {
    issues.push(`${path}.${key} is at most ${maxLength} characters.`);
    return trimmed.slice(0, maxLength);
  }
  return trimmed;
}

function optionalHref(
  record: Record<string, unknown>,
  key: string,
  path: string,
  issues: string[],
): string | undefined {
  const href = optionalString(record, key, path, issues, 500);
  if (!href) return undefined;
  if (!isSafeAcceptanceHref(href)) {
    issues.push(`${path}.${key} is a relative path or an https address.`);
    return undefined;
  }
  return href;
}

function stringList(
  value: unknown,
  path: string,
  issues: string[],
  options: { required: boolean; max: number; maxItemLength: number },
): string[] {
  if (value === undefined || value === null) {
    if (options.required) issues.push(`${path} is required.`);
    return [];
  }
  if (!Array.isArray(value)) {
    issues.push(`${path} is a list.`);
    return [];
  }
  if (value.length > options.max) issues.push(`${path} has at most ${options.max} items.`);
  const result: string[] = [];
  value.forEach((item, index) => {
    if (typeof item !== "string" || !item.trim()) {
      issues.push(`${path}[${index}] is non-empty text.`);
      return;
    }
    const trimmed = item.trim();
    if (trimmed.length > options.maxItemLength) {
      issues.push(`${path}[${index}] is at most ${options.maxItemLength} characters.`);
      return;
    }
    result.push(trimmed);
  });
  return result;
}

function parseSteps(value: unknown, issues: string[]): AcceptanceStep[] {
  if (!Array.isArray(value) || value.length === 0) {
    issues.push("steps has at least one step.");
    return [];
  }
  if (value.length > 12) issues.push("steps has at most 12 steps.");
  const steps: AcceptanceStep[] = [];
  value.slice(0, 12).forEach((raw, index) => {
    const path = `steps[${index}]`;
    if (!isRecord(raw)) {
      issues.push(`${path} is an object.`);
      return;
    }
    const title = requiredString(raw, "title", path, issues, 120);
    const expected = requiredString(raw, "expected", path, issues, 600);
    const description = optionalString(raw, "description", path, issues, 1200);
    const href = optionalHref(raw, "href", path, issues);
    const hrefLabel = optionalString(raw, "hrefLabel", path, issues, 80);
    steps.push({
      title,
      expected,
      ...(description === undefined ? {} : { description }),
      ...(href === undefined ? {} : { href }),
      ...(hrefLabel === undefined ? {} : { hrefLabel }),
    });
  });
  return steps;
}

function parseOrigin(value: unknown, issues: string[]): AcceptanceOrigin {
  if (!isRecord(value)) {
    issues.push("origin is required and names where the demand came from.");
    return { kind: "", reference: "" };
  }
  const kind = requiredString(value, "kind", "origin", issues, 40);
  if (kind && !ACCEPTANCE_KIND_PATTERN.test(kind)) {
    issues.push("origin.kind uses lowercase letters, digits, hyphens and underscores only.");
  }
  const reference = requiredString(value, "reference", "origin", issues, 500);
  const url = optionalHref(value, "url", "origin", issues);
  return {
    kind,
    reference,
    ...(url === undefined ? {} : { url }),
  };
}

function parseApprovalTarget(value: unknown, issues: string[]): AcceptanceApprovalTarget {
  if (!isRecord(value)) {
    issues.push("approvalTarget is required and names the record that receives the decision.");
    return { recordId: "" };
  }
  const recordId = requiredString(value, "recordId", "approvalTarget", issues, 120);
  const objectType = optionalString(value, "objectType", "approvalTarget", issues, 40);
  if (objectType && !ACCEPTANCE_KIND_PATTERN.test(objectType)) {
    issues.push(
      "approvalTarget.objectType uses lowercase letters, digits, hyphens and underscores only.",
    );
  }
  const url = optionalHref(value, "url", "approvalTarget", issues);
  return {
    recordId,
    ...(objectType === undefined ? {} : { objectType }),
    ...(url === undefined ? {} : { url }),
  };
}

function parseComparison(value: unknown, issues: string[]): AcceptanceComparison | undefined {
  if (value === undefined || value === null) return undefined;
  if (!isRecord(value)) {
    issues.push("comparison is an object.");
    return undefined;
  }
  const title = optionalString(value, "title", "comparison", issues, 120);
  const description = optionalString(value, "description", "comparison", issues, 1200);
  const note = optionalString(value, "note", "comparison", issues, 1200);
  const columnsRaw = value.columns;
  let columns: string[] = [];
  if (!Array.isArray(columnsRaw) || columnsRaw.length < 2 || columnsRaw.length > 12) {
    issues.push("comparison.columns has 2 to 12 columns.");
  } else {
    columns = columnsRaw.map((column, index) => {
      if (typeof column !== "string" || !column.trim()) {
        issues.push(`comparison.columns[${index}] is non-empty text.`);
        return "";
      }
      if (column.trim().length > 80) {
        issues.push(`comparison.columns[${index}] is at most 80 characters.`);
      }
      return column.trim();
    });
  }
  const rowsRaw = value.rows;
  const rows: Array<Array<string | number>> = [];
  if (!Array.isArray(rowsRaw) || rowsRaw.length === 0) {
    issues.push("comparison.rows has at least one row.");
  } else {
    if (rowsRaw.length > 500) {
      issues.push("comparison.rows has at most 500 rows; link to a complete report for more.");
    }
    rowsRaw.slice(0, 500).forEach((row, rowIndex) => {
      if (!Array.isArray(row) || row.length !== columns.length) {
        issues.push(`comparison.rows[${rowIndex}] has ${columns.length} cells.`);
        return;
      }
      rows.push(
        row.map((cell): string | number => {
          if (typeof cell === "number") {
            if (!Number.isFinite(cell)) {
              issues.push(`comparison.rows[${rowIndex}] has a finite number in every cell.`);
              return "";
            }
            return cell;
          }
          if (typeof cell === "string") {
            if (cell.length > 300) {
              issues.push(`comparison.rows[${rowIndex}] is at most 300 characters a cell.`);
            }
            return cell.trim();
          }
          issues.push(`comparison.rows[${rowIndex}] has a text or number in every cell.`);
          return "";
        }),
      );
    });
  }
  return {
    columns,
    rows,
    ...(title === undefined ? {} : { title }),
    ...(description === undefined ? {} : { description }),
    ...(note === undefined ? {} : { note }),
  };
}

/**
 * Checks a package declaration and returns the normalized value. An incomplete one throws `AcceptancePackageError` with
 * every problem in `issues`, so a malformed file fails at load or boot instead of rendering a broken page.
 */
export function parseAcceptancePackage(raw: unknown): AcceptancePackage {
  const issues: string[] = [];
  if (!isRecord(raw)) throw new AcceptancePackageError(["The package is a JSON object."]);
  const slug = requiredString(raw, "slug", "package", issues, 80);
  if (slug && !ACCEPTANCE_SLUG_PATTERN.test(slug)) {
    issues.push("slug uses lowercase letters, digits and hyphens only.");
  }
  const title = requiredString(raw, "title", "package", issues, 160);
  const summary = requiredString(raw, "summary", "package", issues, 4000);
  const origin = parseOrigin(raw.origin, issues);
  const approvalTarget = parseApprovalTarget(raw.approvalTarget, issues);
  const owner = optionalString(raw, "owner", "package", issues, 120);
  const reviewers = stringList(raw.reviewers, "reviewers", issues, {
    required: false,
    max: 10,
    maxItemLength: 120,
  });
  const steps = parseSteps(raw.steps, issues);
  const links: AcceptanceLink[] = [];
  if (raw.links !== undefined && raw.links !== null) {
    if (!Array.isArray(raw.links)) {
      issues.push("links is a list.");
    } else {
      if (raw.links.length > 10) issues.push("links has at most 10 items.");
      raw.links.slice(0, 10).forEach((rawLink, index) => {
        const path = `links[${index}]`;
        if (!isRecord(rawLink)) {
          issues.push(`${path} is an object.`);
          return;
        }
        const label = requiredString(rawLink, "label", path, issues, 100);
        const href = optionalHref(rawLink, "href", path, issues);
        if (!href) issues.push(`${path}.href is required.`);
        if (label && href) links.push({ label, href });
      });
    }
  }
  const comparison = parseComparison(raw.comparison, issues);
  const evidence = stringList(raw.evidence, "evidence", issues, {
    required: false,
    max: 20,
    maxItemLength: 500,
  });
  if (raw.archived !== undefined && typeof raw.archived !== "boolean") {
    issues.push("archived is true or false.");
  }
  if (issues.length > 0) throw new AcceptancePackageError(issues);
  return {
    slug,
    title,
    summary,
    origin,
    approvalTarget,
    steps,
    ...(owner === undefined ? {} : { owner }),
    ...(reviewers.length === 0 ? {} : { reviewers }),
    ...(links.length === 0 ? {} : { links }),
    ...(comparison === undefined ? {} : { comparison }),
    ...(evidence.length === 0 ? {} : { evidence }),
    ...(raw.archived === true ? { archived: true } : {}),
  };
}
