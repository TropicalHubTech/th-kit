import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, beforeAll, expect, test } from "bun:test";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { isLeavingDocument, openFreshDocument } from "./fresh-document.ts";
import { createQuickSignInClient, type QuickSignInClientOptions } from "./quick-sign-in-client.ts";
import { useQuickSignIn } from "./quick-sign-in-react.ts";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
beforeAll(() => GlobalRegistrator.register({ url: "https://app.example.test/login" }));
afterAll(() => GlobalRegistrator.unregister());

const PEOPLE = [
  { id: "1", name: "Zo\u00eb First", email: "one@example.test" },
  { id: "2", name: "Second Person", email: "two@example.test" },
];
const refused = (status: number, code: string) =>
  Response.json({ error: { code, message: "no" } }, { status });

function setup(options: Partial<QuickSignInClientOptions> = {}) {
  const opened: string[] = [];
  const posted: unknown[] = [];
  let answer = () => Response.json({ account: PEOPLE[0] });
  const client = createQuickSignInClient({
    destination: "/home",
    open: (path) => opened.push(path),
    fetch: async (_url, init) => {
      if (init?.method !== "POST") return Response.json({ people: PEOPLE });
      posted.push(JSON.parse(String(init.body)));
      return answer();
    },
    ...options,
  });
  return { client, opened, posted, refuseWith: (next: () => Response) => (answer = next) };
}

test("the search finds by name or e-mail, whatever the case and the accents", async () => {
  const { client } = setup();
  await client.load();
  const found = (query: string) => {
    client.search(query);
    return client.getSnapshot().people.map(({ id }) => id);
  };
  expect(found("first ZOE")).toEqual(["1"]);
  expect(found("two@")).toEqual(["2"]);
  expect(found("nobody")).toEqual([]);
  expect(found(" ")).toEqual(["1", "2"]);
});

test("a double click signs in once, and stays busy until the new document opens", async () => {
  const { client, opened, posted } = setup({ initialPeople: PEOPLE });
  await Promise.all([client.enter("1"), client.enter("2")]);
  expect(posted).toEqual([{ accountId: "1" }]);
  expect(opened).toEqual(["/home"]);
  expect(client.getSnapshot().enteringId).toBe("1");
});

test("a refusal says whose it was and lets the person choose again", async () => {
  const { client, opened, refuseWith } = setup({ initialPeople: PEOPLE });
  refuseWith(() => refused(401, "unauthenticated"));
  await client.enter("2");
  expect(client.getSnapshot()).toMatchObject({
    enteringId: null,
    error: { code: "unauthenticated", accountId: "2" },
  });
  expect(opened).toEqual([]);
});

test("where it does not exist the screen is told so, apart from a list that failed to load", async () => {
  const missing = setup({ fetch: async () => new Response("not found", { status: 404 }) });
  await missing.client.load();
  expect(missing.client.getSnapshot()).toMatchObject({ status: "off", error: null });
  // An application that answers its page to every address it does not know.
  const page = setup({ fetch: async () => new Response("<!doctype html>") });
  await page.client.load();
  expect(page.client.getSnapshot().status).toBe("off");
  await page.client.enter("1");
  expect(page.opened).toEqual([]);
  const failing = setup({ fetch: () => Promise.reject(new Error("offline")) });
  await failing.client.load();
  expect(failing.client.getSnapshot()).toMatchObject({
    status: "failed",
    error: { code: "network", accountId: null },
  });
});

test("the hook reads the list once and follows the search", async () => {
  const { client } = setup();
  function Names() {
    const { status, people } = useQuickSignIn(client);
    return createElement("p", null, `${status}:${people.map(({ id }) => id).join()}`);
  }
  const host = document.createElement("div");
  const root = createRoot(host);
  await act(async () => root.render(createElement(Names)));
  expect(host.textContent).toBe("ready:1,2");
  act(() => client.search("second"));
  expect(host.textContent).toBe("ready:2");
  act(() => root.unmount());
});

test("a new document opens only on this origin, and refusals of the old one are known to be late", () => {
  const { location } = window;
  const opened: string[] = [];
  let reloads = 0;
  Object.defineProperty(window, "location", {
    configurable: true,
    value: {
      href: location.href,
      origin: location.origin,
      protocol: location.protocol,
      reload: () => (reloads += 1),
      replace: (address: string) => opened.push(address),
    },
  });
  try {
    for (const path of [
      "/home?tab=1",
      "https://elsewhere.example/",
      "//elsewhere.example",
      "javascript:alert(1)",
    ])
      openFreshDocument(path);
    expect(opened).toEqual(["https://app.example.test/home?tab=1", "/", "/", "/"]);
    expect(reloads).toBe(0);
    openFreshDocument("/login#home");
    expect(reloads).toBe(1);
    expect(isLeavingDocument()).toBe(true);
    window.dispatchEvent(new Event("pagehide"));
    expect(isLeavingDocument()).toBe(false);
  } finally {
    Object.defineProperty(window, "location", { configurable: true, value: location });
  }
});
