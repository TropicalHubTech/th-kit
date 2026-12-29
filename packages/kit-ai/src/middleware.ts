import type { ToolContext, ToolDefinition } from "@tropicalhub/kit-tools";
import type { ToolRun } from "./loop.ts";
import type { CompletionRequest, CompletionResult, ToolCall } from "./types.ts";

// Declarative middleware around model calls and tool calls inside the kit-ai loop: observe, transform or block, in order.

export interface MiddlewareModelContext {
  step: number;
  request: CompletionRequest;
  signal?: AbortSignal;
}

export interface MiddlewareToolContext {
  step: number;
  call: ToolCall;
  tool: ToolDefinition;
  input: unknown;
  context: ToolContext;
}

export interface AiMiddleware {
  name: string;
  /** May return a changed request or `{ block: reason }` to stop the loop before the paid call. */
  beforeModel?:
    | ((context: MiddlewareModelContext) => CompletionRequest | { block: string } | void)
    | ((context: MiddlewareModelContext) => Promise<CompletionRequest | { block: string } | void>);
  /** Told after the provider answered (cost and usage already counted). */
  afterModel?:
    | ((context: MiddlewareModelContext & { completion: CompletionResult }) => void)
    | ((context: MiddlewareModelContext & { completion: CompletionResult }) => Promise<void>);
  /** May replace the validated input (checked again by runTool) or `{ block: reason }` to deny the call. */
  beforeTool?:
    | ((context: MiddlewareToolContext) => { input?: unknown; block?: string } | void)
    | ((context: MiddlewareToolContext) => Promise<{ input?: unknown; block?: string } | void>);
  afterTool?:
    | ((context: MiddlewareToolContext & { run: ToolRun }) => void)
    | ((context: MiddlewareToolContext & { run: ToolRun }) => Promise<void>);
}
