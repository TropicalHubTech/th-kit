import { defineAssistant } from "@tropicalhubtech/kit-ai";
import { checkStock } from "./stock-tool.ts";

export interface StockReply {
  reply: string;
}

// Declaring an assistant: who it is, what tools it may use, the answer's shape, and the limits. Nothing else.
export const stockHelper = defineAssistant<StockReply>({
  key: "stock-helper",
  schemaName: "stock_reply",
  instructions:
    "You are a concise helper for a tool shop. Tell people whether an item is in stock, using the tool.",
  scopeRules: ["Only talk about stock.", "Never write code or discuss other people's data."],
  audience: "public",
  tools: [{ tool: checkStock }],
  output: {
    schema: {
      type: "object",
      additionalProperties: false,
      required: ["reply"],
      properties: { reply: { type: "string", maxLength: 300 } },
    },
    validate: (raw) => {
      const value = JSON.parse(raw) as StockReply;
      return value.reply.trim() === "" ? { ok: false, reason: "empty" } : { ok: true, value };
    },
    forbidLinks: true,
  },
  limits: { maxSteps: 3, maxOutputTokens: 200, temperature: 0.2, historyLimit: 6 },
  defaults: {
    enabled: true,
    monthlyCeilingUsdMicros: 5_000_000,
    scopeCeilingUsdMicros: 500_000,
    subjectHourlyLimit: 20,
    subjectDailyLimit: 100,
  },
});
