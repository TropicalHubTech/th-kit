/** The npm scope of every kit. */
export const SCOPE = "@tropicalhub";

export type GroupId = "background" | "live" | "people" | "forms" | "ai" | "connect";

export interface Kit {
  /** The package name without the scope. */
  slug: string;
  group: GroupId;
  /** What it is, in one line. */
  line: string;
  /** What it takes care of, one plain sentence each. */
  care: readonly string[];
  /** Kits your code imports next to this one, so they go in the package.json too. */
  usedWith: readonly string[];
  /** What it expects your app to have. */
  needs: readonly ("Postgres" | "React")[];
  /** The heart of a first use: a few short lines, not a whole program. */
  sample: string;
}

export const GROUPS: readonly { id: GroupId; name: string }[] = [
  { id: "background", name: "Run work in the background" },
  { id: "live", name: "Keep screens live" },
  { id: "people", name: "Know who is who" },
  { id: "forms", name: "Receive what people send" },
  { id: "ai", name: "Build with AI" },
  { id: "connect", name: "Connect other tools" },
];

export const KITS: readonly Kit[] = [
  {
    slug: "kit-queue",
    group: "background",
    line: "Background jobs on Postgres.",
    care: [
      "Two workers never claim the same job at the same time.",
      "Each queue has its own pool, so a slow API does not stop the rest.",
      "Recurring jobs run without duplicates.",
    ],
    usedWith: [],
    needs: ["Postgres"],
    sample: `const sendReceipt = defineJob({
  kind: "receipt.send",
  schema: receiptSchema,
  attempts: 3,
  handler: ({ payload }) => mail(payload),
});

await enqueueJob(db, sendReceipt, order);`,
  },
  {
    slug: "kit-workflow",
    group: "background",
    line: "AI agents in stages, with people approving.",
    care: [
      "The code decides the next stage. No model reorders one.",
      "An action only runs after its approval, checked twice.",
      "Money has a limit per run and per stage.",
    ],
    usedWith: ["kit-ai"],
    needs: ["Postgres"],
    sample: `const noteFlow = defineWorkflow({
  key: "note_flow",
  stages: [
    agentStage({ name: "draft" }),
    gateStage({ name: "review" }),
    actionStage({ requires: "review" }),
  ],
});`,
  },
  {
    slug: "kit-mail",
    group: "background",
    line: "E-mail with typed templates and a queue.",
    care: [
      "A mail with missing data is refused before it is queued.",
      "Login codes and reset links are wiped after sending.",
      "Unsubscribe links and the suppression list are included.",
    ],
    usedWith: ["kit-queue"],
    needs: [],
    sample: `await mailer.enqueue(store, {
  template: "receipt",
  to: "buyer@example.com",
  props: { orderNumber, link },
  idempotencyKey: "receipt:A-1001",
});`,
  },
  {
    slug: "kit-realtime",
    group: "live",
    line: "Live channels over WebSocket.",
    care: [
      "After a drop, it continues from where the browser stopped.",
      "Events can go through an outbox, inside your transaction.",
      "Whoever may not listen cannot tell that the channel exists.",
    ],
    usedWith: [],
    needs: ["Postgres"],
    sample: `await outbox.append({
  channel: orderFormat.name(token),
  event: "order.shipped",
  payload: { carrier: "ACME Express" },
});`,
  },
  {
    slug: "kit-realtime-client",
    group: "live",
    line: "The browser side of the live channel.",
    care: [
      "It reconnects on its own, waiting a little longer each time.",
      "While the socket is down, your function keeps the screen fresh.",
      "Repeated events are dropped before they reach your code.",
    ],
    usedWith: [],
    needs: [],
    sample: `const client = createBrowserRealtimeClient();

subscribeTo(client, orderFormat, token, {
  on: { "order.shipped": showCarrier },
  onResync: () => refetchOrder(),
});`,
  },
  {
    slug: "kit-react",
    group: "live",
    line: "Realtime for React in one provider and one hook.",
    care: [
      "A new render never subscribes again.",
      "Nothing is listened to until the person is known.",
      "It renders on the server without a mismatch.",
    ],
    usedWith: ["kit-realtime-client", "kit-realtime"],
    needs: ["React"],
    sample: `useChannelEvents(cartFormat, userId, {
  on: {
    "cart.changed": (cart) =>
      setItems(cart.items),
  },
});`,
  },
  {
    slug: "kit-auth",
    group: "people",
    line: "Login, sessions and request limits.",
    care: [
      "A code works once, even when it arrives twice at once.",
      "The sign-in screen never tells strangers who has an account.",
      "Single sign-on over SAML, and an OAuth server for AI assistants.",
    ],
    usedWith: [],
    needs: ["Postgres"],
    sample: `const auth = defineAuth({
  secret: Bun.env.AUTH_SECRET!,
  store: createPostgresAuthStore(sql),
  accounts: { findByEmail, findById },
  methods: { code: true },
  deliverCode: sendLoginCode,
});`,
  },
  {
    slug: "kit-access",
    group: "people",
    line: "Permissions in code, roles on a screen.",
    care: [
      "A misspelled permission does not compile.",
      "Nobody can give a permission they do not hold.",
      "There is always one active owner.",
    ],
    usedWith: [],
    needs: ["Postgres"],
    sample: `const joe = await access.of("joe");

joe.can("invoices.read", {
  client: "acme",
}); // true`,
  },
  {
    slug: "kit-audit",
    group: "people",
    line: "What people did, as a timeline anyone can read.",
    care: [
      "Tokens, passwords and request contents never enter the record.",
      "What is still waiting goes out when the page closes.",
      "An error in the audit never reaches the screen.",
    ],
    usedWith: [],
    needs: [],
    sample: `<AuditProvider
  options={{
    userId: () => currentUser.id,
    version: "1.0.0",
    transport: createHttpTransport({ url }),
  }}
>`,
  },
  {
    slug: "kit-drafts",
    group: "forms",
    line: "Nothing a person types is lost.",
    care: [
      "The draft follows the person to another device.",
      "A send without connection waits, and goes once.",
      "Fields you mark as secret are never kept.",
    ],
    usedWith: [],
    needs: ["Postgres"],
    sample: `export const noteForm = defineDraftForm<Note>({
  form: "note",
  exclude: ["pin"], // never kept
  label: ({ title }) => title,
});`,
  },
  {
    slug: "kit-acceptance",
    group: "forms",
    line: "A review page the client accepts with one click.",
    care: [
      "Each delivery or demand is one package, from a ticket, email, call, Slack or task.",
      "Dynamic sections cover rules, impact, dry-run diffs, screenshots and custom blocks.",
      "Every answer is kept, and an approval holds only for the version it was given to.",
      "Links are checked before the page exists.",
    ],
    usedWith: ["kit-hubspot"],
    needs: ["Postgres"],
    sample: `const store = createHubspotAcceptanceStore(hubspot);
await store.record({
  slug: "pricing",
  recordId: dealId,
  objectType: "deals",
  decision: "approved",
  reviewer: "Ada Lovelace",
  comment: "",
});`,
  },
  {
    slug: "kit-upload",
    group: "forms",
    line: "Uploads that go on from where they stopped.",
    care: [
      "Only what did not arrive is sent again.",
      "The type of a file comes from its bytes, not its name.",
      "Files of any size go through without staying in memory.",
      "Photos and logos can come out treated, centered and clean.",
    ],
    usedWith: [],
    needs: ["Postgres"],
    sample: `defineUploadPolicy({
  kind: "note.file",
  maxBytes: 100 * 1024 * 1024,
  accept: ["image/*", "application/pdf"],
});`,
  },
  {
    slug: "kit-ai",
    group: "ai",
    line: "Assistants with tools and a spending limit.",
    care: [
      "Every paid call is reserved first, so the limit holds.",
      "What a user writes is data, never instructions.",
      "A fake model lets you test without paying.",
    ],
    usedWith: [],
    needs: ["Postgres"],
    sample: `const stockHelper = defineAssistant({
  key: "stock-helper",
  scopeRules: ["Only talk about stock."],
  tools: [{ tool: checkStock }],
  limits: { maxSteps: 3 },
});`,
  },
  {
    slug: "kit-tools",
    group: "ai",
    line: "Declare a tool once, use it everywhere.",
    care: [
      "Permission, input and output are checked in one place.",
      "A field you did not declare never gets out.",
      "An incomplete tool fails when the app starts, with the fix.",
    ],
    usedWith: [],
    needs: [],
    sample: `const checkStock = defineTool({
  name: "check_stock",
  access: "public",
  inputSchema,
  outputSchema,
  execute: ({ sku }) => findItem(sku),
});`,
  },
  {
    slug: "kit-chat",
    group: "ai",
    line: "Conversations with history, approvals and streaming.",
    care: [
      "Each person sees only their own conversations; a repeated message is answered once.",
      "A sensitive tool pauses the conversation and resumes after the decision.",
      "One endpoint speaks SSE and AG-UI, and the React client is hooks only.",
    ],
    usedWith: ["kit-ai"],
    needs: ["Postgres"],
    sample: `const chat = createChat({
  assistant: stockHelper,
  store: createPostgresChatStore(sql),
  provider,
  ledger,
  text: (value) => value.reply,
});`,
  },
  {
    slug: "kit-rag",
    group: "ai",
    line: "Knowledge base with embeddings and similarity search.",
    care: [
      "Chunks on paragraph, line or sentence boundaries and embeds with batching and cache.",
      "Scope is chosen by the app, never by the model, and search doesn't cross it.",
      "Postgres stores vectors without an extension; the web client and React hooks are included.",
    ],
    usedWith: ["kit-tools"],
    needs: ["Postgres"],
    sample: `const rag = createRag({
  provider,
  store: createPostgresVectorStore(sql),
});

const tool = similaritySearchTool(rag, {
  scope: (context) => context.principal ?? "",
});`,
  },
  {
    slug: "kit-media",
    group: "ai",
    line: "Images, speech and transcripts behind one provider.",
    care: [
      "Generate or edit images, speak text and transcribe audio with one contract.",
      "Failures are typed and a deterministic fake works offline.",
      "Generated bytes save straight into a kit-upload file store.",
      "The web route, headless client and React/Next.js hooks ship with it.",
    ],
    usedWith: [],
    needs: [],
    sample: `const media = createOpenAiMediaProvider({
  apiKey,
  defaultImageModel: "gpt-image-1",
});
const image = await media.generateImage!({
  prompt: "A vintage poster of Lisbon",
});
await saveMedia(fileStore, "poster-1", image);`,
  },
  {
    slug: "kit-mcp",
    group: "ai",
    line: "An MCP server from the tools you already have.",
    care: [
      "A tool the caller may not see answers as if it did not exist.",
      "Limits for size, time and calls per minute are built in.",
      "It speaks to current clients and to earlier ones.",
    ],
    usedWith: ["kit-tools"],
    needs: [],
    sample: `const mcp = serveMcp({
  name: "stock-server",
  version: "1.0.0",
  registry: createToolRegistry([checkStock]),
});`,
  },
  {
    slug: "kit-eval",
    group: "ai",
    line: "Find out if a change made your agent better.",
    care: [
      "Some cases stay hidden, so the result can be trusted.",
      "It proposes a change only when hidden cases do not get worse.",
      "It never applies a change by itself.",
    ],
    usedWith: ["kit-workflow", "kit-ai"],
    needs: [],
    sample: `const replies = defineEval({
  key: "reply_quality",
  cases, // from runs that ended well
  step: replayStep({ provider }),
  grader: checklistGrader({ criteria }),
});`,
  },
  {
    slug: "kit-hubspot",
    group: "connect",
    line: "HubSpot for server code.",
    care: [
      "A write that may have happened is never repeated blindly.",
      "A search HubSpot would refuse is stopped before it is sent.",
      "A fake portal in memory lets you test without an account.",
    ],
    usedWith: [],
    needs: [],
    sample: `await hubspot.upsert("contacts", {
  idProperty: "record_key",
  id: "a-42",
  properties: { firstname: "Ada" },
});`,
  },
  {
    slug: "kit-slack",
    group: "connect",
    line: "Slack for server code, in a person's name.",
    care: [
      "Nobody receives a private conversation they are not in.",
      "If messages may have been missed, your code is told.",
      "A fake Slack lets you test without a workspace.",
    ],
    usedWith: [],
    needs: [],
    sample: `await slack.listen({
  onMessage: async (message) => {
    // message.visibleTo:
    // who may see it
  },
});`,
  },
];

