import type { ToolAnnotations, ToolDefinition, ToolIcon } from "@tropicalhub/kit-tools";
import {
  LEGACY_VERSIONS,
  SUPPORTED_VERSIONS,
  type McpServerInfo,
  type McpTool,
} from "./protocol.ts";

// How the server introduces itself (name, title, description, site, icons) and each tool (title, icons, hints). Everything is
// checked once, when the server is created, and each answer carries only the fields the negotiated revision defines.

/** An icon of the server. All three of `src`, `mimeType` and `sizes` are required so the client never has to guess. */
export interface McpIcon extends ToolIcon {
  mimeType: NonNullable<ToolIcon["mimeType"]>;
  sizes: NonNullable<ToolIcon["sizes"]>;
}

/** What a person sees of the server in an assistant's list of connectors. */
export interface McpPresentation {
  /** The display name, in the people's language (`name` stays the technical identifier). 1 to 100 characters. */
  title: string;
  /** One or two sentences on what the server is for. 1 to 500 characters. */
  description: string;
  /** The public address of the product (https; http only for localhost). */
  websiteUrl?: string;
  /** At least one of 48x48 or bigger (or scalable). With a `theme` on any of them, give both `light` and `dark`. */
  icons: readonly McpIcon[];
}

/** What to do when a tool lacks a title or a hint the assistants ask for: `warn` keeps the server up, `error` refuses to boot. */
export type McpConformance = "warn" | "error";

const MIME_TYPES = ["image/png", "image/jpeg", "image/webp", "image/svg+xml"];
const DATA_URI = /^data:(image\/(?:png|jpeg|webp|svg\+xml));base64,[A-Za-z0-9+/]+={0,2}$/;
const SIZE = /^([1-9]\d{0,4})x([1-9]\d{0,4})$/;
const LOOPBACK = new Set(["localhost", "127.0.0.1", "[::1]"]);
/** A data URI travels in every listing: past this it belongs on a URL. */
const MAX_DATA_URI = 32_000;
const MAX_ICONS = 12;
const MIN_ICON_SIDE = 48;

const isPublicUrl = (value: string): boolean => {
  try {
    const url = new URL(value);
    return url.protocol === "https:" || (url.protocol === "http:" && LOOPBACK.has(url.hostname));
  } catch {
    return false;
  }
};

/** The problems of a list of icons, each saying what to change. Empty when the list is fine. */
export function iconProblems(icons: readonly ToolIcon[], where: string): string[] {
  const problems: string[] = [];
  if (icons.length > MAX_ICONS)
    problems.push(`${where}: ${icons.length} icons; keep at most ${MAX_ICONS}`);
  icons.forEach((icon, index) => {
    const at = `${where}[${index}]`;
    const data = DATA_URI.exec(icon.src);
    if (data) {
      if (icon.src.length > MAX_DATA_URI)
        problems.push(
          `${at}.src: the data URI has ${icon.src.length} characters and goes in every listing; serve the file over https instead (limit ${MAX_DATA_URI})`,
        );
      if (icon.mimeType !== undefined && icon.mimeType !== data[1])
        problems.push(`${at}.mimeType: "${icon.mimeType}" differs from the data URI's ${data[1]}`);
    } else if (!isPublicUrl(icon.src)) {
      problems.push(
        `${at}.src: "${icon.src.slice(0, 60)}" must be an absolute https URL or a data:image/...;base64 URI (http only for localhost)`,
      );
    }
    if (icon.mimeType !== undefined && !MIME_TYPES.includes(icon.mimeType))
      problems.push(`${at}.mimeType: "${icon.mimeType}" is not one of ${MIME_TYPES.join(", ")}`);
    for (const size of icon.sizes ?? [])
      if (size !== "any" && !SIZE.test(size))
        problems.push(
          `${at}.sizes: "${size}" must be "WIDTHxHEIGHT" in pixels ("48x48") or "any"; put each size in its own entry`,
        );
    if (icon.theme !== undefined && icon.theme !== "light" && icon.theme !== "dark")
      problems.push(`${at}.theme: "${String(icon.theme)}" must be "light" or "dark"`);
  });
  return problems;
}

const isBigEnough = (size: string): boolean => {
  if (size === "any") return true;
  const match = SIZE.exec(size);
  return match !== null && Number(match[1]) >= MIN_ICON_SIDE && Number(match[2]) >= MIN_ICON_SIDE;
};

