// An app token that comes from the project's own function and does not answer is a problem the kit names and retries with
// waiting, never a hang: `listen` returns, `status()` says why, the socket opens when the token comes, and `stop` ends the waiting.
import { describe, expect, test } from "bun:test";
import { createTestWorld } from "./testing.ts";

const tick = (ms = 0) => new Promise<void>((resolve) => setTimeout(resolve, ms));

async function until(condition: () => boolean, ms = 4000) {
  const end = Date.now() + ms;
  while (!condition() && Date.now() < end) await tick(2);
}

const appsWith = (appToken: () => Promise<string>) =>
  [
    { appId: "A1", teamId: "T1", clientId: "cid1", clientSecret: "secret1", appToken },
    { appId: "A2", teamId: "T2", clientId: "cid2", clientSecret: "secret2", appToken: "xapp-2" },
  ] as const;

describe("an app token that does not answer", () => {
  test("is told as its own reason and asked again until it comes; then the socket opens", async () => {
    let calls = 0;
    const world = await createTestWorld({
      slackOptions: {
        projectTimeoutMs: 20,
        apps: appsWith(() =>
          ++calls <= 3 ? new Promise<string>(() => undefined) : Promise.resolve("xapp-1"),
        ),
      },
      listen: { maintainEveryMs: 0, baseBackoffMs: 1, maxBackoffMs: 4 },
    });
    expect(world.listening.status().A1?.lastProblem).toBe("app_token_unavailable");
    expect(world.listening.status().A1?.state).toBe("reconnecting");
    expect(world.logs).toContainEqual(
      expect.objectContaining({ event: "socket_problem", reason: "app_token_unavailable" }),
    );
    await until(() => world.listening.status().A1?.state === "ready");
    expect(world.listening.status().A1?.state).toBe("ready");
    expect(calls).toBe(4);
    await world.stop();
  });

  test("stop ends the waiting: the token is not asked again afterwards", async () => {
    let calls = 0;
    const world = await createTestWorld({
      slackOptions: {
        projectTimeoutMs: 20,
        apps: appsWith(() => {
          calls++;
          return new Promise<string>(() => undefined);
        }),
      },
      listen: { maintainEveryMs: 0, baseBackoffMs: 1, maxBackoffMs: 4 },
    });
    await until(() => calls >= 3);
    await world.stop();
    await tick(30);
    const asked = calls;
    await tick(60);
    expect(calls).toBe(asked);
    expect(world.listening.status().A1?.state).toBe("stopped");
  });
});
