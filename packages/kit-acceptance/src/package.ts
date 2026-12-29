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

export type AcceptanceStepStatus = "passed" | "attention" | "pending";

export const ACCEPTANCE_STEP_STATUSES: readonly AcceptanceStepStatus[] = [
  "passed",
  "attention",
  "pending",
];

export interface AcceptanceStep {
  title: string;
  description?: string;
  href?: string;
  hrefLabel?: string;
  expected: string;
  /** Outcome observed when the check was run; omitted means `passed` on the screen. */
  status?: AcceptanceStepStatus;
  /** What the test environment actually showed, when it adds detail beyond the expected rule. */
  observed?: string;
}

export interface AcceptanceLink {
  label: string;
  href: string;
  /** What the link opens and what to look at there, shown under the label. */
  description?: string;
}

export interface AcceptanceComparison {
  title?: string;
  description?: string;
  columns: string[];
  rows: Array<Array<string | number>>;
  note?: string;
}

export type AcceptanceTone = "neutral" | "info" | "warning" | "danger" | "success";

export interface AcceptanceTextSection {
  type: "text";
  title?: string;
  body: string;
  tone?: AcceptanceTone;
}

export interface AcceptanceListSection {
  type: "list";
  title?: string;
  items: string[];
  ordered?: boolean;
}

export interface AcceptanceTableSection extends AcceptanceComparison {
  type: "table";
}

export interface AcceptanceMetric {
  label: string;
  value: string | number;
  note?: string;
}

export interface AcceptanceMetricsSection {
  type: "metrics";
  title?: string;
  description?: string;
  items: AcceptanceMetric[];
}

export interface AcceptanceCodeSection {
  type: "code";
  title?: string;
  description?: string;
  language?: string;
  code: string;
  note?: string;
}

export interface AcceptanceDiffSection {
  type: "diff";
  title?: string;
  description?: string;
  language?: string;
  before: string;
  after: string;
  note?: string;
}

export interface AcceptanceMediaItem {
  /** Relative path or https address of the image, video or file. */
  src: string;
  /** Accessible text describing what the media shows. */
  alt: string;
  caption?: string;
  /** Optional link to open the full media or its context. */
  href?: string;
  kind?: "image" | "video" | "file";
}

export interface AcceptanceMediaSection {
  type: "media";
  title?: string;
  description?: string;
  items: AcceptanceMediaItem[];
  note?: string;
}

export interface AcceptanceCustomSection {
  type: "custom";
  /** Application-defined section kind, such as `dry-run` or `impact-report`. */
  kind: string;
  title?: string;
  description?: string;
  /** Opaque JSON payload owned by the application; the base checks it is JSON and bounded, not its shape. */
  data: unknown;
}

export type AcceptanceSection =
  | AcceptanceTextSection
  | AcceptanceListSection
  | AcceptanceTableSection
  | AcceptanceMetricsSection
  | AcceptanceCodeSection
  | AcceptanceDiffSection
  | AcceptanceMediaSection
  | AcceptanceCustomSection;

export const ACCEPTANCE_SECTION_TYPES = [
  "text",
  "list",
  "table",
  "metrics",
  "code",
  "diff",
  "media",
  "custom",
] as const;

const ACCEPTANCE_TONES: readonly AcceptanceTone[] = [
  "neutral",
  "info",
  "warning",
  "danger",
  "success",
];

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
  /** Ordered blocks for any delivery: business rules, impact report, dry-run diff, screenshots or application-defined sections. */
  sections?: AcceptanceSection[];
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

