// `bun run size`: bundles each entry point (minified, tree-shaken) and checks its gzip size against a budget. Run after `tsc -b`
// (the budgets measure the built package, `dist/`). Browser-facing packages get tight budgets and a check that no server code
// rides along; server packages get looser ones that still catch accidental bloat.
import { writeFileSync } from "node:fs";
import { gzipSync } from "node:zlib";

interface Budget {
  name: string;
  entry: string;
  target: "browser" | "bun";
  maxGzipBytes: number;
  external?: string[];
  /** Strings that must NOT appear in the bundle (server code leaking into a client). */
  forbidden?: string[];
}

const SERVER_ONLY = [
  "createRealtimeHub",
  "createChannelRegistry",
  "server.publish",
  "createMemoryOutbox",
];

const DRAFTS_SERVER_ONLY = [
  "createDraftRoutes",
  "kit_drafts",
  "createMemoryDraftRepository",
  "make_interval",
];

const AUDIT_SERVER_ONLY = ["AsyncLocalStorage", '"node:', "gunzipSync", "appendFile"];

export const budgets: Budget[] = [
  {
    name: "kit-audit (core, client-safe)",
    entry: "packages/kit-audit/dist/core/index.js",
    target: "browser",
    maxGzipBytes: 20_350,
    forbidden: AUDIT_SERVER_ONLY,
  },
  {
    name: "kit-audit/core/recorder (recorder only)",
    entry: "packages/kit-audit/dist/core/recorder.js",
    target: "browser",
    maxGzipBytes: 4_300,
    forbidden: AUDIT_SERVER_ONLY,
  },
  {
    // What every page pays: the device collector is opt-in and loaded by a dynamic import.
    name: "kit-audit/browser",
    entry: "packages/kit-audit/dist/browser/index.js",
    target: "browser",
    maxGzipBytes: 10_850,
    external: ["*/collector.js"],
    forbidden: AUDIT_SERVER_ONLY,
  },
  {
    name: "kit-audit/browser (device collector)",
    entry: "packages/kit-audit/dist/browser/device/collector.js",
    target: "browser",
    maxGzipBytes: 24_450,
    forbidden: AUDIT_SERVER_ONLY,
  },
  {
    name: "kit-audit/react (react external)",
    entry: "packages/kit-audit/dist/react/index.js",
    target: "browser",
    maxGzipBytes: 10_000,
    external: ["react", "*/collector.js"],
    forbidden: AUDIT_SERVER_ONLY,
  },
  {
    name: "kit-audit/solid (solid external)",
    entry: "packages/kit-audit/dist/solid/index.js",
    target: "browser",
    maxGzipBytes: 12_150,
    external: ["solid-js", "*/collector.js"],
    forbidden: AUDIT_SERVER_ONLY,
  },
  ...(
    [
      ["node", 6_600],
      ["next", 950],
      ["hubspot", 13_700],
      ["file", 700],
      ["otel", 3_750],
      ["cli", 35_800],
    ] as const
  ).map(([area, maxGzipBytes]): Budget => ({
    name: `kit-audit/${area} (server)`,
    entry: `packages/kit-audit/dist/${area}/index.js`,
    target: "bun",
    maxGzipBytes,
    external: ["@opentelemetry/*"],
  })),
  {
    name: "kit-realtime/protocol (client-safe)",
    entry: "packages/kit-realtime/dist/protocol.js",
    target: "browser",
    maxGzipBytes: 1_450,
    forbidden: SERVER_ONLY,
  },
  {
    name: "kit-realtime-client",
    entry: "packages/kit-realtime-client/dist/index.js",
    target: "browser",
    maxGzipBytes: 2_450,
    forbidden: SERVER_ONLY,
  },
  {
    name: "kit-react (react external)",
    entry: "packages/kit-react/dist/index.js",
    target: "browser",
    maxGzipBytes: 700,
    external: ["react"],
    forbidden: SERVER_ONLY,
  },
  {
    name: "kit-tools",
    entry: "packages/kit-tools/dist/index.js",
    target: "bun",
    maxGzipBytes: 2_000, // +150 B: ToolRefusal
  },
  {
    name: "kit-ai",
    entry: "packages/kit-ai/dist/index.js",
    target: "bun",
    maxGzipBytes: 16_750, // +300 B: the limit a failed call says (`Retry-After`, a subscription that ran out)
  },
  {
    name: "kit-ai/router",
    entry: "packages/kit-ai/dist/router.js",
    target: "bun",
    maxGzipBytes: 2_950, // +250 B: cache rates in the pricing and its table
  },
  {
    name: "kit-ai/decisions",
    entry: "packages/kit-ai/dist/decisions.js",
    target: "bun",
    maxGzipBytes: 4_450, // +250 B: cache rates in the pricing and its table
  },
  // Every driver, with the providers of the kit it builds.
  {
    name: "kit-ai/catalog",
    entry: "packages/kit-ai/dist/catalog.js",
    target: "bun",
    maxGzipBytes: 20_850, // +1.4 KB: the opencode driver, whose prices come with conditions of their own; +400 B: the limit a failed call says
  },
  {
    name: "kit-ai/models (browser)",
    entry: "packages/kit-ai/dist/models.js",
    target: "browser",
    maxGzipBytes: 2_850,
    forbidden: ["api.anthropic.com", "x-api-key"],
  },
  {
    // All of them, as a lookup by maker takes them; one icon imported alone is a few hundred bytes.
    name: "kit-ai/icons (all, browser)",
    entry: "packages/kit-ai/dist/icons.js",
    target: "browser",
    maxGzipBytes: 23_500,
  },
  {
    name: "kit-ai/icons/react (browser)",
    entry: "packages/kit-ai/dist/icons-react.js",
    target: "browser",
    maxGzipBytes: 350,
    external: ["react"],
  },
  // Presentation per revision and the 401 that points to the authorization server.
  {
    name: "kit-mcp",
    entry: "packages/kit-mcp/dist/index.js",
    target: "bun",
    maxGzipBytes: 6_700, // +550 B: the calling client (with its session id) and the body read before authentication
  },
  {
    name: "kit-mcp/client",
    entry: "packages/kit-mcp/dist/client.js",
    target: "bun",
    maxGzipBytes: 4_950, // modern/legacy negotiation, SSE reader, mapping and typed errors
  },
  {
    name: "kit-chat/protocol (client-safe)",
    entry: "packages/kit-chat/dist/protocol.js",
    target: "browser",
    maxGzipBytes: 300,
    forbidden: ["createPostgresChatStore", "createChatServer", "defineAssistant"],
  },
  {
    name: "kit-chat/ag-ui",
    entry: "packages/kit-chat/dist/ag-ui.js",
    target: "browser",
    maxGzipBytes: 900,
    forbidden: ["createPostgresChatStore", "createChatServer", "defineAssistant"],
  },
  {
    name: "kit-chat/client",
    entry: "packages/kit-chat/dist/client.js",
    target: "browser",
    maxGzipBytes: 1_700,
    forbidden: ["createPostgresChatStore", "createChatServer", "defineAssistant"],
  },
  {
    name: "kit-chat/controller",
    entry: "packages/kit-chat/dist/controller.js",
    target: "browser",
    maxGzipBytes: 1_300,
    forbidden: ["createPostgresChatStore", "createChatServer", "defineAssistant"],
  },
  {
    name: "kit-chat/react (react external)",
    entry: "packages/kit-chat/dist/react.js",
    target: "browser",
    maxGzipBytes: 500,
    external: ["react"],
    forbidden: ["createPostgresChatStore", "createChatServer", "defineAssistant"],
  },
  {
    name: "kit-chat (server)",
    entry: "packages/kit-chat/dist/index.js",
    target: "bun",
    maxGzipBytes: 3_900,
    external: ["@tropicalhub/kit-ai"],
  },
  {
    name: "kit-chat/server (server)",
    entry: "packages/kit-chat/dist/server.js",
    target: "bun",
    maxGzipBytes: 3_200,
    external: ["@tropicalhub/kit-ai"],
  },
  {
    name: "kit-chat/postgres (server)",
    entry: "packages/kit-chat/dist/postgres.js",
    target: "bun",
    maxGzipBytes: 1_900,
    external: ["@tropicalhub/kit-ai"],
  },
  {
    name: "kit-media (server)",
    entry: "packages/kit-media/dist/index.js",
    target: "bun",
    maxGzipBytes: 2_600,
  },
  {
    name: "kit-media/server (server)",
    entry: "packages/kit-media/dist/server.js",
    target: "bun",
    maxGzipBytes: 1_800,
  },
  {
    name: "kit-media/client",
    entry: "packages/kit-media/dist/client.js",
    target: "browser",
    maxGzipBytes: 1_300,
    forbidden: ["createOpenAiMediaProvider", "createMediaServer", "createFakeMediaProvider"],
  },
  {
    name: "kit-media/react (react external)",
    entry: "packages/kit-media/dist/react.js",
    target: "browser",
    maxGzipBytes: 850,
    external: ["react"],
    forbidden: ["createOpenAiMediaProvider", "createMediaServer"],
  },
  {
    name: "kit-rag (server)",
    entry: "packages/kit-rag/dist/index.js",
    target: "bun",
    maxGzipBytes: 4_800,
    external: ["@tropicalhub/kit-tools"],
  },
  {
    name: "kit-rag/server (server)",
    entry: "packages/kit-rag/dist/server.js",
    target: "bun",
    maxGzipBytes: 1_400,
    external: ["@tropicalhub/kit-tools"],
  },
  {
    name: "kit-rag/postgres (server)",
    entry: "packages/kit-rag/dist/postgres.js",
    target: "bun",
    maxGzipBytes: 1_550,
    external: ["@tropicalhub/kit-tools"],
  },
  {
    name: "kit-rag/client",
    entry: "packages/kit-rag/dist/client.js",
    target: "browser",
    maxGzipBytes: 1_000,
    forbidden: ["createPostgresVectorStore", "createRagServer", "similaritySearchTool"],
  },
  {
    name: "kit-rag/react (react external)",
    entry: "packages/kit-rag/dist/react.js",
    target: "browser",
    maxGzipBytes: 950,
    external: ["react"],
    forbidden: ["createPostgresVectorStore", "createRagServer", "similaritySearchTool"],
  },
  {
    name: "kit-realtime (server)",
    entry: "packages/kit-realtime/dist/index.js",
    target: "bun",
    maxGzipBytes: 6_250,
  },
  {
    name: "kit-queue (server)",
    entry: "packages/kit-queue/dist/index.js",
    target: "bun",
    maxGzipBytes: 8_450, // +150 B: a recurring tick that failed is tried again, and midnight after daylight saving starts
  },
  {
    name: "kit-queue/postgres (server)",
    entry: "packages/kit-queue/dist/postgres.js",
    target: "bun",
    maxGzipBytes: 3_000, // +400 B: the concurrency key in the claim and the deduped enqueue (2.6 KB before, 3.0 KB now)
  },
  {
    name: "kit-mail (server)",
    entry: "packages/kit-mail/dist/index.js",
    target: "bun",
    maxGzipBytes: 9_600, // +2.3 KB: the brand theme of the layout, logo, hero, items, footer and dark colors (7.0 KB before, 9.3 KB now)
  },
  {
    name: "kit-mail/queue (server)",
    entry: "packages/kit-mail/dist/queue.js",
    target: "bun",
    maxGzipBytes: 2_200,
    external: ["@tropicalhub/kit-queue"],
  },
  {
    name: "kit-auth (server)",
    entry: "packages/kit-auth/dist/index.js",
    target: "bun",
    maxGzipBytes: 8_750,
  },
  {
    name: "kit-auth/postgres (server)",
    entry: "packages/kit-auth/dist/postgres.js",
    target: "bun",
    maxGzipBytes: 1_850,
  },
  {
    name: "kit-auth/invitations (server)",
    entry: "packages/kit-auth/dist/invitations.js",
    target: "bun",
    maxGzipBytes: 1_000,
  },
  {
    name: "kit-auth/invitations/postgres (server)",
    entry: "packages/kit-auth/dist/invitations-postgres.js",
    target: "bun",
    maxGzipBytes: 680,
  },
  {
    name: "kit-auth/saml (server)",
    entry: "packages/kit-auth/dist/saml.js",
    target: "bun",
    maxGzipBytes: 4_800,
    external: ["@node-saml/node-saml", "@xmldom/xmldom"],
  },
  {
    name: "kit-auth/saml/postgres (server)",
    entry: "packages/kit-auth/dist/saml-postgres.js",
    target: "bun",
    maxGzipBytes: 600,
  },
  {
    name: "kit-auth/oauth (server)",
    entry: "packages/kit-auth/dist/oauth.js",
    target: "bun",
    maxGzipBytes: 12_550, // +1050 B: the page for errors not redirected, app schemes, who is at fault
  },
  {
    name: "kit-auth/oauth/postgres (server)",
    entry: "packages/kit-auth/dist/oauth-postgres.js",
    target: "bun",
    maxGzipBytes: 2_200,
  },
  {
    name: "kit-auth/http (server)",
    entry: "packages/kit-auth/dist/http.js",
    target: "bun",
    maxGzipBytes: 3_100,
  },
  {
    name: "kit-auth/quick-sign-in (server)",
    entry: "packages/kit-auth/dist/quick-sign-in.js",
    target: "bun",
    maxGzipBytes: 2_200,
  },
  {
    name: "kit-auth/quick-sign-in/client",
    entry: "packages/kit-auth/dist/quick-sign-in-client.js",
    target: "browser",
    maxGzipBytes: 1_600,
    forbidden: ["defineAuth", "decideQuickSignIn", "node:crypto", "argon2id"],
  },
  {
    name: "kit-auth/quick-sign-in/react (react external)",
    entry: "packages/kit-auth/dist/quick-sign-in-react.js",
    target: "browser",
    maxGzipBytes: 250,
    external: ["react"],
    forbidden: ["defineAuth", "decideQuickSignIn", "node:crypto", "argon2id"],
  },
  {
    name: "kit-auth/access-code (server)",
    entry: "packages/kit-auth/dist/access-code.js",
    target: "bun",
    maxGzipBytes: 5_500,
  },
  {
    name: "kit-auth/access-code/client",
    entry: "packages/kit-auth/dist/access-code-client.js",
    target: "browser",
    maxGzipBytes: 1_700,
    forbidden: ["createAccessCode(", "node:crypto", "timingSafeEqual"],
  },
  {
    name: "kit-auth/access-code/react (react external)",
    entry: "packages/kit-auth/dist/access-code-react.js",
    target: "browser",
    maxGzipBytes: 200,
    external: ["react"],
    forbidden: ["createAccessCode(", "node:crypto"],
  },
  {
    name: "kit-auth/client",
    entry: "packages/kit-auth/dist/client.js",
    target: "browser",
    maxGzipBytes: 2_500,
    forbidden: ["defineAuth", "node:crypto", "argon2id"],
  },
  {
    name: "kit-auth/react (react external)",
    entry: "packages/kit-auth/dist/react.js",
    target: "browser",
    maxGzipBytes: 450,
    external: ["react"],
    forbidden: ["defineAuth", "node:crypto", "argon2id"],
  },
  {
    name: "kit-access (server)",
    entry: "packages/kit-access/dist/index.js",
    target: "bun",
    maxGzipBytes: 3_700,
  },
  {
    name: "kit-access/postgres (server)",
    entry: "packages/kit-access/dist/postgres.js",
    target: "bun",
    maxGzipBytes: 1_950,
  },
  {
    name: "kit-access/policy (client-safe)",
    entry: "packages/kit-access/dist/policy.js",
    target: "browser",
    maxGzipBytes: 900,
    forbidden: ["pg_advisory_xact_lock", "createMemoryAccessStore", "last_owner"],
  },
  {
    name: "kit-upload (server)",
    entry: "packages/kit-upload/dist/index.js",
    target: "bun",
    maxGzipBytes: 9_500,
  },
  {
    name: "kit-upload/postgres (server)",
    entry: "packages/kit-upload/dist/postgres.js",
    target: "bun",
    maxGzipBytes: 1_000,
  },
  {
    name: "kit-upload/folder (server)",
    entry: "packages/kit-upload/dist/folder.js",
    target: "bun",
    maxGzipBytes: 1_050,
  },
  {
    name: "kit-upload/s3 (server)",
    entry: "packages/kit-upload/dist/s3.js",
    target: "bun",
    maxGzipBytes: 3_450,
  },
  {
    name: "kit-upload/protocol (client-safe)",
    entry: "packages/kit-upload/dist/protocol.js",
    target: "browser",
    maxGzipBytes: 1_350,
    forbidden: ["createUploads", "kit_uploads", "AWS4-HMAC-SHA256", "detectContentType"],
  },
  {
    name: "kit-upload/client",
    entry: "packages/kit-upload/dist/client.js",
    target: "browser",
    maxGzipBytes: 7_700, // +1.7 KB: the preview of a chosen file, which reads its type from its bytes
    forbidden: ["createUploads", "kit_uploads", "AWS4-HMAC-SHA256", "detectContentType"],
  },
  {
    name: "kit-upload/react (react external)",
    entry: "packages/kit-upload/dist/react.js",
    target: "browser",
    maxGzipBytes: 3_050, // +1.9 KB: useFilePreview brings the preview, and with it the type by the bytes
    external: ["react"],
    forbidden: ["createUploads", "kit_uploads", "AWS4-HMAC-SHA256", "detectContentType"],
  },
  {
    // Its own entry, so that who only sends files never loads it nor needs sharp.
    name: "kit-upload/pictures (server)",
    entry: "packages/kit-upload/dist/pictures/index.js",
    target: "bun",
    maxGzipBytes: 7_100,
    external: ["sharp"],
  },
  {
    name: "kit-upload/pictures/client",
    entry: "packages/kit-upload/dist/pictures/client.js",
    target: "browser",
    maxGzipBytes: 1_600, // +0.25 KB: a heavy file is drawn again, in the type that is light and loses nothing it had
    forbidden: ["treatLogo", "face-cascade", "sharp"],
  },
  {
    name: "kit-drafts (client-safe core)",
    entry: "packages/kit-drafts/dist/index.js",
    target: "browser",
    maxGzipBytes: 3_800,
    forbidden: DRAFTS_SERVER_ONLY,
  },
  {
    name: "kit-drafts/protocol (client-safe)",
    entry: "packages/kit-drafts/dist/protocol.js",
    target: "browser",
    maxGzipBytes: 800,
    forbidden: DRAFTS_SERVER_ONLY,
  },
  {
    name: "kit-drafts/browser",
    entry: "packages/kit-drafts/dist/browser.js",
    target: "browser",
    maxGzipBytes: 5_650,
    forbidden: DRAFTS_SERVER_ONLY,
  },
  {
    name: "kit-drafts/react (react external)",
    entry: "packages/kit-drafts/dist/react.js",
    target: "browser",
    maxGzipBytes: 3_250, // +0.7 KB: useKeptText, what is typed and sent before the browser answered what it had kept
    external: ["react"],
    forbidden: DRAFTS_SERVER_ONLY,
  },
  {
    name: "kit-drafts/server (server)",
    entry: "packages/kit-drafts/dist/server.js",
    target: "bun",
    maxGzipBytes: 2_150,
  },
  {
    name: "kit-drafts/postgres (server)",
    entry: "packages/kit-drafts/dist/postgres.js",
    target: "bun",
    maxGzipBytes: 1_000,
  },
  {
    name: "kit-workflow (server)",
    entry: "packages/kit-workflow/dist/index.js",
    target: "bun",
    maxGzipBytes: 17_850, // +2.05 KB: the transcript (store, redaction, reading, engine recording) on top of +3.05 KB: writes surviving concurrent writers, idempotency keys, held rewinds and their answers, non-retryable and not-performed actions, repeated answers and one driver per run (12.0 to 14.4 KB), then the declared forward skip of an agent stage, what its declaration refuses and what a jump clears (14.4 to 15.0 KB), and the mark of an approval that ends a run, with 0.1.0 logs without it still open to signals (50 B)
    external: ["@tropicalhub/kit-ai", "@tropicalhub/kit-tools"],
  },
  {
    name: "kit-workflow/postgres (server)",
    entry: "packages/kit-workflow/dist/postgres.js",
    target: "bun",
    maxGzipBytes: 1_500,
    external: ["@tropicalhub/kit-ai", "@tropicalhub/kit-tools"],
  },
  {
    name: "kit-workflow/queue (server)",
    entry: "packages/kit-workflow/dist/queue.js",
    target: "bun",
    maxGzipBytes: 1_250,
    external: ["@tropicalhub/kit-ai", "@tropicalhub/kit-tools", "@tropicalhub/kit-queue"],
  },
  {
    name: "kit-workflow/schedule (server)",
    entry: "packages/kit-workflow/dist/schedule.js",
    target: "bun",
    maxGzipBytes: 1_350,
    external: ["@tropicalhub/kit-ai", "@tropicalhub/kit-tools", "@tropicalhub/kit-queue"],
  },
  {
    name: "kit-eval (server)",
    entry: "packages/kit-eval/dist/index.js",
    target: "bun",
    maxGzipBytes: 9_550,
    external: ["@tropicalhub/kit-ai", "@tropicalhub/kit-tools", "@tropicalhub/kit-workflow"],
  },
  {
    name: "kit-hubspot (server)",
    entry: "packages/kit-hubspot/dist/index.js",
    target: "bun",
    maxGzipBytes: 19_000, // +0.8 KB: raw channel, streamed signed reads, webhook helpers, missing scopes (17.7 KB before, 18.6 KB now)
    // Loaded only when a raw request carries a legacy path.
    external: ["*/migration.js"],
  },
  {
    name: "kit-acceptance (client-safe)",
    entry: "packages/kit-acceptance/dist/index.js",
    target: "browser",
    maxGzipBytes: 5_700, // +600 B: history, versions and conflicts in the memory store (4.9 KB before, 5.6 KB now)
  },
  {
    name: "kit-acceptance/node (server)",
    entry: "packages/kit-acceptance/dist/node.js",
    target: "bun",
    maxGzipBytes: 3_600,
  },
  {
    name: "kit-acceptance/access (server)",
    entry: "packages/kit-acceptance/dist/access.js",
    target: "bun",
    maxGzipBytes: 1_650, // +650 B: the signed pass of a reviewer already signed in (0.9 KB before, 1.6 KB now)
  },
  {
    name: "kit-acceptance/postgres (server)",
    entry: "packages/kit-acceptance/dist/postgres.js",
    target: "bun",
    maxGzipBytes: 2_200,
  },
  {
    name: "kit-acceptance/hubspot (server)",
    entry: "packages/kit-acceptance/dist/hubspot.js",
    target: "bun",
    maxGzipBytes: 1_900,
    external: ["@tropicalhub/kit-hubspot"],
  },
  {
    name: "kit-hubspot/migration (lazy table)",
    entry: "packages/kit-hubspot/dist/migration.js",
    target: "bun",
    maxGzipBytes: 12_000,
  },
  {
    name: "kit-hubspot/cli (check command)",
    entry: "packages/kit-hubspot/dist/cli.js",
    target: "bun",
    maxGzipBytes: 13_500,
  },
  {
    name: "kit-slack (server)",
    entry: "packages/kit-slack/dist/index.js",
    target: "bun",
    // 18_700 before the hardening rounds; the delivery journal, the version-checked store, the read guard, the access-loss events,
    // the silent-socket watchdog and the ordering of edits are behavior the kit promises, not bloat. 22_600 after the first round;
    // 26_300 after the second: journal leases for two processes, the deadline on every call to the journal and the project's callbacks,
    // the abort of a handler, files judged by Slack's own answer, the short membership memory, the limit and splitting of text,
    // thread rotation with a ceiling of calls, and request verification bound to the app. Each is a promise the review asked for.
    // 27_000 after the review of the second round: the audience is judged again before every retry, stores and the dedupe have a
    // deadline, the lease renews on its own timer, and a read or a download is judged again at its end.
    // 27_400 after the third review (27_200 first): a notice names only who still listens (names and direct peers judged), who could not be asked is
    // told by connection, a claimed entry keeps its lease while it is reported, and a retry that cannot read the audience fails loudly.
    // 26_700 after the fourth review (lowered): who is in a private conversation is read from Slack at the decision, by one rule shared
    // by delivery, notices, the recheck and the reads, so the memory of membership, its option and the per-person reads are gone.
    // 27_400 after the fifth review (+610 B over 26_700): every reopening of a socket waits longer than the one before and one gap covers
    // an episode, a stop cancels every wait, the stop and the upkeep work a few entries at a time and always give the journal back, a
    // logger that fails changes nothing, handlers that never end give back what waits behind them, the journal keeps the lease on its own
    // clock, and the loser of a token refresh waits for the winner. The mechanisms they replace (the flags of the loops, the unbounded
    // callback timer, the fixed pause) are gone.
    // 27_900 after the sixth review (+500 B over 27_400): listing what the person's token sees to choose what to hear
    // (`session.conversations`: one Slack method, the kinds the token has the scope for, a page ceiling and the cursor out, about
    // +350 B), and the owner paired with each connection in `onUndelivered` and `onGap` so the project needs no lookup (about +150 B).
    // Four fields of the conversation that nothing read were removed (-65 B).
    // 28_000 after the seventh review (+100 B): the channels a person chose bind an event of unknown kind unless they hear direct
    // chats, only the two answers Slack gives a non-member count as "not in it", and an id somebody chose that changes is told.
    // 28_400 after the eighth review (+400 B): one deadline at the boundary for everything the project provides (stores, journal,
    // secrets, fetch) replaces the per-site ones, a token that stopped working is told once and its listeners are told, and a stop ends the
    // deadlines of the work still running.
    // 29_100 after the ninth review (+700 B): a token refresh that lands late lifts only the needs_reauth a loser marked, an unanswered
    // gap or app token is retried and named, the dedupe store sees the event id alone until somebody is confirmed, a conversation turned
    // private is told, a read that fails is told and not dropped, and every connection a store returns is filtered by app, team and owner.
    // 29_400 after the tenth review (+300 B): the body of an answer is under the same deadline as its headers, a lost needs_reauth
    // notice is told again until accepted, and a stop ends the waits of the gap and project callbacks.
    // 29_800 after the eleventh review (+400 B): one end-of-run signal reaches every project call and network call of the listening run
    // (timers and retries end at stop, no callback starts after it) while the calls the project makes itself keep working before and after a stop.
    // 30_500 after the twelfth to fourteenth reviews (+700 B): tokens Slack rotated are kept in memory, saved again until the store
    // answers and revoked on disconnect, a read never uses a paused or excluding connection, the waits and the journal calls of a stop
    // end with it, and a new id is written only for who is in it.
    // 30_900 after the fifteenth review (+400 B): a paused connection is never read (not even for a revocation, a person or a file), an
    // uncertain send outside the listening can be settled for that one send, and a person who excluded an id keeps it excluded when it changes.
    // 32_500 after the run against a real workspace and the last review (+1,600 B): a failed call says which network failure it was
    // (and never an address or a token), every read is tried again inside its deadline, a token refresh included, two edits of one
    // second are both delivered, and a disconnect leaves no token alive, whatever a refresh is doing meanwhile.
    maxGzipBytes: 32_500,
    external: ["@tropicalhub/kit-tools"],
  },
  {
    name: "kit-slack/tools (AI tools)",
    entry: "packages/kit-slack/dist/tools.js",
    target: "bun",
    // 3_550 (+250 B): a failed call answers why (a fixed reason and sentence per kind, the same text for a conversation that does not
    // exist and one the person may not read), so the model is not left with a bare "failed"; `slack_read_recent` says apart that
    // thread replies were not read. Listing conversations is not a tool.
    maxGzipBytes: 3_550,
    external: ["@tropicalhub/kit-tools", "*/index.js"],
  },
  {
    name: "skills (th-skills CLI)",
    entry: "packages/skills/dist/cli.js",
    target: "bun",
    maxGzipBytes: 9_100,
  },
];

