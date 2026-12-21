import { afterAll, beforeAll, expect, test } from "bun:test";
import { createDraftStore } from "./draft-store.ts";
import { httpDraftAccount } from "./http.ts";
import { createPostgresDraftRepository } from "./postgres.ts";
import { DraftErrorCode } from "./index.ts";
import { draftAddressesAt, MAX_DRAFT_BYTES } from "./protocol.ts";
import { createDraftRoutes, createMemoryDraftRepository, type DraftRepository } from "./server.ts";
import {
  createFakeClock,
  createTestNetwork,
  memoryDraftStorage,
  runDraftRepositoryConformance,
} from "./testing.ts";

const url = Bun.env.TEST_DATABASE_URL;
const sql = (url ? new Bun.SQL(url) : undefined) as InstanceType<typeof Bun.SQL>;
beforeAll(async () => {
  if (url) await sql.unsafe(await Bun.file(new URL("../sql/drafts.sql", import.meta.url)).text());
});
afterAll(async () => {
  if (url) await sql.close();
});

runDraftRepositoryConformance("memory", async () => {
  const repository = createMemoryDraftRepository();
  return { repository, expire: async (ownerId, key) => repository.expire(ownerId, key) };
});
runDraftRepositoryConformance(
  "postgres",
  async () => {
    await sql`TRUNCATE kit_drafts`;
    return {
      repository: createPostgresDraftRepository(sql),
      expire: async (ownerId, key) => {
        await sql`UPDATE kit_drafts SET expires_at = now() - interval '1 second'
          WHERE owner_id = ${ownerId} AND key = ${key}`;
      },
    };
  },
  { skip: !url },
);

test("the postgres repository refuses a table name that is not one, and a lifetime that is not days", () => {
  const fake = {} as InstanceType<typeof Bun.SQL>;
  expect(() => createPostgresDraftRepository(fake, { table: "drafts; DROP TABLE x" })).toThrow(
    "not a table name",
  );
  expect(() => createPostgresDraftRepository(fake, { lifetimeDays: 0 })).toThrow("lifetimeDays");
});

test("the memory repository keeps a draft for the days it is given", async () => {
  let at = Date.parse("2026-12-20T12:00:00.000Z");
  const repository = createMemoryDraftRepository({ lifetimeDays: 2, now: () => at });
  await repository.put("ana", "note:new", {
    values: { text: "x" },
    base: null,
    savedAt: "2026-12-20T11:00:00.000Z",
  });
  at += 47 * 3_600_000;
  expect(await repository.find("ana", "note:new")).not.toBeNull();
  at += 2 * 3_600_000;
  expect(await repository.find("ana", "note:new")).toBeNull();
});

