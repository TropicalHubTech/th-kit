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
    maxGzipBytes: 4_250,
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
    maxGzipBytes: 1_700,
  },
  { name: "kit-ai", entry: "packages/kit-ai/dist/index.js", target: "bun", maxGzipBytes: 10_000 },
  // Presentation per revision and the 401 that points to the authorization server.
  { name: "kit-mcp", entry: "packages/kit-mcp/dist/index.js", target: "bun", maxGzipBytes: 5_950 },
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
    maxGzipBytes: 8_300,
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
    maxGzipBytes: 11_500,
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
    name: "kit-auth/client",
    entry: "packages/kit-auth/dist/client.js",
    target: "browser",
    maxGzipBytes: 2_200,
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
    maxGzipBytes: 6_000,
    forbidden: ["createUploads", "kit_uploads", "AWS4-HMAC-SHA256", "detectContentType"],
  },
  {
    name: "kit-upload/react (react external)",
    entry: "packages/kit-upload/dist/react.js",
    target: "browser",
    maxGzipBytes: 1_050,
    external: ["react"],
    forbidden: ["createUploads", "kit_uploads", "AWS4-HMAC-SHA256", "detectContentType"],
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
    maxGzipBytes: 2_500,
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