function parseStepStatus(
  record: Record<string, unknown>,
  path: string,
  issues: string[],
): AcceptanceStepStatus | undefined {
  const value = record.status;
  if (value === undefined || value === null) return undefined;
  if (
    typeof value !== "string" ||
    !ACCEPTANCE_STEP_STATUSES.includes(value as AcceptanceStepStatus)
  ) {
    issues.push(`${path}.status is passed, attention or pending.`);
    return undefined;
  }
  return value as AcceptanceStepStatus;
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
    const status = parseStepStatus(raw, path, issues);
    const observed = optionalString(raw, "observed", path, issues, 600);
    steps.push({
      title,
      expected,
      ...(description === undefined ? {} : { description }),
      ...(href === undefined ? {} : { href }),
      ...(hrefLabel === undefined ? {} : { hrefLabel }),
      ...(status === undefined ? {} : { status }),
      ...(observed === undefined ? {} : { observed }),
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

function parseTable(
  value: Record<string, unknown>,
  path: string,
  issues: string[],
): AcceptanceComparison {
  const title = optionalString(value, "title", path, issues, 120);
  const description = optionalString(value, "description", path, issues, 1200);
  const note = optionalString(value, "note", path, issues, 1200);
  const columnsRaw = value.columns;
  let columns: string[] = [];
  if (!Array.isArray(columnsRaw) || columnsRaw.length < 2 || columnsRaw.length > 12) {
    issues.push(`${path}.columns has 2 to 12 columns.`);
  } else {
    columns = columnsRaw.map((column, index) => {
      if (typeof column !== "string" || !column.trim()) {
        issues.push(`${path}.columns[${index}] is non-empty text.`);
        return "";
      }
      if (column.trim().length > 80) {
        issues.push(`${path}.columns[${index}] is at most 80 characters.`);
      }
      return column.trim();
    });
  }
  const rowsRaw = value.rows;
  const rows: Array<Array<string | number>> = [];
  if (!Array.isArray(rowsRaw) || rowsRaw.length === 0) {
    issues.push(`${path}.rows has at least one row.`);
  } else {
    if (rowsRaw.length > 500) {
      issues.push(`${path}.rows has at most 500 rows; link to a complete report for more.`);
    }
    rowsRaw.slice(0, 500).forEach((row, rowIndex) => {
      if (!Array.isArray(row) || row.length !== columns.length) {
        issues.push(`${path}.rows[${rowIndex}] has ${columns.length} cells.`);
        return;
      }
      rows.push(
        row.map((cell): string | number => {
          if (typeof cell === "number") {
            if (!Number.isFinite(cell)) {
              issues.push(`${path}.rows[${rowIndex}] has a finite number in every cell.`);
              return "";
            }
            return cell;
          }
          if (typeof cell === "string") {
            if (cell.length > 300) {
              issues.push(`${path}.rows[${rowIndex}] is at most 300 characters a cell.`);
            }
            return cell.trim();
          }
          issues.push(`${path}.rows[${rowIndex}] has a text or number in every cell.`);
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

function parseComparison(value: unknown, issues: string[]): AcceptanceComparison | undefined {
  if (value === undefined || value === null) return undefined;
  if (!isRecord(value)) {
    issues.push("comparison is an object.");
    return undefined;
  }
  return parseTable(value, "comparison", issues);
}

function requiredLongText(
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
  if (value.length > maxLength) {
    issues.push(`${path}.${key} is at most ${maxLength} characters.`);
    return value.slice(0, maxLength);
  }
  return value;
}

function parseTone(
  record: Record<string, unknown>,
  path: string,
  issues: string[],
): AcceptanceTone | undefined {
  const value = record.tone;
  if (value === undefined || value === null) return undefined;
  if (typeof value !== "string" || !ACCEPTANCE_TONES.includes(value as AcceptanceTone)) {
    issues.push(`${path}.tone is neutral, info, warning, danger or success.`);
    return undefined;
  }
  return value as AcceptanceTone;
}

function parseMetricsSection(
  raw: Record<string, unknown>,
  path: string,
  issues: string[],
): AcceptanceMetricsSection {
  const title = optionalString(raw, "title", path, issues, 120);
  const description = optionalString(raw, "description", path, issues, 1200);
  const itemsRaw = raw.items;
  const items: AcceptanceMetric[] = [];
  if (!Array.isArray(itemsRaw) || itemsRaw.length === 0) {
    issues.push(`${path}.items has at least one item.`);
  } else {
    if (itemsRaw.length > 30) issues.push(`${path}.items has at most 30 items.`);
    itemsRaw.slice(0, 30).forEach((item, index) => {
      const itemPath = `${path}.items[${index}]`;
      if (!isRecord(item)) {
        issues.push(`${itemPath} is an object.`);
        return;
      }
      const label = requiredString(item, "label", itemPath, issues, 120);
      const valueRaw = item.value;
      let value: string | number = "";
      if (typeof valueRaw === "number") {
        if (Number.isFinite(valueRaw)) value = valueRaw;
        else issues.push(`${itemPath}.value is text or a finite number.`);
      } else if (typeof valueRaw === "string" && valueRaw.trim()) {
        const trimmed = valueRaw.trim();
        if (trimmed.length > 200) issues.push(`${itemPath}.value is at most 200 characters.`);
        value = trimmed.slice(0, 200);
      } else {
        issues.push(`${itemPath}.value is text or a finite number.`);
      }
      const note = optionalString(item, "note", itemPath, issues, 300);
      items.push({ label, value, ...(note === undefined ? {} : { note }) });
    });
  }
  return {
    type: "metrics",
    items,
    ...(title === undefined ? {} : { title }),
    ...(description === undefined ? {} : { description }),
  };
}

function parseMediaSection(
  raw: Record<string, unknown>,
  path: string,
  issues: string[],
): AcceptanceMediaSection {
  const title = optionalString(raw, "title", path, issues, 120);
  const description = optionalString(raw, "description", path, issues, 1200);
  const note = optionalString(raw, "note", path, issues, 1200);
  const itemsRaw = raw.items;
  const items: AcceptanceMediaItem[] = [];
  if (!Array.isArray(itemsRaw) || itemsRaw.length === 0) {
    issues.push(`${path}.items has at least one item.`);
  } else {
    if (itemsRaw.length > 20) issues.push(`${path}.items has at most 20 items.`);
    itemsRaw.slice(0, 20).forEach((item, index) => {
      const itemPath = `${path}.items[${index}]`;
      if (!isRecord(item)) {
        issues.push(`${itemPath} is an object.`);
        return;
      }
      const src = optionalHref(item, "src", itemPath, issues);
      const srcRaw = item.src;
      if (typeof srcRaw !== "string" || !srcRaw.trim()) {
        issues.push(`${itemPath}.src is required.`);
      }
      const alt = requiredString(item, "alt", itemPath, issues, 300);
      const caption = optionalString(item, "caption", itemPath, issues, 300);
      const href = optionalHref(item, "href", itemPath, issues);
      const kindRaw = item.kind;
      let kind: AcceptanceMediaItem["kind"];
      if (kindRaw !== undefined && kindRaw !== null) {
        if (kindRaw === "image" || kindRaw === "video" || kindRaw === "file") kind = kindRaw;
        else issues.push(`${itemPath}.kind is image, video or file.`);
      }
      if (src && alt) {
        items.push({
          src,
          alt,
          ...(caption === undefined ? {} : { caption }),
          ...(href === undefined ? {} : { href }),
          ...(kind === undefined ? {} : { kind }),
        });
      }
    });
  }
  return {
    type: "media",
    items,
    ...(title === undefined ? {} : { title }),
    ...(description === undefined ? {} : { description }),
    ...(note === undefined ? {} : { note }),
  };
}

function parseSection(
  raw: Record<string, unknown>,
  path: string,
  issues: string[],
): AcceptanceSection | null {
  const type = requiredString(raw, "type", path, issues, 20);
  if (!type) return null;
  switch (type) {
    case "text": {
      const body = requiredString(raw, "body", path, issues, 8000);
      const title = optionalString(raw, "title", path, issues, 120);
      const tone = parseTone(raw, path, issues);
      return {
        type: "text",
        body,
        ...(title === undefined ? {} : { title }),
        ...(tone === undefined ? {} : { tone }),
      };
    }
    case "list": {
      const title = optionalString(raw, "title", path, issues, 120);
      const items = stringList(raw.items, `${path}.items`, issues, {
        required: true,
        max: 100,
        maxItemLength: 500,
      });
      if (raw.ordered !== undefined && typeof raw.ordered !== "boolean") {
        issues.push(`${path}.ordered is true or false.`);
      }
      return {
        type: "list",
        items,
        ...(title === undefined ? {} : { title }),
        ...(raw.ordered === true ? { ordered: true } : {}),
      };
    }
    case "table": {
      const table = parseTable(raw, path, issues);
      return { type: "table", ...table };
    }
    case "metrics":
      return parseMetricsSection(raw, path, issues);
    case "code": {
      const code = requiredLongText(raw, "code", path, issues, 20000);
      const title = optionalString(raw, "title", path, issues, 120);
      const description = optionalString(raw, "description", path, issues, 1200);
      const language = optionalString(raw, "language", path, issues, 40);
      const note = optionalString(raw, "note", path, issues, 1200);
      return {
        type: "code",
        code,
        ...(title === undefined ? {} : { title }),
        ...(description === undefined ? {} : { description }),
        ...(language === undefined ? {} : { language }),
        ...(note === undefined ? {} : { note }),
      };
    }
    case "diff": {
      const before = requiredLongText(raw, "before", path, issues, 12000);
      const after = requiredLongText(raw, "after", path, issues, 12000);
      const title = optionalString(raw, "title", path, issues, 120);
      const description = optionalString(raw, "description", path, issues, 1200);
      const language = optionalString(raw, "language", path, issues, 40);
      const note = optionalString(raw, "note", path, issues, 1200);
      return {
        type: "diff",
        before,
        after,
        ...(title === undefined ? {} : { title }),
        ...(description === undefined ? {} : { description }),
        ...(language === undefined ? {} : { language }),
        ...(note === undefined ? {} : { note }),
      };
    }
    case "media":
      return parseMediaSection(raw, path, issues);
    case "custom": {
      const kind = requiredString(raw, "kind", path, issues, 40);
      if (kind && !ACCEPTANCE_KIND_PATTERN.test(kind)) {
        issues.push(`${path}.kind uses lowercase letters, digits, hyphens and underscores only.`);
      }
      const title = optionalString(raw, "title", path, issues, 120);
      const description = optionalString(raw, "description", path, issues, 1200);
      if (!("data" in raw) || raw.data === undefined) {
        issues.push(`${path}.data is required.`);
      } else {
        try {
          const serialized = JSON.stringify(raw.data);
          if (serialized === undefined) issues.push(`${path}.data is JSON.`);
          else if (serialized.length > 50_000) {
            issues.push(`${path}.data is at most 50000 characters when serialized.`);
          }
        } catch {
          issues.push(`${path}.data is JSON.`);
        }
      }
      return {
        type: "custom",
        kind,
        data: raw.data,
        ...(title === undefined ? {} : { title }),
        ...(description === undefined ? {} : { description }),
      };
    }
    default:
      issues.push(`${path}.type is one of ${ACCEPTANCE_SECTION_TYPES.join(", ")}.`);
      return null;
  }
}

function parseSections(value: unknown, issues: string[]): AcceptanceSection[] {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value)) {
    issues.push("sections is a list.");
    return [];
  }
  if (value.length > 20) issues.push("sections has at most 20 sections.");
  const sections: AcceptanceSection[] = [];
  value.slice(0, 20).forEach((raw, index) => {
    const path = `sections[${index}]`;
    if (!isRecord(raw)) {
      issues.push(`${path} is an object.`);
      return;
    }
    const parsed = parseSection(raw, path, issues);
    if (parsed) sections.push(parsed);
  });
  return sections;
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
        const description = optionalString(rawLink, "description", path, issues, 500);
        if (!href) issues.push(`${path}.href is required.`);
        if (label && href) {
          links.push({ label, href, ...(description === undefined ? {} : { description }) });
        }
      });
    }
  }
  const comparison = parseComparison(raw.comparison, issues);
  const sections = parseSections(raw.sections, issues);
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
    ...(sections.length === 0 ? {} : { sections }),
    ...(evidence.length === 0 ? {} : { evidence }),
    ...(raw.archived === true ? { archived: true } : {}),
  };
}
