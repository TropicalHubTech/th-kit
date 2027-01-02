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
  useKeptDraft,
  useKeptText,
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

interface Note {
  text: string;
  files: string[];
}
const NOTE = "comment:a1";
const EMPTY: Note = { text: "", files: [] };

/** A browser that answers what it had kept only when `answer` is called. */
async function slowBrowser(older?: Note) {
  const clock = createFakeClock();
  const storage = memoryDraftStorage();
  if (older)
    await storage.write({
      key: NOTE,
      values: { ...older },
      base: null,
      savedAt: clock.now(),
      isRemoved: false,
      isSynced: false,
      refusal: null,
    });
  let release = () => {};
  const gate = new Promise<void>((resolve) => (release = resolve));
  const drafts = { ...storage, readAll: () => gate.then(() => storage.readAll()) };
  const runtime = createBrowserDrafts({
    personId: "ana",
    fetch: createTestNetwork(() => new Response(null, { status: 503 })).fetch,
    storage: { drafts, outbox: memoryOutboxStorage() },
    clock,
    channel: null,
    environment: null,
  });
  return {
    runtime,
    storage,
    answer: () =>
      act(async () => {
        release();
        await runtime.store.load();
      }),
  };
}

/** A box for a free text, drawn before its runtime is there when `runtime` is null. */
async function drawBox(runtime: DraftsRuntime | null, send?: (note: Note) => Promise<void>) {
  const sent: Note[] = [];
  const seen: { box: ReturnType<typeof useKeptText<Note>> | null } = { box: null };
  function Box() {
    seen.box = useKeptText(NOTE, EMPTY, async (note) => {
      sent.push(note);
      await send?.(note);
    });
    return null;
  }
  const root = createRoot(document.createElement("div"));
  const give = (given: DraftsRuntime | null) =>
    act(async () =>
      root.render(
        createElement(
          StrictMode,
          null,
          createElement(DraftsProvider, { runtime: given }, createElement(Box)),
        ),
      ),
    );
  await give(runtime);
  return {
    sent,
    box: () => seen.box as ReturnType<typeof useKeptText<Note>>,
    write: (text: string) => act(async () => seen.box?.change({ text })),
    give,
    unmount: () => act(async () => root.unmount()),
  };
}

test("typed with the runtime still null: kept once there is one, after the older draft when there is one", async () => {
  const cases: [Note | undefined, Note][] = [
    [undefined, { text: "new", files: ["b"] }],
    [
      { text: "old", files: ["a"] },
      { text: "old\n\nnew", files: ["a", "b"] },
    ],
  ];
  for (const [older, expected] of cases) {
    const browser = await slowBrowser(older);
    const form = await drawBox(null);
    await form.write("new");
    await act(async () => form.box().change(({ files }) => ({ files: [...files, "b"] })));
    expect(form.box().values).toEqual({ text: "new", files: ["b"] });
    await form.give(browser.runtime);
    expect(form.box().values).toEqual({ text: "new", files: ["b"] });
    await browser.answer();
    expect(form.box().values).toEqual(expected);
    expect(browser.runtime.store.read(NOTE)?.values).toEqual({ ...expected });
    await form.unmount();
  }
});

test("typed while the browser is still answering: the older draft is not written over, and both are kept in order", async () => {
  const browser = await slowBrowser({ text: "old", files: [] });
  const form = await drawBox(browser.runtime);
  await form.write("new");
  // Nothing of the new words reaches the browser before it said what it had.
  await act(async () => browser.runtime.store.flush());
  expect((await browser.storage.readAll()).map((draft) => draft.values.text)).toEqual(["old"]);
  await browser.answer();
  await act(async () => browser.runtime.store.flush());
  expect((await browser.storage.readAll()).map((draft) => draft.values.text)).toEqual([
    "old\n\nnew",
  ]);
  expect(form.box().values.text).toBe("old\n\nnew");
  await form.unmount();
});

