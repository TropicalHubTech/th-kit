import { isValid, checkSchema, type JsonSchema } from "./schema.ts";

// The tool declaration, written once and served twice: the assistant's tool-use loop and the MCP server both take a
// `ToolDefinition` and both run it through `runTool`, so a tool is refused (or answered) identically on either door.
// A tool reads on behalf of the caller: `context.principal` comes from the session, never from anything the model or the
// remote client wrote, and `execute` must return only what that principal may see.

/** `public`: anyone. `authenticated`: only a call that carries a principal. */
export type ToolAccess = "public" | "authenticated";

/** What every call carries. Extend it (`interface MyContext extends ToolContext { db: Db }`) for what your tools need. */
export interface ToolContext {
  /** Who the call acts for (a user id, a token subject); null for an anonymous caller. */
  principal: string | null;
}

export interface ToolDefinition<Input = any, Output = any, Context extends ToolContext = any> {
  /** snake_case, 3 to 41 characters; unique in a registry. */
  name: string;
  /** For the model or the remote agent: what it does and when to use it. */
  description: string;
  access: ToolAccess;
  /** An object schema with `additionalProperties: false`. */
  inputSchema: JsonSchema;
  /** Checked on what `execute` returns. With `additionalProperties: false` a field the schema does not list fails the call (`bad_output`) instead of leaving the tool. */
  outputSchema: JsonSchema;
  execute(input: Input, context: Context): Promise<Output>;
}

/** What the model (or the remote client) sees of a tool. */
export interface ToolSpec {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
}

const NAME = /^[a-z][a-z0-9_]{2,40}$/;

/** Declares a tool and checks the declaration now: an incomplete one throws with the fix, at boot instead of at the first call. */
export function defineTool<Input, Output, Context extends ToolContext = ToolContext>(
  definition: ToolDefinition<Input, Output, Context>,
): ToolDefinition<Input, Output, Context> {
  const who = `tool "${definition.name}"`;
  if (!NAME.test(definition.name))
    throw new Error(`${who}: the name must be snake_case, 3 to 41 characters`);
  if (definition.description.trim() === "")
    throw new Error(`${who}: a description for the model is required`);
  if (definition.access !== "public" && definition.access !== "authenticated")
    throw new Error(`${who}: declare access as "public" or "authenticated"`);
  if (definition.inputSchema.type !== "object")
    throw new Error(`${who}: the input schema must describe an object`);
  if (definition.inputSchema.additionalProperties !== false)
    throw new Error(`${who}: the input schema must set additionalProperties to false`);
  if (!definition.outputSchema.type) throw new Error(`${who}: an output schema is required`);
  if (typeof definition.execute !== "function") throw new Error(`${who}: execute is required`);
  return definition;
}

export interface ToolRegistry {
  get(name: string): ToolDefinition | undefined;
  names(): string[];
  /** All tools, in declaration order. */
  all(): readonly ToolDefinition[];
  specs(names?: readonly string[]): ToolSpec[];
}

/** Names are unique: two tools with one name, even identical ones, are a mistake and stop the boot. */
export function createToolRegistry(tools: readonly ToolDefinition[]): ToolRegistry {
  const byName = new Map<string, ToolDefinition>();
  for (const tool of tools) {
    if (byName.has(tool.name)) throw new Error(`tool "${tool.name}" is declared twice`);
    byName.set(tool.name, tool);
  }
  const list = [...byName.values()];
  return {
    get: (name) => byName.get(name),
    names: () => [...byName.keys()],
    all: () => list,
    specs: (names) =>
      list
        .filter((tool) => !names || names.includes(tool.name))
        .map((tool) => ({
          name: tool.name,
          description: tool.description,
          inputSchema: tool.inputSchema as Record<string, unknown>,
        })),
  };
}

export type ToolFailure = "forbidden" | "bad_input" | "failed" | "bad_output";

export type ToolRunResult =
  | { ok: true; output: unknown }
  | { ok: false; reason: ToolFailure; /** Only with `explain: true`. */ problems?: string[] };

export interface RunToolOptions {
  /** Add the list of schema problems to a `bad_input` result (for developers and remote agents; never for end users). */
  explain?: boolean;
}

/** The one place a tool runs: authorisation, input check, execution, output check. */
export async function runTool(
  tool: ToolDefinition,
  input: unknown,
  context: ToolContext,
  options: RunToolOptions = {},
): Promise<ToolRunResult> {
  if (tool.access === "authenticated" && context.principal === null)
    return { ok: false, reason: "forbidden" };
  if (!isValid(tool.inputSchema, input))
    return options.explain
      ? { ok: false, reason: "bad_input", problems: checkSchema(tool.inputSchema, input) }
      : { ok: false, reason: "bad_input" };
  let output: unknown;
  try {
    output = await tool.execute(input, context);
  } catch {
    return { ok: false, reason: "failed" };
  }
  if (!isValid(tool.outputSchema, output)) return { ok: false, reason: "bad_output" };
  return { ok: true, output };
}
