import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, beforeAll, expect, test } from "bun:test";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { createChatController } from "./controller.ts";
import { ChatProvider, useChat, type UseChatResult } from "./react.ts";
import { createFakeChatClient } from "./testing.ts";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
beforeAll(() => GlobalRegistrator.register());
afterAll(() => GlobalRegistrator.unregister());

test("useChat exposes the controller state and actions inside ChatProvider", async () => {
  const controller = createChatController(
    createFakeChatClient({ script: [{ status: "complete", text: "Hello from the fake." }] }),
  );
  let seen: UseChatResult | null = null;
  function Panel() {
    seen = useChat();
    return createElement("p", null, seen.state.turns[0]?.assistantText ?? "empty");
  }
  const host = document.createElement("div");
  const root = createRoot(host);
  await act(async () => {
    root.render(createElement(ChatProvider, { controller }, createElement(Panel)));
  });
  expect(host.textContent).toBe("empty");
  await act(async () => {
    await seen!.send("hi", { reference: "r1" });
  });
  expect(seen!.state.isStreaming).toBe(false);
  expect(seen!.state.turns[0]?.assistantText).toBe("Hello from the fake.");
  expect(host.textContent).toBe("Hello from the fake.");
  await act(async () => {
    root.unmount();
  });
});
