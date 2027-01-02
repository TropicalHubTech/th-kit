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

/**
 * Whether a call waits for a person's decision before `execute` runs in the assistant loop (`kit-ai`). `true` asks for
 * every valid call; a function receives the validated input and the context, and answers whether this call needs it.
 * The MCP server refuses a registry with an approval-gated tool, because MCP has no approval step.
 */
export type ToolApproval<Input = any, Context extends ToolContext = ToolContext> =
  | boolean
  | ((input: Input, context: Context) => boolean | Promise<boolean>);

/** `"48x48"` for a size a raster file really has, `"any"` for a scalable format. */
export type ToolIconSize = `${number}x${number}` | "any";

/** An icon an interface can show next to a tool or a server (the shape the MCP spec calls `Icon`). */
export interface ToolIcon {
  /** An absolute https URL, or a `data:` URI with base64 image data. */
  src: string;
  /** What the file is; clients must draw PNG and JPEG, and should draw SVG and WebP. */
  mimeType?: "image/png" | "image/jpeg" | "image/webp" | "image/svg+xml";
  /** One entry per size the file really has. */
  sizes?: readonly ToolIconSize[];
  /** The background it was drawn for: `light` for a light background, `dark` for a dark one. */
  theme?: "light" | "dark";
}

/**
 * What an assistant may assume about a tool before it calls it. The MCP spec calls all of them hints: an assistant uses them to
 * decide when to ask the person, never as a guarantee. Defaults when absent: not read-only, destructive, not idempotent, open world.
 */
export interface ToolAnnotations {
  /** The tool changes nothing. */
  readOnlyHint?: boolean;
  /** The tool may delete or overwrite (true), or only adds (false). Meaningful only when it is not read-only. */
  destructiveHint?: boolean;
  /** Calling it again with the same arguments has no further effect. Meaningful only when it is not read-only. */
  idempotentHint?: boolean;
  /** The tool reaches the outside world (the web, other people's systems), or only what this server owns (false). */
  openWorldHint?: boolean;
}

/** What one execution carries besides the caller's context. */
export interface ToolExecution {
  /** Aborted when nobody waits for the result any more (the caller gave up, a deadline passed): stop, and write nothing else. */
  signal: AbortSignal;
}

export interface ToolDefinition<Input = any, Output = any, Context extends ToolContext = any> {
  /** snake_case, 3 to 41 characters; unique in a registry. */
  name: string;
  /** What a person reads in the list of tools, in their language. Without it the name is shown. */
  title?: string;
  /** Shown next to the title by clients that draw icons. */
  icons?: readonly ToolIcon[];
  /** Hints for the assistant about the effect of the tool; sent to MCP clients. */
  annotations?: ToolAnnotations;
  /** For the model or the remote agent: what it does and when to use it. */
  description: string;
  access: ToolAccess;
  /** Ask a person before the assistant loop runs this call. Enforced only by `kit-ai`; `runTool` and MCP do not pause. */
  approve?: ToolApproval<Input, Context>;
  /** An object schema with `additionalProperties: false`. */
  inputSchema: JsonSchema;
  /** Checked on what `execute` returns. With `additionalProperties: false` a field the schema does not list fails the call (`bad_output`) instead of leaving the tool. */
  outputSchema: JsonSchema;
  /** `execution` comes only from a caller that can give up on the call. */
  execute(input: Input, context: Context, execution?: ToolExecution): Promise<Output>;
}

/** What the model (or the remote client) sees of a tool. */
export interface ToolSpec {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
}

const NAME = /^[a-z][a-z0-9_]{2,40}$/;
const HINTS = ["readOnlyHint", "destructiveHint", "idempotentHint", "openWorldHint"];

