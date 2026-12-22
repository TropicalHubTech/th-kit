import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, beforeAll, expect, test } from "bun:test";
import { act, createElement, StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { SendUnreachedError } from "./outbox.ts";
import {
  type DraftDeclaration,
  DraftsProvider,
  type FormDraft,
  useFormDraft,
  useOutbox,
} from "./react.ts";
import { createBrowserDrafts, type DraftsRuntime } from "./runtime.ts";
import {
  createFakeClock,
  createTestNetwork,
  memoryDraftStorage,
  memoryOutboxStorage,
} from "./testing.ts";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
beforeAll(() => GlobalRegistrator.register());
afterAll(() => GlobalRegistrator.unregister());

interface Values {
  name: string;
  fee: string;
  code: string;
}
const RECORD = "0a3c1f6e-2b4d-4e8f-9a1b-3c5d7e9f1a2b";
const declaration: DraftDeclaration<Values> = {
  form: "invoice",
  subjectId: RECORD,
  isEdit: true,
  exclude: ["code"],
  label: ({ name }) => `Invoice ${name}`,
  fieldLabels: { fee: "Monthly fee" },
};

function runtimeOf() {
  const network = createTestNetwork(() => new Response(null, { status: 503 }));
  const runtime = createBrowserDrafts({
    personId: "ana",
    routes: "/api/drafts",
    fetch: network.fetch,
    storage: { drafts: memoryDraftStorage(), outbox: memoryOutboxStorage() },
    clock: createFakeClock(),
    channel: null,
    environment: null,
  });
  return runtime;
}

/** Draws a form with the hook and hands back what the hook says, live. */
async function drawForm(
  runtime: DraftsRuntime | null,
  initial: Values,
  events: { arrived?: Values[]; refused?: string[]; taken?: number[] } = {},
) {
  const seen: { draft: FormDraft<Values> | null } = { draft: null };
  function Form() {
    seen.draft = useFormDraft(declaration, initial, {
      arrive: (values) => events.arrived?.push(values),
      isUntouched: () => true,
      refused: (refusal) => events.refused?.push(Object.values(refusal.fields).join()),
      taken: () => events.taken?.push(1),
    });
    return createElement("p", null, JSON.stringify(seen.draft.starting));
  }
  const host = document.createElement("div");
  const root = createRoot(host);
  await act(async () =>
    root.render(
      createElement(
        StrictMode,
        null,
        createElement(DraftsProvider, { runtime }, createElement(Form)),
      ),
    ),
  );
  return {
    draft: () => seen.draft as FormDraft<Values>,
    text: () => host.textContent,
    unmount: () => act(async () => root.unmount()),
  };
}

test("a draft of a new record comes back whole, and its sign says where it is kept", async () => {
  const runtime = runtimeOf();
  const creating: DraftDeclaration<Values> = { ...declaration, subjectId: null, isEdit: false };
  const seen: { draft: FormDraft<Values> | null } = { draft: null };
  function Form() {
    seen.draft = useFormDraft(
      creating,
      { name: "", fee: "", code: "" },
      {
        arrive: () => undefined,
        isUntouched: () => true,
        refused: () => undefined,
        taken: () => undefined,
      },
    );
    return createElement(
      "p",
      null,
      `${seen.draft?.starting.name} ${seen.draft?.recoveredAt ?? "-"}`,
    );
  }
  const mount = async () => {
    const host = document.createElement("div");
    const root = createRoot(host);
    await act(async () =>
      root.render(createElement(DraftsProvider, { runtime }, createElement(Form))),
    );
    return { host, unmount: () => act(async () => root.unmount()) };
  };
  const first = await mount();
  await act(async () => seen.draft?.keep({ name: "March", fee: "1", code: "secret" }));
  expect(seen.draft?.state).toBe("saving");
  await act(async () => runtime.store.flush());
  expect(seen.draft?.state).toBe("device");
  expect(runtime.store.read("invoice:new")?.values).toEqual({ name: "March", fee: "1" });
  await first.unmount();
  const second = await mount();
  expect(second.host.textContent?.startsWith("March ")).toBe(true);
  expect(seen.draft?.starting).toEqual({ name: "March", fee: "1", code: "" });
  expect(seen.draft?.recoveredAt).not.toBeNull();
  await second.unmount();
});

test("what the person types in this form never comes back to it as a recovered draft", async () => {
  const runtime = runtimeOf();
  const events = { arrived: [] as Values[] };
  // `isUntouched` still answers as drawn, before the first letter.
  const form = await drawForm(runtime, { name: "", fee: "", code: "" }, events);
  await act(async () => form.draft().keep({ name: "M", fee: "", code: "" }));
  await act(async () => runtime.store.flush());
  expect(events.arrived).toEqual([]);
  expect(form.draft().recoveredAt).toBeNull();
  await form.unmount();
});

test("the record changed meanwhile: what only the person changed is kept, what both changed is theirs to choose, field by field", async () => {
  const runtime = runtimeOf();
  runtime.store.keep(
    `invoice:${RECORD}`,
    { name: "Support 2027", fee: "12.000,00" },
    { name: "Support", fee: "10.000,00" },
  );
  const form = await drawForm(runtime, { name: "Support", fee: "11.000,00", code: "" });
  expect(form.draft().starting).toEqual({ name: "Support 2027", fee: "12.000,00", code: "" });
  expect(form.draft().conflicts).toEqual([
    { field: "fee", label: "Monthly fee", own: "12.000,00", current: "11.000,00" },
  ]);
  let chosen: unknown;
  await act(async () => {
    chosen = form.draft().choose("fee", "current");
  });
  expect(chosen).toBe("11.000,00");
  expect(form.draft().conflicts).toEqual([]);
  await form.unmount();
});

test("a send that does not reach the server waits with the form as it is, goes when the connection is back, and the refusal lands on the form", async () => {
  const runtime = runtimeOf();
  const events = { refused: [] as string[], taken: [] as number[] };
  const form = await drawForm(runtime, { name: "Support", fee: "10", code: "" }, events);
  const sent: Values = { name: "Support", fee: "12", code: "" };
  let answer: "waiting" | "taken" | undefined;
  await act(async () => {
    answer = await form.draft().submit(sent, async () => {
      throw new SendUnreachedError([
        { method: "PUT", path: "/api/invoices/1", body: { fee: "12" } },
      ]);
    });
  });
  expect(answer).toBe("waiting");
  expect(form.draft().isWaiting).toBe(true);
  expect(runtime.outbox.entries().map((entry) => entry.label)).toEqual(["Invoice Support"]);
  expect(runtime.store.read(`invoice:${RECORD}`)?.values).toEqual({ name: "Support", fee: "12" });

  // The server refuses it on return: the draft stays and the form hears which field.
  await act(async () =>
    runtime.store.refuse(`invoice:${RECORD}`, {
      code: "invalid_value",
      fields: { fee: "too_high" },
    }),
  );
  expect(events.refused).toEqual(["too_high"]);

  // Another error is a refusal of the form's own: it goes on, and the draft is kept again.
  const failure: { error: unknown } = { error: null };
  await act(async () => {
    await form
      .draft()
      .submit(sent, async () => {
        throw new Error("refused");
      })
      .catch((error: unknown) => {
        failure.error = error;
      });
  });
  expect((failure.error as Error).message).toBe("refused");
  await act(async () => form.draft().keep({ ...sent, fee: "13" }));
  expect(runtime.store.read(`invoice:${RECORD}`)?.values).toEqual({ name: "Support", fee: "13" });
  // Taken: nothing of it is left.
  await act(async () => {
    expect(await form.draft().submit(sent, async () => undefined)).toBe("taken");
  });
  expect(runtime.store.read(`invoice:${RECORD}`)).toBeNull();
  expect(runtime.outbox.entries()).toEqual([]);
  await form.unmount();
});

test("outside a provider the hooks do nothing, and the queue hook reads what waits", async () => {
  const form = await drawForm(null, { name: "A", fee: "1", code: "" });
  expect(form.draft().isOn).toBe(false);
  expect(form.draft().starting).toEqual({ name: "A", fee: "1", code: "" });
  await act(async () => form.draft().keep({ name: "B", fee: "1", code: "" }));
  await form.unmount();

  const runtime = runtimeOf();
  const seen: { entries: string[] } = { entries: [] };
  function Notice() {
    seen.entries = useOutbox().entries.map((entry) => entry.label);
    return null;
  }
  const host = document.createElement("div");
  const root = createRoot(host);
  await act(async () =>
    root.render(createElement(DraftsProvider, { runtime }, createElement(Notice))),
  );
  await act(async () =>
    runtime.queue({ draftKey: "note:new", label: "A note", requests: [], keepsDraft: false }),
  );
  expect(seen.entries).toEqual(["A note"]);
  await act(async () => root.unmount());
});