/** `packages/kit-workflow/dist/postgres.js` -> `kit-workflow/postgres`; `.../dist/index.js` -> `kit-workflow`. */
export const sizeKey = (entry: string): string => {
  const [, name, file] = /^packages\/([^/]+)\/dist\/(.+)\.js$/.exec(entry) ?? [];
  if (file === "index") return name as string;
  return `${name}/${(file as string).replace(/\/index$/, "")}`;
};

if (import.meta.main) {
  const sizes: Record<string, { gzipBytes: number; budgetBytes: number }> = {};
  const rows: string[] = [];
  let failed = false;
  for (const budget of budgets) {
    const result = await Bun.build({
      entrypoints: [budget.entry],
      minify: true,
      target: budget.target,
      format: "esm",
      external: budget.external ?? [],
    });
    if (!result.success) {
      console.error(`FAIL ${budget.name}: bundle failed`, result.logs);
      process.exit(1);
    }
    const text = await result.outputs[0]!.text();
    const size = gzipSync(text).length;
    const leaked = (budget.forbidden ?? []).filter((word) => text.includes(word));
    const ok = size <= budget.maxGzipBytes && leaked.length === 0;
    failed ||= !ok;
    sizes[sizeKey(budget.entry)] = { gzipBytes: size, budgetBytes: budget.maxGzipBytes };
    rows.push(
      `${ok ? "ok  " : "FAIL"} ${budget.name.padEnd(38)} ${String(size).padStart(6)} B gzip (budget ${budget.maxGzipBytes})${leaked.length ? `  server code leaked: ${leaked.join(", ")}` : ""}`,
    );
  }
  console.log(rows.join("\n"));
  // Read by `bun run check:bench`, so the sizes written in the READMEs can never drift from the build.
  writeFileSync(
    new URL("../docs/size-latest.json", import.meta.url),
    `${JSON.stringify({ sizes }, null, 2)}\n`,
  );
  process.exit(failed ? 1 : 0);
}
