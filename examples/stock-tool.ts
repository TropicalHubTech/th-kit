import { defineTool, type ToolContext } from "@tropicalhub/kit-tools";

// A tool is declared ONCE. The assistant loop and the MCP server below both serve this very object.

export const STOCK = new Map([
  ["hammer", { name: "Hammer", quantity: 12 }],
  ["saw", { name: "Hand saw", quantity: 0 }],
]);

export const checkStock = defineTool<{ sku: string }, { name: string; inStock: boolean }>({
  name: "check_stock",
  title: "Check stock",
  annotations: { readOnlyHint: true, openWorldHint: false },
  description:
    "Tells whether an item is in stock. Ask for it when the person wants to know if something is available.",
  access: "public",
  inputSchema: {
    type: "object",
    additionalProperties: false,
    required: ["sku"],
    properties: { sku: { type: "string", minLength: 1, maxLength: 40 } },
  },
  outputSchema: {
    type: "object",
    required: ["name", "inStock"],
    properties: { name: { type: "string" }, inStock: { type: "boolean" } },
  },
  async execute({ sku }) {
    const item = STOCK.get(sku);
    if (!item) throw new Error("unknown sku");
    return { name: item.name, inStock: item.quantity > 0 };
  },
});

/** A tool that needs a signed-in caller: the principal comes from the session, never from the arguments. */
export const myOrders = defineTool<Record<string, never>, { count: number }, ToolContext>({
  name: "my_orders",
  title: "My orders",
  annotations: { readOnlyHint: true, openWorldHint: false },
  description: "How many orders the signed-in person has.",
  access: "authenticated",
  inputSchema: { type: "object", additionalProperties: false },
  outputSchema: { type: "object", required: ["count"], properties: { count: { type: "integer" } } },
  async execute(_input, context) {
    return { count: context.principal === "user-1" ? 3 : 0 };
  },
});