/** The problems of a presentation, empty when it is fine. */
export function presentationProblems(presentation: McpPresentation): string[] {
  const { title, description, websiteUrl, icons } = presentation;
  const problems: string[] = [];
  if (typeof title !== "string" || title.trim() === "" || title.length > 100)
    problems.push("title: 1 to 100 characters, the name a person knows the product by");
  if (typeof description !== "string" || description.trim() === "" || description.length > 500)
    problems.push("description: 1 to 500 characters on what the server is for");
  if (websiteUrl !== undefined && !isPublicUrl(websiteUrl))
    problems.push(
      `websiteUrl: "${websiteUrl}" must be an absolute https URL (http only for localhost)`,
    );
  if (!Array.isArray(icons) || icons.length === 0) {
    problems.push(
      "icons: give at least one, 48x48 or bigger (a PNG at 48, 96 and 192 pixels covers every client)",
    );
    return problems;
  }
  problems.push(...iconProblems(icons, "icons"));
  if (!icons.some((icon) => (icon.sizes ?? []).some(isBigEnough)))
    problems.push(
      `icons: none is 48x48 or bigger; add one with sizes ["48x48"] or more, or an SVG with sizes ["any"]`,
    );
  const themes = new Set(icons.map((icon) => icon.theme).filter((theme) => theme !== undefined));
  if (themes.size > 0 && !(themes.has("light") && themes.has("dark")))
    problems.push(
      `icons: only the ${[...themes].join(" ")} theme is given; add an icon for the ${themes.has("light") ? "dark" : "light"} theme too (or drop "theme" to use one icon on both)`,
    );
  return problems;
}

/** What assistants ask a tool to declare: a title, and the hints that decide when they stop to ask the person. */
export function conformanceProblems(tools: readonly ToolDefinition[]): string[] {
  const problems: string[] = [];
  for (const tool of tools) {
    const hints = tool.annotations;
    const missing: string[] = [];
    if (!tool.title) missing.push(`title: "Short name for people"`);
    if (typeof hints?.readOnlyHint !== "boolean")
      missing.push("annotations.readOnlyHint: true for a tool that changes nothing, false if not");
    else if (!hints.readOnlyHint) {
      if (typeof hints.destructiveHint !== "boolean")
        missing.push(
          "annotations.destructiveHint: true if it deletes or overwrites, false if it only adds",
        );
      if (typeof hints.idempotentHint !== "boolean")
        missing.push(
          "annotations.idempotentHint: true if repeating the same call changes nothing more",
        );
    }
    if (missing.length > 0) problems.push(`tool "${tool.name}" needs ${missing.join("; ")}`);
  }
  return problems;
}

/** The oldest revision that carries each field. ISO dates compare as text. */
const SINCE_TITLE = "2025-06-18";
/** `outputSchema` and `structuredContent` arrived in the same revision as the title. */
const SINCE_STRUCTURED = SINCE_TITLE;
const SINCE_ICONS = "2025-11-25";

/** Whether the revision defines `outputSchema` and `structuredContent`: 2025-03-26 does not, and a strict client may refuse them. */
export const hasStructuredOutput = (version: string): boolean => version >= SINCE_STRUCTURED;

/** The revision a request speaks: the one in its header, or the oldest when it names none (the spec allows 2025-03-26). */
export const eraOf = (header: string | null): string =>
  header !== null && SUPPORTED_VERSIONS.includes(header)
    ? header
    : (LEGACY_VERSIONS[LEGACY_VERSIONS.length - 1] as string);

/** The server's identity as `version` defines it: older revisions only know name and version (and, later, a title). */
export function serverInfoFor(
  version: string,
  identity: { name: string; version: string },
  presentation: McpPresentation | undefined,
): McpServerInfo {
  if (!presentation || version < SINCE_TITLE)
    return { name: identity.name, version: identity.version };
  if (version < SINCE_ICONS)
    return { name: identity.name, title: presentation.title, version: identity.version };
  return {
    name: identity.name,
    title: presentation.title,
    version: identity.version,
    description: presentation.description,
    ...(presentation.websiteUrl ? { websiteUrl: presentation.websiteUrl } : {}),
    icons: presentation.icons.map(plainIcon),
  };
}

const plainIcon = (icon: ToolIcon): ToolIcon => ({
  src: icon.src,
  ...(icon.mimeType ? { mimeType: icon.mimeType } : {}),
  ...(icon.sizes ? { sizes: [...icon.sizes] } : {}),
  ...(icon.theme ? { theme: icon.theme } : {}),
});

/** The tool as `version` defines it. Before 2025-06-18 the only title is `annotations.title`. */
export function describeToolFor(version: string, tool: ToolDefinition): McpTool {
  const described: McpTool = {
    name: tool.name,
    description: tool.description,
    inputSchema: tool.inputSchema as Record<string, unknown>,
  };
  // Structured content is only promised for object outputs (the spec lets any JSON value, but clients expect an object).
  if (hasStructuredOutput(version) && tool.outputSchema.type === "object")
    described.outputSchema = tool.outputSchema as Record<string, unknown>;
  if (tool.title && version >= SINCE_TITLE) described.title = tool.title;
  if (tool.icons && tool.icons.length > 0 && version >= SINCE_ICONS)
    described.icons = tool.icons.map(plainIcon);
  const annotations: ToolAnnotations & { title?: string } = { ...tool.annotations };
  if (tool.title && version < SINCE_TITLE) annotations.title = tool.title;
  if (Object.keys(annotations).length > 0) described.annotations = annotations;
  return described;
}