test("a send asked before the browser answered, with no older draft, goes once and leaves nothing in the box", async () => {
  for (const isRuntimeThere of [true, false]) {
    const browser = await slowBrowser();
    const form = await drawBox(isRuntimeThere ? browser.runtime : null);
    await form.write("hello");
    const answers: Promise<boolean>[] = [];
    await act(async () => void answers.push(form.box().send(), form.box().send()));
    expect(form.sent).toEqual([]);
    await form.give(browser.runtime);
    await browser.answer();
    expect(form.sent).toEqual([{ text: "hello", files: [] }]);
    expect(await Promise.all(answers)).toEqual([true, true]);
    expect(form.box().values).toEqual(EMPTY);
    expect(browser.runtime.store.read(NOTE)).toBeNull();
    await act(async () => expect(await form.box().send()).toBe(false));
    expect(form.sent).toHaveLength(1);
    await form.unmount();
  }
});

test("a send asked before the browser answered, with an older draft, sends nothing: the two wait, joined, to be read", async () => {
  const browser = await slowBrowser({ text: "old", files: [] });
  const form = await drawBox(browser.runtime);
  await form.write("new");
  let answer: Promise<boolean> | undefined;
  await act(async () => void (answer = form.box().send()));
  await browser.answer();
  expect(await answer).toBe(false);
  expect(form.sent).toEqual([]);
  expect(form.box().values.text).toBe("old\n\nnew");
  await act(async () => expect(await form.box().send()).toBe(true));
  expect(form.sent.map((note) => note.text)).toEqual(["old\n\nnew"]);
  expect(form.box().values).toEqual(EMPTY);
  await form.unmount();
});

test("changed after a send was asked early: what would go is no longer what was asked, so nothing goes by itself", async () => {
  const browser = await slowBrowser();
  const form = await drawBox(browser.runtime);
  await form.write("hello");
  let answer: Promise<boolean> | undefined;
  await act(async () => void (answer = form.box().send()));
  await form.write("hello, on second thought");
  await browser.answer();
  expect(await answer).toBe(false);
  expect(form.sent).toEqual([]);
  expect(form.box().values.text).toBe("hello, on second thought");
  await form.unmount();
});

test("a send that throws gives the text back, before what was typed meanwhile", async () => {
  const browser = await slowBrowser();
  await browser.answer();
  let refuse = () => {};
  const server = new Promise<void>((_, reject) => (refuse = () => reject(new Error("refused"))));
  const form = await drawBox(browser.runtime, () => server);
  await form.write("first");
  let answer: Promise<unknown> | undefined;
  await act(
    async () =>
      void (answer = form
        .box()
        .send()
        .catch((error: unknown) => error)),
  );
  expect(form.box().values).toEqual(EMPTY);
  await form.write("second");
  await act(async () => {
    refuse();
    await answer;
  });
  expect(await answer).toEqual(new Error("refused"));
  expect(form.box().values.text).toBe("first\n\nsecond");
  await form.unmount();
});

test("a box left before the browser answered keeps what was typed after the older draft, and sends nothing", async () => {
  const browser = await slowBrowser({ text: "old", files: [] });
  const form = await drawBox(browser.runtime);
  await form.write("new");
  await act(async () => void form.box().send());
  await form.unmount();
  await browser.answer();
  expect(browser.runtime.store.read(NOTE)?.values.text).toBe("old\n\nnew");
  expect(form.sent).toEqual([]);
});

test("isLoaded draws again when the browser answers, also with no draft for the key", async () => {
  const browser = await slowBrowser();
  const seen: boolean[] = [];
  function Sign() {
    seen.push(useKeptDraft(NOTE).isLoaded);
    return null;
  }
  const root = createRoot(document.createElement("div"));
  await act(async () =>
    root.render(createElement(DraftsProvider, { runtime: browser.runtime }, createElement(Sign))),
  );
  expect(seen.at(-1)).toBe(false);
  await browser.answer();
  expect(seen.at(-1)).toBe(true);
  await act(async () => root.unmount());
});
