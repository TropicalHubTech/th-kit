import {
  defineTool,
  type JsonSchema,
  type ToolAccess,
  type ToolAnnotations,
  type ToolApproval,
  type ToolDefinition,
} from "@tropicalhub/kit-tools";
import type { McpTool, McpToolResult } from "./protocol.ts";

// Internal helpers shared by the MCP client and its fake: validating what a remote server lists, adapting it to a
// `ToolDefinition` and reading what a remote call returned.

export type McpClientErrorKind =
  | "auth"
  | "timeout"
  | "unavailable"
  | "protocol"
  | "invalid_response"
  | "tool_error"
  | "not_found"
  | "configuration";

export class McpClientError extends Error {
  readonly kind: McpClientErrorKind;
  readonly status?: number;
  readonly code?: number;
  constructor(
    kind: McpClientErrorKind,
    message: string,
    details: { cause?: unknown; status?: number; code?: number } = {},
  ) {
    super(message, details.cause === undefined ? undefined : { cause: details.cause });
    this.name = "McpClientError";
    this.kind = kind;
    if (details.status !== undefined) this.status = details.status;
    if (details.code !== undefined) this.code = details.code;
  }
}

export interface ToolMappingOptions {
  /** Remote tool names to expose; absent exposes every tool the server lists. */
  allow?: readonly string[];
  /** Prefix added to every exposed tool name. */
  prefix?: string;
  /** Map a remote tool name to its exposed name (overrides prefix for that tool). */
  rename?: Readonly<Record<string, string>>;
  /** Access of the exposed tools. Default `"authenticated"`, so a public assistant cannot use the connection's credentials by accident. */
  access?: ToolAccess;
  /** Ask a person before a remote tool runs in `kit-ai`; return `true`, `false`, a predicate or `undefined` for no gate. */
  approve?: (tool: McpTool) => ToolApproval | undefined;
}

export const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

export function checkMappingOptions(options: ToolMappingOptions, label: string): void {
  const fail = (problem: string): never => {
    throw new McpClientError("configuration", `${label}: ${problem}`);
  };
  if (options.allow !== undefined) {
    if (!Array.isArray(options.allow) || options.allow.length === 0)
      fail("allow must name at least one remote tool");
    const seen = new Set<string>();
    for (const name of options.allow) {
      if (typeof name !== "string" || name.trim() === "")
        fail("allow takes non-empty remote tool names");
      if (seen.has(name)) fail(`allow names "${name}" twice`);
      seen.add(name);
    }
  }
  if (options.prefix !== undefined && typeof options.prefix !== "string")
    fail("prefix must be a string");
  if (options.rename !== undefined) {
    if (!isRecord(options.rename)) fail("rename must be an object of remote name to local name");
    for (const [from, to] of Object.entries(options.rename)) {
      if (from.trim() === "" || typeof to !== "string" || to.trim() === "")
        fail("rename takes non-empty remote names and local names");
    }
  }
  if (
    options.access !== undefined &&
    options.access !== "public" &&
    options.access !== "authenticated"
  )
    fail('access must be "public" or "authenticated"');
  if (options.approve !== undefined && typeof options.approve !== "function")
    fail("approve must be a function that maps a remote tool to an approval");
}

const HINTS = ["readOnlyHint", "destructiveHint", "idempotentHint", "openWorldHint"] as const;

