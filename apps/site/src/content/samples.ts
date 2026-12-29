/** One short real use of each kit, checked against the source of the package. */
/** The code of the home page, line by line, with the steps of its picture that light each one. */
export const HOME_SAMPLE_LINES: readonly { code: string; on?: string }[] = [
  { code: "const sendReceipt = defineJob({" },
  { code: '  kind: "receipt.send",' },
  { code: "  schema: receiptSchema," },
  { code: "  attempts: 3,", on: "retry" },
  { code: "  handler: async ({ payload }) =>", on: "handler take" },
  { code: "    mail(payload.orderId),", on: "handler take" },
  { code: "});" },
  { code: "" },
  { code: "await enqueueJob(", on: "enqueue" },
  { code: "  db,", on: "enqueue" },
  { code: "  sendReceipt,", on: "enqueue" },
  { code: '  { orderId: "A-1004" },', on: "enqueue" },
  { code: ");", on: "enqueue" },
];

export const SAMPLES: Record<string, string> = {
  "kit-queue": `import { createWorker, defineJob } from "@tropicalhub/kit-queue";
import {
  createPostgresDriver,
  enqueueJob,
  fromBunSql,
} from "@tropicalhub/kit-queue/postgres";

const sendReceipt = defineJob({
  kind: "receipt.send",
  schema: receiptSchema, // anything with parse()
  attempts: 3,
  handler: async ({ payload }) => mail(payload.orderId),
});

const url = process.env.DATABASE_URL!;
const worker = createWorker({
  driver: createPostgresDriver({ url }),
  jobs: [sendReceipt],
  queues: { default: 4 },
});

await worker.start();
const db = fromBunSql(new Bun.SQL(url));
await enqueueJob(db, sendReceipt, { orderId: "A-1001" });`,
  "kit-drafts": `import { defineDraftForm } from "@tropicalhub/kit-drafts";
import { useFormDraft } from "@tropicalhub/kit-drafts/react";

export const noteForm = defineDraftForm<Note>({
  form: "note",
  exclude: ["pin"], // never kept
  label: ({ title }) => \`Note \${title}\`,
});

function NoteForm({ noteId }: { noteId: string }) {
  const draft = useFormDraft(noteForm({ subjectId: noteId }), initial, {
    arrive: setValues,
    isUntouched: () => !isTyped.current,
    refused: showFieldErrors,
    taken: closeForm,
  });
  useEffect(() => draft.keep(values), [values]);
  // draft.state: "saving" | "device" | "account" | null
}`,
  "kit-auth": `import { defineAuth } from "@tropicalhub/kit-auth";
import { createAuthRoutes } from "@tropicalhub/kit-auth/http";
import { createPostgresAuthStore } from "@tropicalhub/kit-auth/postgres";

const auth = defineAuth({
  secret: Bun.env.AUTH_SECRET!,
  store: createPostgresAuthStore(new Bun.SQL(Bun.env.DATABASE_URL!)),
  accounts: { findByEmail, findById, bumpEpoch }, // yours
  methods: { code: true },
  deliverCode: ({ email, code, codeId, validForMinutes }) =>
    queue.send("login-code", { email, code, validForMinutes }, codeId),
});

const http = createAuthRoutes(auth, {
  origins: ["https://app.example.com"],
  clientIp: { trustedProxyHops: 1 },
});
Bun.serve({ routes: { ...http.routes } });`,
  "kit-realtime": `import {
  createChannelRegistry,
  createRealtimeHub,
  defineChannel,
} from "@tropicalhub/kit-realtime";
import { defineChannelFormat } from "@tropicalhub/kit-realtime/protocol";

export const orderFormat = defineChannelFormat<{
  "order.shipped": { carrier: string };
}>({
  kind: "order",
  prefix: "order:",
  key: "token",
  events: ["order.shipped"],
});

const orders = defineChannel(orderFormat, {
  by: "token",
  exists: (token) => tokens.has(token),
});
const channels = createChannelRegistry([orders]);
const hub = createRealtimeHub({ outbox, channels, allowedOrigins });

await outbox.append({
  channel: orderFormat.name(token),
  event: "order.shipped",
  payload: { carrier: "ACME Express" },
});`,
  "kit-workflow": `const noteFlow = defineWorkflow<Request>({
  key: "note_flow",
  policy: { maxStageAttempts: 2, budgets: { runUsdMicros: 50_000 } },
  stages: [
    agentStage({ name: "draft" /* system, input, output */ }),
    gateStage({
      name: "review",
      reviews: "draft",
      decisions: {
        approve: { to: "continue" },
        edit: { to: "continue" },
        request_changes: { goto: "draft", feedback: "instruction" },
        reject: { discard: true },
      },
    }),
    actionStage({ name: "send", requires: "review", perform: sendNote }),
  ],
});

await engine.start({ runId: "note-1", input: { topic: "launch" } });
// waiting_gate review: the action has not run

await engine.decide("note-1", "review", {
  decision: "approve",
  decidedBy: "editor",
});
// done: the action ran only now`,
  "kit-mail": `import { defineMailTemplate, mailLayout } from "@tropicalhub/kit-mail";

const receipt = defineMailTemplate<{ orderNumber: string; link: string }>({
  key: "receipt",
  subject: ({ orderNumber }) => \`Receipt for order \${orderNumber}\`,
  requiredProps: ["orderNumber", "link"],
  render: ({ orderNumber, link }) =>
    mailLayout({
      title: "Receipt",
      lang: "en",
      blocks: [
        { type: "heading", text: \`Order \${orderNumber}\` },
        { type: "button", label: "View receipt", url: link },
      ],
    }),
});

await mailer.enqueue(store, {
  template: "receipt",
  to: "buyer@example.com",
  props: { orderNumber: "A-1001", link },
  idempotencyKey: "receipt:A-1001",
});`,
  "kit-realtime-client": `import {
  createBrowserRealtimeClient,
  subscribeTo,
} from "@tropicalhub/kit-realtime-client";

// One client per page. Nothing opens until someone subscribes.
const client = createBrowserRealtimeClient();

const stop = subscribeTo(client, orderFormat, "tok_0123456789abcdefghij", {
  on: {
    "order.shipped": (payload) => console.log(payload.carrier),
  },
  onResync: () => refetchOrder(), // read the state over HTTP now
  poll: async () => {
    await refetchOrder(); // only while the socket is down
  },
});

// Later: unsubscribe.
stop();`,
  "kit-react": `import { useChannelEvents, useRealtimeStatus } from "@tropicalhub/kit-react";

function CartBadge({ userId }: { userId: number | null }) {
  const [items, setItems] = useState(0);
  const status = useRealtimeStatus();

  useChannelEvents(cartFormat, userId, {
    on: { "cart.changed": (payload) => setItems(payload.items) },
    onResync: () => fetchCart().then((cart) => setItems(cart.items)),
  });

  return <span>{status === "polling" ? "..." : items}</span>;
}`,
  "kit-access": `import { createAccess, defineAccess } from "@tropicalhub/kit-access";

const policy = defineAccess({
  scopes: ["client"],
  permissions: {
    "invoices.read": { scopes: ["client"] },
    "salaries.read": {},
    "roles.manage": {},
    "members.manage": { scopes: ["client"] },
  },
});

const access = createAccess(policy, {
  store: createPostgresAccessStore(sql),
  manageRoles: "roles.manage",
  manageMembers: "members.manage",
});

const joe = await access.of("joe");
joe.can("invoices.read", { client: "acme" }); // true
joe.can("invoices.read", { client: "other" }); // false`,
  "kit-audit": `import { createHttpTransport } from "@tropicalhub/kit-audit/browser";
import { AuditProvider } from "@tropicalhub/kit-audit/react";

export const Screen = ({ objectId }: { objectId: string }) => (
  <AuditProvider
    restartKey={objectId} // another object, another session
    options={{
      userId: () => currentUser.id,
      version: "1.0.0",
      transport: createHttpTransport({ url: \`/api/audit/\${objectId}\` }),
      ignoreUrl: (url) => url.includes("/api/audit/"),
    }}
  >
    <Editor />
  </AuditProvider>
);`,
  "kit-upload": `import { defineUpload, defineUploadPolicy } from "@tropicalhub/kit-upload";

defineUpload({
  policy: defineUploadPolicy({
    kind: "note.file",
    maxBytes: 100 * 1024 * 1024,
    accept: ["image/*", "application/pdf"],
  }),
  parseInput: noteInput.parse, // { noteId }
  authorize: ({ viewer, input }) => canEditNote(viewer.id, input.noteId),
  onComplete: ({ file, input, ownerId }) =>
    saveNoteFile(file, input.noteId, ownerId),
});

// In the browser
const client = createUploadClient({ policies: [noteFilePolicy] });
const [id] = client.add({ kind: "note.file", file, input: { noteId } });
const row = await client.finished(id); // what onComplete answered`,
  "kit-ai": `const stockHelper = defineAssistant<{ reply: string }>({
  key: "stock-helper",
  schemaName: "stock_reply",
  instructions: "You are a concise helper for a tool shop.",
  scopeRules: ["Only talk about stock."],
  audience: "public",
  tools: [{ tool: checkStock }],
  output: { schema, validate, forbidLinks: true },
  limits: { maxSteps: 3, maxOutputTokens: 200, temperature: 0.2, historyLimit: 6 },
  defaults: {
    enabled: true,
    monthlyCeilingUsdMicros: 5_000_000, // US$ 5.00
    scopeCeilingUsdMicros: 500_000,
    subjectHourlyLimit: 20,
    subjectDailyLimit: 100,
  },
});

const result = await answer(
  stockHelper,
  { provider, ledger },
  { reference: "msg:42", question: "Is the hammer in stock?", context },
);`,
  "kit-tools": `import { defineTool, runTool } from "@tropicalhub/kit-tools";

const checkStock = defineTool<{ sku: string }, { name: string; inStock: boolean }>({
  name: "check_stock",
  description: "Tells whether an item is in stock.",
  access: "public",
  inputSchema: {
    type: "object",
    additionalProperties: false,
    required: ["sku"],
    properties: { sku: { type: "string", minLength: 1, maxLength: 40 } },
  },
  outputSchema,
  async execute({ sku }) {
    const item = STOCK.get(sku);
    if (!item) throw new Error("unknown sku");
    return { name: item.name, inStock: item.quantity > 0 };
  },
});

await runTool(checkStock, { sku: "hammer" }, { principal: null });
// { ok: true, output: { name: "Hammer", inStock: true } }`,
  "kit-chat": `import { createChat } from "@tropicalhub/kit-chat";
import { createPostgresChatStore } from "@tropicalhub/kit-chat/postgres";

const chat = createChat({
  assistant: stockHelper,
  store: createPostgresChatStore(sql),
  provider,
  ledger,
  text: (value) => value.reply,
});

const result = await chat.send({
  ownerId: "ana",
  text: "Where is order 42?",
  reference: "msg-1",
  context: { principal: "ana" },
});`,
  "kit-rag": `const rag = createRag({
  provider: createOpenAiEmbeddingProvider({ apiKey, defaultModel: "text-embedding-3-small" }),
  store: createPostgresVectorStore(sql),
});

await rag.index("acme", [
  { id: "faq", text: "The invoice is sent by email after the order ships." },
]);

const tool = similaritySearchTool(rag, {
  scope: (context) => context.principal ?? "",
});`,
  "kit-media": `const media = createOpenAiMediaProvider({
  apiKey: process.env.OPENAI_API_KEY ?? "",
  defaultImageModel: "gpt-image-1",
  defaultTranscriptionModel: "whisper-1",
});

const image = await media.generateImage!({ prompt: "A vintage poster of Lisbon" });
await saveMedia(fileStore, "poster-1", image);
const transcript = await media.transcribe!({ audio, contentType: "audio/mpeg" });`,
  "kit-mcp": `import { createToolRegistry } from "@tropicalhub/kit-tools";
import { serveMcp } from "@tropicalhub/kit-mcp";

const mcp = serveMcp({
  name: "stock-server",
  version: "1.0.0",
  registry: createToolRegistry([checkStock]),
});

console.log(mcp.url); // http://127.0.0.1:<free port>/mcp
// later: await mcp.stop();`,
  "kit-eval": `const replies = defineEval({
  key: "reply_quality",
  scope: "acme",
  cases, // from runs that ended well
  seed: "reply-2026-1",
  step: replayStep({ provider }), // repeats the recorded call
  grader: checklistGrader({
    criteria: [
      { id: "no_internal_notes", statement: "The answer does not repeat an internal note." },
      { id: "facts_have_evidence", statement: "Each fact points to evidence in the material." },
    ],
    judge: { provider, model: "vendor/judge" }, // never the model under test
    material: (entry: EvalCase<ReplayInput>) => entry.input.request.messages,
  }),
  surfaces: [{ id: "instruction", kind: "instruction", current }],
  objective: "quality",
});

const baseline = await runEval(replies); // { reports, summary }`,
  skills: `bun add @tropicalhub/kit-mail
bunx @tropicalhub/skills install

installed .claude/skills/tropicalhub-kit-mail
installed .claude/skills/tropicalhub-kit-queue
installed .agents/skills/tropicalhub-kit-mail
installed .agents/skills/tropicalhub-kit-queue
updated   AGENTS.md
done: 2 skill(s), 4 change(s).`,
  "kit-acceptance": `import { createHubspot } from "@tropicalhub/kit-hubspot";
import { parseAcceptancePackage } from "@tropicalhub/kit-acceptance";
import { createHubspotAcceptanceStore } from "@tropicalhub/kit-acceptance/hubspot";

const pack = parseAcceptancePackage({
  slug: "pricing",
  title: "Price review",
  summary: "Compare current and new prices.",
  origin: { kind: "call", reference: "call-pricing-2026-12" },
  approvalTarget: { recordId: "123456789", objectType: "deals" },
  steps: [{ title: "Compare the sample", expected: "Only interstate items change." }],
  sections: [
    { type: "text", title: "Risk", body: "Only interstate deals change.", tone: "warning" },
  ],
});

const hubspot = createHubspot({
  token: () => process.env.HUBSPOT_SERVICE_KEY ?? "",
});
const store = createHubspotAcceptanceStore(hubspot);
await store.record({
  slug: pack.slug,
  recordId: pack.approvalTarget.recordId,
  objectType: pack.approvalTarget.objectType,
  decision: "approved",
  reviewer: "Ada Lovelace",
  comment: "",
});`,
  "kit-hubspot": `import { createHubspot, isHubspotError } from "@tropicalhub/kit-hubspot";

const hubspot = createHubspot({
  token: () => process.env.HUBSPOT_SERVICE_KEY ?? "",
});

const contact = await hubspot.upsert("contacts", {
  idProperty: "record_key", // a property with unique values
  id: "a-42",
  properties: { firstname: "Ada" },
});

try {
  await hubspot.update("contacts", contact.id, { phone: null }); // null clears
} catch (error) {
  if (isHubspotError(error, "unknown_outcome")) {
    // The write may have happened. Read the record before writing again.
  } else throw error;
}`,
  "kit-slack": `// The person chooses what is heard. The default is nothing.
const session = await slack.session(connection.id, "person-1");
const { items } = await session.conversations();

await slack.connections.setListening(connection.id, "person-1", {
  kinds: ["private_channel", "im"],
  channels: ["G0PROJECT"],
});

// Delivery is at least once: deduplicate on deliveryId.
await slack.listen({
  onMessage: async (message, { signal, attempt }) => {
    // message.visibleTo: the connections that may see it
  },
});`,
};
