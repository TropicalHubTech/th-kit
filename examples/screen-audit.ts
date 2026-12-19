/**
 * The audit of a screen, from the browser to a file: the page records and sends batches, and the server keeps one batch per line.
 * Another destination is another `AuditTransport`: `/hubspot`, `/otel` or yours.
 */
import type { AuditBatch } from "@tropicalhub/kit-audit";
import { createHttpTransport, startBrowserAudit } from "@tropicalhub/kit-audit/browser";
import { createNdjsonFileTransport } from "@tropicalhub/kit-audit/file";

/** The route that receives the batches. */
export function serveAudit(path: string) {
  const file = createNdjsonFileTransport({ path });
  return Bun.serve({
    port: 0,
    routes: {
      "/audit": {
        POST: async (request) => {
          const batch = (await request.json().catch(() => null)) as AuditBatch | null;
          if (!batch) return new Response(null, { status: 400 });
          const result = await file.send(batch);
          return new Response(null, { status: result.ok ? 204 : 503 });
        },
      },
    },
  });
}

/** In the page. `ignoreUrl` keeps the audit from recording its own calls. */
export function auditScreen(url: string, userId: string) {
  return startBrowserAudit({
    userId: () => userId,
    version: "1.0.0",
    subject: "order screen",
    transport: createHttpTransport({ url }),
    ignoreUrl: (called) => called.startsWith(url),
  });
}