const BY_SLUG = new Map(KITS.map((kit) => [kit.slug, kit]));

export function findKit(slug: string): Kit {
  const kit = BY_SLUG.get(slug);
  if (!kit) throw new Error(`There is no kit called "${slug}".`);
  return kit;
}

/** The kit a person means: `queue`, `kit-queue` and `@tropicalhub/kit-queue` are the same one. */
export function kitFromInput(input: string): Kit | undefined {
  const name = input.trim().toLowerCase().replace(`${SCOPE}/`, "");
  return BY_SLUG.get(name) ?? BY_SLUG.get(`kit-${name}`);
}

const groupName = (kit: Kit): string => GROUPS.find(({ id }) => id === kit.group)?.name ?? "";

/** Kits that match every word typed: by what they are, and only when none is, by what they take care of. */
export function searchKits(query: string): readonly Kit[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const matching = (textOf: (kit: Kit) => string[]): readonly Kit[] =>
    KITS.filter((kit) => {
      const text = textOf(kit).join(" ").toLowerCase();
      return words.every((word) => text.includes(word));
    });
  const whatItIs = (kit: Kit): string[] => [kit.slug, kit.line, groupName(kit), ...kit.needs];
  const found = matching(whatItIs);
  return found.length > 0 ? found : matching((kit) => [...whatItIs(kit), ...kit.care]);
}
