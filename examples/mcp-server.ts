import { createToolRegistry } from "@tropicalhub/kit-tools";
import { serveMcp } from "@tropicalhub/kit-mcp";
import { checkStock, myOrders } from "./stock-tool.ts";

// The same tool objects the assistant uses, served over MCP. Bearer "user-token" is the signed-in caller.
export const registry = createToolRegistry([checkStock, myOrders]);

export const startMcp = () =>
  serveMcp({
    name: "stock-server",
    version: "0.1.0",
    // How the server looks in an assistant's list of connectors. A PNG at 48, 96 and 192 pixels covers every client.
    presentation: {
      title: "Stock",
      description: "Check whether an item is in stock and see your own orders.",
      websiteUrl: "https://stock.example.com",
      icons: [48, 96, 192].map((side) => ({
        src: `https://stock.example.com/brand/mark-${side}.png`,
        mimeType: "image/png" as const,
        sizes: [`${side}x${side}` as const],
      })),
    },
    registry,
    authenticate: (request) => {
      const header = request.headers.get("authorization");
      if (header === null) return { principal: null };
      return header === "Bearer user-token" ? { principal: "user-1" } : null;
    },
  });
