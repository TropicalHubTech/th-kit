import { createToolRegistry } from "@tropicalhubtech/kit-tools";
import { serveMcp } from "@tropicalhubtech/kit-mcp";
import { checkStock, myOrders } from "./stock-tool.ts";

// The same tool objects the assistant uses, served over MCP. Bearer "user-token" is the signed-in caller.
export const registry = createToolRegistry([checkStock, myOrders]);

export const startMcp = () =>
  serveMcp({
    name: "stock-server",
    version: "0.1.0",
    registry,
    authenticate: (request) => {
      const header = request.headers.get("authorization");
      if (header === null) return { principal: null };
      return header === "Bearer user-token" ? { principal: "user-1" } : null;
    },
  });
