import { expect, test } from "bun:test";
import { askForTools } from "@tropicalhub/kit-ai";
import { createChatClient } from "@tropicalhub/kit-chat/client";
import { createChatController } from "@tropicalhub/kit-chat/controller";
import { createDemoAgentKit } from "./agent-kit.ts";

test("agent kit: RAG tool, approval-gated refund and durable chat end to end", async () => {
  const kit = await createDemoAgentKit();
  await kit.rag.index("ana", [
    {
      id: "refund-policy",
      text: "Returns are accepted within thirty days with the receipt. Refunds take five business days.",
    },
  ]);
  kit.provider.script(
    askForTools({ name: "similarity_search", input: { query: "refund policy" } }),
    { reply: "Returns are accepted within thirty days." },
    askForTools({ name: "issue_refund", input: { amount: 20 } }),
    { reply: "The refund was issued." },
  );
  const client = createChatClient({
    url: "http://app.test/chat",
    headers: { "x-owner": "ana" },
    fetch: (async (input: RequestInfo | URL, init?: RequestInit) => {
      const response = await kit.chatServer.fetch(new Request(String(input), init));
      return response ?? new Response(null, { status: 404 });
    }) as typeof fetch,
  });
  const controller = createChatController(client);

  const first = await controller.send("What is the refund policy?", { reference: "kit-1" });
  expect(first).toMatchObject({
    status: "completed",
    turn: {
      assistantText: "Returns are accepted within thirty days.",
      toolRuns: [{ name: "similarity_search", outcome: "ok" }],
    },
  });

  const paused = await controller.send("Refund 20.", { reference: "kit-2" });
  expect(paused).toMatchObject({ status: "approval_required" });
  const approval = controller.getState().conversation?.pending?.approvals?.[0];
  expect(approval).toMatchObject({ tool: "issue_refund", input: { amount: 20 } });
  expect(kit.refunded).toEqual([]);
  const decided = await controller.decide([
    { callId: approval!.callId, decision: "approve", decidedBy: "ana" },
  ]);
  expect(decided).toMatchObject({
    status: "completed",
    turn: { assistantText: "The refund was issued.", status: "complete" },
  });
  expect(kit.refunded).toEqual([20]);
  expect(controller.getState().turns).toHaveLength(2);
});