/** Turns an untrusted `tools/list` entry into the shape this client exposes, or fails with the remote tool in the message. */
export function normalizeRemoteTool(value: unknown, label: string): McpTool {
  if (!isRecord(value) || typeof value.name !== "string" || value.name.trim() === "")
    throw new McpClientError(
      "invalid_response",
      `${label}: tools/list returned a tool without a name`,
    );
  const rawSchema = isRecord(value.inputSchema) ? value.inputSchema : {};
  const properties = isRecord(rawSchema.properties) ? rawSchema.properties : undefined;
  const inputSchema: Record<string, unknown> = { ...rawSchema };
  delete inputSchema.type;
  delete inputSchema.additionalProperties;
  delete inputSchema.properties;
  inputSchema.type = "object";
  inputSchema.additionalProperties = false;
  if (properties) inputSchema.properties = properties;
  const title =
    typeof value.title === "string" && value.title.trim() !== "" ? value.title.trim() : undefined;
  const description =
    typeof value.description === "string" && value.description.trim() !== ""
      ? value.description
      : (title ?? value.name);
  const annotations: Record<string, unknown> = {};
  if (isRecord(value.annotations)) {
    for (const hint of HINTS)
      if (typeof value.annotations[hint] === "boolean") annotations[hint] = value.annotations[hint];
    if (typeof value.annotations.title === "string" && value.annotations.title.trim() !== "")
      annotations.title = value.annotations.title;
    if (annotations.readOnlyHint === true) {
      delete annotations.destructiveHint;
      delete annotations.idempotentHint;
    }
  }
  const icons = Array.isArray(value.icons)
    ? (value.icons as NonNullable<McpTool["icons"]>)
    : undefined;
  return {
    name: value.name,
    description,
    inputSchema,
    ...(title ? { title } : {}),
    ...(icons ? { icons } : {}),
    ...(isRecord(value.outputSchema) ? { outputSchema: value.outputSchema } : {}),
    ...(Object.keys(annotations).length > 0
      ? { annotations: annotations as NonNullable<McpTool["annotations"]> }
      : {}),
  };
}

function localNameOf(raw: McpTool, options: ToolMappingOptions): string {
  return options.rename?.[raw.name] ?? `${options.prefix ?? ""}${raw.name}`;
}

/** Contains the exposure and input schema of one remote tool in a `defineTool` declaration. */
export function toolDefinitionOf(
  raw: McpTool,
  options: ToolMappingOptions,
  invoke: (input: unknown) => Promise<unknown>,
  label: string,
): ToolDefinition {
  const outputSchema: JsonSchema =
    isRecord(raw.outputSchema) && raw.outputSchema.type !== undefined
      ? (raw.outputSchema as JsonSchema)
      : { type: "object" };
  const annotations: ToolAnnotations = {};
  if (raw.annotations) {
    for (const hint of HINTS)
      if (typeof raw.annotations[hint] === "boolean") annotations[hint] = raw.annotations[hint];
    if (annotations.readOnlyHint === true) {
      delete annotations.destructiveHint;
      delete annotations.idempotentHint;
    }
  }
  const approve = options.approve?.(raw);
  const definition: ToolDefinition = {
    name: localNameOf(raw, options),
    ...(raw.title ? { title: raw.title } : {}),
    ...(raw.icons ? { icons: raw.icons } : {}),
    ...(Object.keys(annotations).length > 0 ? { annotations } : {}),
    description: raw.description,
    access: options.access ?? "authenticated",
    inputSchema: raw.inputSchema as JsonSchema,
    outputSchema,
    ...(approve === undefined ? {} : { approve }),
    execute: async (input: unknown) => invoke(input),
  };
  try {
    return defineTool(definition);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new McpClientError(
      "configuration",
      `${label}: ${message}. Use rename to map remote tool "${raw.name}" to a valid local name.`,
    );
  }
}

/** Reads what the remote tool answered: structured content when present, else text or JSON text. */
export function readRemoteOutput(raw: McpTool, value: unknown, label: string): unknown {
  if (!isRecord(value))
    throw new McpClientError("invalid_response", `${label}: tool call answered outside JSON-RPC`);
  const result = value as unknown as McpToolResult;
  const content = Array.isArray(result.content) ? result.content : [];
  const text = content
    .filter(isRecord)
    .filter((piece) => piece.type === "text" && typeof piece.text === "string")
    .map((piece) => piece.text as string)
    .join("\n");
  if (result.isError === true)
    throw new McpClientError(
      "tool_error",
      `${label}: tool "${raw.name}" failed${text.trim() === "" ? "" : `: ${text}`}`,
    );
  if (result.structuredContent !== undefined) return result.structuredContent;
  const hasSchema = isRecord(raw.outputSchema) && raw.outputSchema.type !== undefined;
  const outputType = isRecord(raw.outputSchema) ? raw.outputSchema.type : undefined;
  if (hasSchema && outputType === "string") return text;
  if (text.trim() !== "") {
    try {
      const parsed = JSON.parse(text) as unknown;
      if (hasSchema) return parsed;
      if (typeof parsed === "object" && parsed !== null) return parsed;
    } catch {
      // Not JSON: the text is the answer.
    }
  }
  return { text };
}