/** Declares a tool and checks the declaration now: an incomplete one throws with the fix, at boot instead of at the first call. */
export function defineTool<Input, Output, Context extends ToolContext = ToolContext>(
  definition: ToolDefinition<Input, Output, Context>,
): ToolDefinition<Input, Output, Context> {
  const who = `tool "${definition.name}"`;
  if (!NAME.test(definition.name))
    throw new Error(`${who}: the name must be snake_case, 3 to 41 characters`);
  if (definition.description.trim() === "")
    throw new Error(`${who}: a description for the model is required`);
  if (definition.title !== undefined && definition.title.trim() === "")
    throw new Error(`${who}: the title must not be empty; leave it out to show the name`);
  const hints = definition.annotations;
  if (hints) {
    for (const [hint, value] of Object.entries(hints))
      if (!HINTS.includes(hint) || typeof value !== "boolean")
        throw new Error(`${who}: annotations take only ${HINTS.join(", ")}, each true or false`);
    if (hints.readOnlyHint && (hints.destructiveHint || hints.idempotentHint))
      throw new Error(
        `${who}: a read-only tool changes nothing, so destructiveHint and idempotentHint must be left out`,
      );
  }
  if (definition.access !== "public" && definition.access !== "authenticated")
    throw new Error(`${who}: declare access as "public" or "authenticated"`);
  if (
    definition.approve !== undefined &&
    typeof definition.approve !== "boolean" &&
    typeof definition.approve !== "function"
  )
    throw new Error(`${who}: approve must be true, false or a function that decides per call`);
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

export type ToolFailure = "forbidden" | "bad_input" | "failed" | "bad_output" | "refused";

/** Shared by every copy of this package that ends up installed, which `instanceof` is not. */
const REFUSAL = Symbol.for("@tropicalhub/kit-tools/refusal");

/**
 * Thrown by `execute` to refuse a call on purpose and say why: `throw new ToolRefusal("This project does not exist.")`.
 * The message reaches whoever called (the model, the remote agent and, through them, maybe a person), so write it for them and put
 * nothing in it they may not see. It is the only thing thrown by a tool that does: any other error answers `failed` and says nothing.
 */
export class ToolRefusal extends Error {
  readonly [REFUSAL] = true;
  constructor(message: string) {
    super(message);
    if (message.trim() === "")
      throw new Error("ToolRefusal: write the message the caller will read, it cannot be empty.");
    this.name = "ToolRefusal";
  }
}

const isRefusal = (error: unknown): error is ToolRefusal =>
  typeof error === "object" && error !== null && (error as ToolRefusal)[REFUSAL] === true;

/**
 * Whether this call waits for a person's decision in the assistant loop. The input is expected to be valid (the loop
 * checks access and input first, so an invalid call fails without asking anyone). A predicate that throws fails closed.
 */
export async function needsApproval<Input, Context extends ToolContext>(
  tool: Pick<ToolDefinition<Input, unknown, Context>, "approve">,
  input: Input,
  context: Context,
): Promise<boolean> {
  const approval = tool.approve;
  if (approval === undefined || approval === false) return false;
  if (approval === true) return true;
  try {
    return Boolean(await approval(input, context));
  } catch {
    return true;
  }
}

export type ToolRunResult =
  | { ok: true; output: unknown }
  | {
      ok: false;
      reason: ToolFailure;
      /** Only with `explain: true`. */
      problems?: string[];
      /** Only with `refused`: what the tool chose to say. */
      message?: string;
    };

export interface RunToolOptions {
  /** Add the list of schema problems to a `bad_input` result (for developers and remote agents; never for end users). */
  explain?: boolean;
  /**
   * Told why a call answered `failed` (what `execute` threw) or `bad_output` (the schema problems, never the values): the caller
   * never learns it, so without this nobody does. A `ToolRefusal` is an answer, not a failure: it is not told here.
   */
  onError?: (error: unknown) => void;
  /** Given to `execute`, so a long tool can stop with the caller. */
  signal?: AbortSignal | undefined;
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
  const report = (error: unknown) => {
    try {
      options.onError?.(error);
    } catch {
      // A broken hook must not change the answer.
    }
  };
  let output: unknown;
  try {
    output = await tool.execute(
      input,
      context,
      options.signal ? { signal: options.signal } : undefined,
    );
  } catch (error) {
    if (isRefusal(error)) return { ok: false, reason: "refused", message: error.message };
    report(error);
    return { ok: false, reason: "failed" };
  }
  if (!isValid(tool.outputSchema, output)) {
    if (options.onError)
      report(
        new Error(
          `tool "${tool.name}" answered outside its output schema: ${checkSchema(tool.outputSchema, output).join("; ")}`,
        ),
      );
    return { ok: false, reason: "bad_output" };
  }
  return { ok: true, output };
}
