// What a person types in a note is never lost: the forms are declared once, the routes keep the drafts of the person who asks, and the
// browser keeps them too and sends what waited for the connection. Memory here; Postgres (`/postgres`) and IndexedDB (the default of
// `createBrowserDrafts`) in production.
import { createBrowserDrafts, type DraftsRuntime } from "@tropicalhub/kit-drafts/browser";
import { defineDraftForm, type OutboxRequest } from "@tropicalhub/kit-drafts";
import { createDraftRoutes, createMemoryDraftRepository } from "@tropicalhub/kit-drafts/server";
import {
  createFakeClock,
  createTestNetwork,
  memoryDraftStorage,
  memoryOutboxStorage,
  type FakeClock,
  type TestNetwork,
} from "@tropicalhub/kit-drafts/testing";

export interface NoteValues {
  title: string;
  body: string;
  /** Typed once and never kept. */
  pin: string;
}

/** The form that creates a note, declared once for every screen that draws it. */
export const noteForm = defineDraftForm<NoteValues>({
  form: "note",
  exclude: ["pin"],
  label: ({ title }) => `Note ${title || "without a title"}`,
});

/** A second form is one more declaration: nothing in the base changes. `part` tells the comments of one note apart from each other. */
export interface CommentValues {
  text: string;
}
export const commentForm = defineDraftForm<CommentValues>({
  form: "comment",
  label: ({ text }) => `Comment ${text.slice(0, 20)}`,
});

export interface Note {
  id: string;
  ownerId: string;
  title: string;
  body: string;
}

/** The server of the app: the drafts routes of the kit, and the route that creates a note, where the id is born in the browser. */
export function createNotesApp() {
  const drafts = createMemoryDraftRepository();
  const notes = new Map<string, Note>();
  const routes = createDraftRoutes(drafts, {
    path: "/api/drafts",
    // The session: here, a header.
    authenticate: (request) => {
      const id = request.headers.get("x-person");
      return id ? { id } : null;
    },
  });
  const handle = async (request: Request): Promise<Response | null> => {
    if (new URL(request.url).pathname !== "/api/notes") return routes.fetch(request);
    const body = (await request.json()) as Partial<Note>;
    if (!body.id || !body.title)
      return Response.json(
        { error: { code: "invalid_value", fields: { title: "required" } } },
        { status: 422 },
      );
    // The same id is the same send: sent again, it is the note that exists.
    if (!notes.has(body.id))
      notes.set(body.id, {
        id: body.id,
        ownerId: request.headers.get("x-person") ?? "",
        title: body.title,
        body: body.body ?? "",
      });
    return Response.json({ note: notes.get(body.id) }, { status: 201 });
  };
  return { drafts, notes, handle };
}

/** One browser of a person: its own storage, a clock to move and a network to cut. */
export function openBrowser(app: ReturnType<typeof createNotesApp>, personId: string) {
  const clock: FakeClock = createFakeClock();
  const network: TestNetwork = createTestNetwork((request) => {
    request.headers.set("x-person", personId);
    return app.handle(request);
  });
  const runtime: DraftsRuntime = createBrowserDrafts({
    personId,
    routes: "/api/drafts",
    fetch: network.fetch,
    storage: { drafts: memoryDraftStorage(), outbox: memoryOutboxStorage() },
    clock,
    channel: null,
    environment: null,
  });
  return { runtime, network, clock };
}

/** What the form sends, as the queue keeps it when the network is down: the id of the note is born in the browser. */
export const createNoteRequest = (note: Pick<Note, "id" | "title" | "body">): OutboxRequest => ({
  method: "POST",
  path: "/api/notes",
  body: note,
});
