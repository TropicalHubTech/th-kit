import { afterAll } from "bun:test";
import { createHubspot } from "./client.ts";
import { createFakeHubspot, type FakeHubspot } from "./fake.ts";
import {
  runHubspotConformance,
  runHubspotHelpDeskConformance,
  runHubspotHelpDeskReadConformance,
} from "./testing.ts";

// A fixed date: the suite must not start warning, or failing, when the pinned version gets close to its end.
const now = () => Date.parse("2026-10-01T00:00:00Z");

runHubspotConformance("fake", async () => ({ hubspot: createFakeHubspot({ env: {}, now }) }));

// The same client over real HTTP: the global fetch, headers, URLs and status codes on a socket.
const account = createFakeHubspot({ env: {}, now });
const server = Bun.serve({
  port: 0,
  hostname: "127.0.0.1",
  async fetch(request) {
    const body = await request.arrayBuffer();
    return account.fetch(request.url, {
      method: request.method,
      headers: request.headers,
      ...(body.byteLength > 0 ? { body } : {}),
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

/** A help desk with one ticket, its conversation and the people around it. */
function seedHelpDesk(fake: FakeHubspot) {
  const channelAccountId = fake.seedChannelAccount({
    channelId: "1002",
    inboxId: fake.seedInbox(),
  });
  fake.seedChannel({ id: "1002" });
  const companyId = fake.seed("companies", { name: "Example", domain: "example.com" });
  const contactId = fake.seed("contacts", { email: "visitor@example.com" });
  const ticketId = fake.seed("tickets", { subject: "Order" });
  fake.seedAssociation({ type: "tickets", id: ticketId }, { type: "companies", id: companyId });
  fake.seedAssociation({ type: "tickets", id: ticketId }, { type: "contacts", id: contactId });
  fake.seedOwner({ email: "agent@example.com", userId: 7 });
  fake.seedActor({ id: "V-1", type: "VISITOR", email: "visitor@example.com" });
  fake.seedPipeline("tickets", { label: "Support", stages: [{ label: "New" }] });
  fake.seedProperty("tickets", { name: "subject" });
  const threadId = fake.seedThread({ ticketId, associatedContactId: contactId });
  fake.seedMessage(threadId, { createdBy: "V-1", text: "Broken." });
  fake.seedMessage(threadId, { type: "ASSIGNMENT" });
  fake.seedThread({ ticketId: "0" });
  return { threadId, channelId: "1002", channelAccountId, senderActorId: "A-7" };
}

const SINCE = "2000-01-01T00:00:00.000Z";

runHubspotHelpDeskReadConformance("fake", async () => {
  const hubspot = createFakeHubspot({ env: {}, now });
  seedHelpDesk(hubspot);
  return { hubspot, since: SINCE };
});

runHubspotHelpDeskConformance("fake", async () => {
  const hubspot = createFakeHubspot({ env: {}, now });
  return { hubspot, ...seedHelpDesk(hubspot) };
});

runHubspotHelpDeskConformance("client over HTTP", async () => {
  account.reset();
  const seeded = seedHelpDesk(account);
  return {
    hubspot: createHubspot({ token: "a-token", baseUrl: `http://127.0.0.1:${server.port}`, now }),
    ...seeded,
  };
});
