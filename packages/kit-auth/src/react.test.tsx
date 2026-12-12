import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { createFakeAuthClient } from "./fake-client.ts";
import { AuthProvider, useAuth } from "./react.ts";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
beforeAll(() => GlobalRegistrator.register());
afterAll(() => GlobalRegistrator.unregister());

function Status() {
  const { state } = useAuth();
  return createElement("span", null, state.status);
}

describe("react hooks", () => {
  test("the screen follows the client: it asks who is signed in once and re-renders on each change", async () => {
    const client = createFakeAuthClient();
    const host = document.createElement("div");
    const root = createRoot(host);
    await act(async () => {
      root.render(createElement(AuthProvider, { client }, createElement(Status)));
    });
    expect(host.textContent).toBe("signed-out");
    await act(async () => {
      await client.requestCode("owner@example.test");
    });
    expect(host.textContent).toBe("code-sent");
    await act(async () => {
      await client.verifyCode({ email: "owner@example.test", code: "12345678" });
    });
    expect(host.textContent).toBe("signed-in");
    expect(client.calls.filter((call) => call.path === "/session")).toHaveLength(1);
    act(() => root.unmount());
  });
});
