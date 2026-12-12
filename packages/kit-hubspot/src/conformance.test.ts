import { afterAll } from "bun:test";
import { createHubspot } from "./client.ts";
import { createFakeHubspot } from "./fake.ts";
import { runHubspotConformance } from "./testing.ts";

// A fixed date: the suite must not start warning, or failing, when the pinned version gets close to its end.
const now = () => Date.parse("2026-10-01T00:00:00Z");

runHubspotConformance("fake", async () => ({ hubspot: createFakeHubspot({ env: {}, now }) }));

// The same client over real HTTP: the global fetch, headers, URLs and status codes on a socket.
const account = createFakeHubspot({ env: {}, now });
const server = Bun.serve({
  port: 0,
  hostname: "127.0.0.1",
  async fetch(request) {
    const body = await request.text();
    return account.fetch(request.url, {
      method: request.method,
      headers: request.headers,
      ...(body ? { body } : {}),
    });
  },
});
afterAll(() => server.stop(true));

runHubspotConformance("client over HTTP", async () => {
  account.reset();
  return {
    hubspot: createHubspot({ token: "a-token", baseUrl: `http://127.0.0.1:${server.port}`, now }),
  };
});