const PATH = "/api/drafts";
function serve(options: { origins?: string[] } = {}) {
  const repository = createMemoryDraftRepository();
  // The person is told by a header, as a session would.
  const routes = createDraftRoutes(repository, {
    path: PATH,
    authenticate: (request) => {
      const id = request.headers.get("x-person");
      return id ? { id } : null;
    },
    ...options,
  });
  const as =
    (person: string | null) =>
    (path: string, init: RequestInit = {}) =>
      routes.fetch(
        new Request(new URL(path, "http://app.test"), {
          ...init,
          headers: { ...(person ? { "x-person": person } : {}), ...init.headers },
        }),
      ) as Promise<Response>;
  return { repository, routes, as };
}
const put = (call: ReturnType<ReturnType<typeof serve>["as"]>, key: string, body: unknown) =>
  call(`${PATH}/${encodeURIComponent(key)}`, {
    method: "PUT",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
const draftBody = (text: string, savedAt = "2026-12-20T10:00:00.000Z") => ({
  values: { text },
  base: null,
  savedAt,
});

test("each person reaches only their own drafts, and for anybody else the key does not exist", async () => {
  const { as } = serve();
  const [ana, bia] = [as("ana"), as("bia")];
  expect((await put(ana, "note:new", draftBody("mine"))).status).toBe(200);
  const listed = (await (await ana(PATH)).json()) as { drafts: { key: string }[] };
  expect(listed.drafts.map(({ key }) => key)).toEqual(["note:new"]);
  expect(((await (await bia(PATH)).json()) as { drafts: unknown[] }).drafts).toEqual([]);
  expect((await bia(`${PATH}/note%3Anew`)).status).toBe(404);
  expect((await bia(`${PATH}/note%3Anew`, { method: "DELETE" })).status).toBe(404);
  expect((await ana(`${PATH}/note%3Anew`)).status).toBe(200);
  expect((await ana(`${PATH}/note%3Anew`, { method: "DELETE" })).status).toBe(204);
  expect((await ana(`${PATH}/note%3Anew`)).status).toBe(404);
});

test("nobody signed in reaches nothing, and an address that is not a draft is not answered", async () => {
  const { as, routes } = serve();
  for (const [path, method] of [
    [PATH, "GET"],
    [`${PATH}/note%3Anew`, "GET"],
    [`${PATH}/note%3Anew`, "PUT"],
    [`${PATH}/note%3Anew`, "DELETE"],
  ] as const) {
    const answer = await as(null)(path, { method });
    expect(answer.status).toBe(401);
    expect(((await answer.json()) as { error: { code: string } }).error.code).toBe(
      "unauthenticated",
    );
  }
  expect(await routes.fetch(new Request("http://app.test/api/other"))).toBeNull();
  expect(await routes.fetch(new Request("http://app.test/api/draftsman"))).toBeNull();
  expect((await as("ana")(`${PATH}/a/b`)).status).toBe(404);
});

test("a key that is not one, a body that is not a draft, a body too big and a write that is not JSON are refused before the repository", async () => {
  const { as, repository } = serve();
  const ana = as("ana");
  expect((await put(ana, "Note:anything", draftBody("x"))).status).toBe(404);
  expect((await put(ana, "note:%", draftBody("x"))).status).toBe(404);
  const wrong = await put(ana, "note:new", { values: "text", base: [], savedAt: "yesterday" });
  expect(wrong.status).toBe(422);
  expect(((await wrong.json()) as { error: { fields: object } }).error.fields).toEqual({
    values: "invalid_value",
    base: "invalid_value",
    savedAt: "invalid_value",
  });
  const broken = await ana(`${PATH}/note%3Anew`, {
    method: "PUT",
    headers: { "content-type": "application/json" },
    body: "{not json",
  });
  expect(broken.status).toBe(400);
  const form = await ana(`${PATH}/note%3Anew`, {
    method: "PUT",
    headers: { "content-type": "text/plain" },
    body: JSON.stringify(draftBody("x")),
  });
  expect(form.status).toBe(415);
  const big = await put(ana, "note:new", draftBody("x".repeat(MAX_DRAFT_BYTES)));
  expect(big.status).toBe(413);
  expect(((await big.json()) as { error: { fields: object } }).error.fields).toEqual({
    values: DraftErrorCode.TooLong,
  });
  expect(await repository.list("ana")).toEqual([]);
});

test("a body over the cap is refused while it is read, even when it does not say how long it is", async () => {
  const { routes } = serve();
  const chunk = new TextEncoder().encode("x".repeat(64 * 1024));
  let sent = 0;
  const body = new ReadableStream<Uint8Array>({
    pull(controller) {
      if (sent++ >= 100) return controller.close();
      controller.enqueue(chunk);
    },
  });
  const answer = await routes.fetch(
    new Request("http://app.test/api/drafts/note%3Anew", {
      method: "PUT",
      headers: { "content-type": "application/json", "x-person": "ana" },
      body,
      duplex: "half",
    } as RequestInit),
  );
  expect(answer?.status).toBe(413);
  expect(sent).toBeLessThan(10);
});

test("a failure of the repository answers unavailable and reaches onError, never the text of a draft", async () => {
  const failing: DraftRepository = {
    ...createMemoryDraftRepository(),
    list: async () => {
      throw new Error("connection lost: secret text");
    },
  };
  const seen: unknown[] = [];
  const routes = createDraftRoutes(failing, {
    authenticate: () => ({ id: "ana" }),
    onError: (error) => seen.push(error),
  });
  const answer = (await routes.fetch(new Request("http://app.test/drafts"))) as Response;
  expect(answer.status).toBe(503);
  expect(JSON.stringify(await answer.json())).not.toContain("secret");
  expect(seen).toHaveLength(1);
});

test("other sites are only allowed when named, and the routes work under Bun.serve", async () => {
  expect(() =>
    createDraftRoutes(createMemoryDraftRepository(), {
      authenticate: () => null,
      origins: ["https://app.example.com/x"],
    }),
  ).toThrow("not an origin");
  const { routes } = serve({ origins: ["https://app.example.com"] });
  const preflight = await routes.fetch(
    new Request("http://app.test/api/drafts/note%3Anew", {
      method: "OPTIONS",
      headers: { origin: "https://app.example.com", "access-control-request-method": "PUT" },
    }),
  );
  expect(preflight?.headers.get("access-control-allow-origin")).toBe("https://app.example.com");
  const stranger = await routes.fetch(
    new Request("http://app.test/api/drafts/note%3Anew", {
      method: "OPTIONS",
      headers: { origin: "https://evil.example", "access-control-request-method": "PUT" },
    }),
  );
  expect(stranger?.headers.get("access-control-allow-origin")).toBeNull();

  const server = Bun.serve({
    port: 0,
    routes: serve().routes.routes,
    fetch: () => new Response("no", { status: 404 }),
  });
  try {
    const call = await fetch(`${server.url}api/drafts`, { headers: { "x-person": "ana" } });
    expect(call.status).toBe(200);
    expect(((await call.json()) as { drafts: unknown[] }).drafts).toEqual([]);
    expect((await fetch(`${server.url}api/drafts`)).status).toBe(401);
  } finally {
    await server.stop(true);
  }
});

test("a browser and the routes together: what is typed reaches the account and another browser of the same person, and not anybody else", async () => {
  const { routes, repository } = serve();
  const clock = createFakeClock();
  const browserOf = (person: string) => {
    const network = createTestNetwork((request) => {
      request.headers.set("x-person", person);
      return routes.fetch(request);
    });
    return createDraftStore({
      storage: memoryDraftStorage(),
      account: httpDraftAccount(draftAddressesAt(PATH), network.fetch),
      clock,
    });
  };
  const [laptop, phone, stranger] = [browserOf("ana"), browserOf("ana"), browserOf("bia")];
  laptop.keep("note:new", { text: "typed on the laptop" }, null);
  await laptop.push();
  expect(laptop.state("note:new")).toBe("account");
  expect((await repository.list("ana")).map(({ key }) => key)).toEqual(["note:new"]);
  await phone.pull();
  expect(phone.read("note:new")?.values).toEqual({ text: "typed on the laptop" });
  await stranger.pull();
  expect(stranger.read("note:new")).toBeNull();
  laptop.remove("note:new");
  await laptop.push();
  expect(await repository.list("ana")).toEqual([]);
});
