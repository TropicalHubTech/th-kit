import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, beforeAll, expect, test } from "bun:test";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { createAccessCodeClient, type AccessCodeClientOptions } from "./access-code-client.ts";
import { useAccessCode } from "./access-code-react.ts";
import { createFakeAccessCodeClient } from "./testing.ts";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
beforeAll(() =>
  GlobalRegistrator.register({
    url: "https://app.example.test/access-code?next=%2Fprojects%3Ftab%3D2",
  }),
);
afterAll(() => GlobalRegistrator.unregister());

const refused = (status: number, code: string, retryAfterSeconds?: number) =>
  Response.json({ error: { code, message: "no", retryAfterSeconds } }, { status });

function setup(options: Partial<AccessCodeClientOptions> = {}) {
  const opened: string[] = [];
  const posted: [string, unknown][] = [];
  let answer = () => Response.json({ ok: true });
  let time = 0;
  let ticks: (() => void)[] = [];
  const client = createAccessCodeClient({
    open: (path) => opened.push(path),
    fetch: async (url, init) => {
      posted.push([url, JSON.parse(String(init?.body))]);
      return answer();
    },
    now: () => time,
    schedule: (run) => ticks.push(run),
    ...options,
  });
  return {
    client,
    opened,
    posted,
    answerWith: (next: () => Response) => (answer = next),
    pass(seconds: number) {
      time += seconds * 1_000;
      for (const run of ticks.splice(0)) run();
    },
  };
}

test("the right code opens where the person was going, once, and stays busy until then", async () => {
  const { client, opened, posted } = setup();
  await Promise.all([client.submit(" a-code "), client.submit("a-code")]);
  expect(posted).toEqual([["/auth/access-code", { code: "a-code" }]]);
  expect(opened).toEqual(["/projects?tab=2"]);
  expect(client.getSnapshot().status).toBe("entering");
});

test("an address written into the link to leave the application is not followed", async () => {
  for (const next of ["//evil.example.com", "https://evil.example.com", "/\\evil.example.com"]) {
    window.history.replaceState(null, "", `/access-code?next=${encodeURIComponent(next)}`);
    const { client, opened } = setup();
    await client.submit("a-code");
    expect(opened).toEqual(["/"]);
  }
  window.history.replaceState(null, "", "/access-code?next=%2Fprojects");
  const narrowed = setup({ destination: (next) => (next.startsWith("/oauth/") ? next : "/") });
  await narrowed.client.submit("a-code");
  expect(narrowed.opened).toEqual(["/"]);
});

test("a wait counts down, sends nothing meanwhile and ends by itself", async () => {
  const { client, posted, answerWith, pass } = setup();
  answerWith(() => refused(429, "rate_limited", 3));
  await client.submit("a-code");
  expect(client.getSnapshot()).toMatchObject({ waitSeconds: 3, error: { code: "rate_limited" } });
  expect(await client.submit("a-code")).toBe(false);
  expect(posted).toHaveLength(1);
  pass(1);
  expect(client.getSnapshot().waitSeconds).toBe(2);
  client.clearError();
  expect(client.getSnapshot().error).not.toBeNull();
  pass(2);
  expect(client.getSnapshot()).toMatchObject({ waitSeconds: 0, error: null, status: "idle" });
});

test("a refusal, a server that does not answer and a page in place of an answer open nothing", async () => {
  const { client, opened, answerWith } = setup();
  answerWith(() => refused(401, "wrong_access_code"));
  expect(await client.submit("wrong")).toBe(false);
  expect(client.getSnapshot().error?.code).toBe("wrong_access_code");
  client.clearError();
  expect(client.getSnapshot().error).toBeNull();
  answerWith(() => new Response("<!doctype html>"));
  await client.submit("a-code");
  expect(client.getSnapshot().error?.code).toBe("unavailable");
  const offline = setup({ fetch: () => Promise.reject(new Error("offline")) });
  await offline.client.submit("a-code");
  expect(offline.client.getSnapshot().error?.code).toBe("network");
  expect([...opened, ...offline.opened]).toEqual([]);
});

test("the hook draws what the client knows", async () => {
  window.history.replaceState(null, "", "/access-code?next=%2Fprojects");
  const fake = createFakeAccessCodeClient({ code: "open-sesame-123" });
  let seen: ReturnType<typeof useAccessCode> | undefined;
  function Screen() {
    seen = useAccessCode(fake);
    return null;
  }
  const root = createRoot(document.createElement("div"));
  await act(async () => root.render(createElement(Screen)));
  await act(async () => void (await seen?.submit("nope")));
  expect(seen?.error?.code).toBe("wrong_access_code");
  await act(async () => void (await seen?.submit("open-sesame-123")));
  expect(seen?.status).toBe("entering");
  expect(fake.opened).toEqual(["/projects"]);
  await act(async () => root.unmount());
});

test("the fake can refuse the next code as the server does", async () => {
  const fake = createFakeAccessCodeClient();
  fake.failNext("rate_limited", 30);
  await fake.submit(fake.code);
  expect(fake.getSnapshot().waitSeconds).toBe(30);
  expect(fake.calls).toEqual([{ code: fake.code }]);
});
