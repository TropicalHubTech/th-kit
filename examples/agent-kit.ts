// The Agent Kit example: one support assistant with a RAG tool and an approval-gated refund, a durable chat with an SSE
// endpoint, and the framework-free client/controller. It runs offline with the kit-ai and kit-rag fakes.
import {
  createFakeProvider,
  createMemoryLedger,
  defineAssistant,
  defineTool,
  provisionAssistants,
  schema,
  type ToolContext,
} from "@tropicalhub/kit-ai";
import { createChat } from "@tropicalhub/kit-chat";
import { createChatServer } from "@tropicalhub/kit-chat/server";
import { createMemoryChatStore } from "@tropicalhub/kit-chat/testing";
import {
  createFakeEmbeddingProvider,
  createMemoryVectorStore,
  createRag,
  similaritySearchTool,
} from "@tropicalhub/kit-rag";

export const replySchema = schema.object({
  reply: schema.string({ maxLength: 400 }),
});
export type Reply = { reply: string };
type Context = ToolContext;

export interface AgentKit {
  readonly provider: ReturnType<typeof createFakeProvider>;
  readonly ledger: ReturnType<typeof createMemoryLedger>;
  readonly rag: ReturnType<typeof createRag>;
  readonly chat: ReturnType<typeof createChat<ToolContext>>;
  readonly chatServer: ReturnType<typeof createChatServer<Context>>;
  readonly refunded: number[];
}

export async function createDemoAgentKit(): Promise<AgentKit> {
  const refunded: number[] = [];
  const rag = createRag({
    provider: createFakeEmbeddingProvider(),
    store: createMemoryVectorStore(),
  });
  const search = similaritySearchTool(rag, {
    scope: (context) => context.principal ?? "",
  });
  const issueRefund = defineTool<{ amount: number }, { refunded: number }>({
    name: "issue_refund",
    title: "Issue a refund",
    description: "Refunds an order after a person approves it.",
    access: "authenticated",
    approve: true,
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["amount"],
      properties: { amount: { type: "integer", minimum: 1 } },
    },
    outputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["refunded"],
      properties: { refunded: { type: "integer" } },
    },
    execute: async ({ amount }) => {
      refunded.push(amount);
      return { refunded: amount };
    },
  });
  const supportAgent = defineAssistant<Reply>({
    key: "support-agent",
    schemaName: "support_reply",
    instructions:
      "You answer questions about orders and refunds using the knowledge base and tools.",
    scopeRules: ["Never write code.", "Never promise a refund without the tool."],
    audience: "authenticated",
    tools: [{ tool: search }, { tool: issueRefund }],
    output: {
      schema: replySchema.schema,
      validate: (raw) => {
        try {
          return { ok: true, value: replySchema.parseJson(raw) };
        } catch {
          return { ok: false, reason: "bad_shape" };
        }
      },
    },
    limits: { maxSteps: 4, maxOutputTokens: 300, temperature: 0.2, historyLimit: 6 },
    defaults: {
      enabled: true,
      monthlyCeilingUsdMicros: 5_000_000,
      scopeCeilingUsdMicros: 1_000_000,
      subjectHourlyLimit: 50,
      subjectDailyLimit: 100,
    },
  });
  const provider = createFakeProvider();
  const ledger = createMemoryLedger();
  await provisionAssistants(ledger, [supportAgent]);
  const chat = createChat({
    assistant: supportAgent,
    store: createMemoryChatStore(),
    provider,
    ledger,
    text: (value) => value.reply,
  });
  const chatServer = createChatServer({
    chat,
    authenticate: (request) => {
      const owner = request.headers.get("x-owner");
      return owner ? { ownerId: owner, context: { principal: owner } } : null;
    },
  });
  return { provider, ledger, rag, chat, chatServer, refunded };
}
