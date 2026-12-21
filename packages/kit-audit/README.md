<div align="center">

# 🧾 @tropicalhub/kit-audit

**What people did on the screen and what the server answered, as a timeline anyone can read. It never breaks the screen, never records a secret and says so when something was lost.**

[![npm version](https://img.shields.io/npm/v/@tropicalhub/kit-audit?style=flat-square&color=cb3837&logo=npm)](https://www.npmjs.com/package/@tropicalhub/kit-audit)
[![license: MIT](https://img.shields.io/npm/l/@tropicalhub/kit-audit?style=flat-square&color=blue)](https://www.npmjs.com/package/@tropicalhub/kit-audit)
[![TypeScript](https://img.shields.io/badge/types-included-3178c6?style=flat-square&logo=typescript&logoColor=white)](https://www.npmjs.com/package/@tropicalhub/kit-audit)

</div>

---

## ✨ Why

- 🧾 **A trail for people, not a log dump.** Each event is one short sentence, in order, inside a session.
- 📦 **Delivery you can trust.** Batches, numbers per event, retries with backoff, no duplicates, and a last delivery when the page closes. A gap is reported, not hidden.
- 🛡️ **Privacy first.** Values of bodies, queries, tokens and passwords never enter. E-mails, phones, Brazilian documents and the secrets inside an error message are redacted before the text is cut.
- 🪶 **Never in the way.** An error in the audit stays in the audit.
- 🔌 **One package, the parts you import.** Browser, React, Solid, Node and Next.js on one side; HubSpot, file and OpenTelemetry on the other. Frameworks are optional peers.
- 🩺 **The device too, if you want.** Memory, network, long tasks and web vitals, to know whether it is the system or the machine.
- 🔎 **A command to read it.** `th-audit` shows the timeline, sums it up, searches and compares versions.

## 📦 Install

```bash
bun add @tropicalhub/kit-audit
```

It also runs on Node 22 or later and in any bundler.

## 🚀 Quick start

The screen, with React:

```tsx
import { createHttpTransport } from "@tropicalhub/kit-audit/browser";
import { AuditProvider, useAudit } from "@tropicalhub/kit-audit/react";

export const Screen = ({ objectId }: { objectId: string }) => (
  <AuditProvider
    restartKey={objectId} // another object, another session
    options={{
      userId: () => currentUser.id,
      version: "1.0.0",
      transport: createHttpTransport({ url: `/api/audit/${objectId}` }),
      ignoreUrl: (url) => url.includes("/api/audit/"),
    }}
  >
    <Editor />
  </AuditProvider>
);
```

Clicks, errors, navigation and calls are recorded from here on. Your own lines: `useAudit().record("info", "approved the discount")`.

The server, keeping the record in a HubSpot deal:

```ts
import {
  createAuditHandler,
  createHubspotAuditAppender,
  createHubspotClient,
} from "@tropicalhub/kit-audit/hubspot";

const client = createHubspotClient({ token: process.env.HUBSPOT_ACCESS_TOKEN! });
const handle = createAuditHandler(createHubspotAuditAppender({ request: client.request }));

Bun.serve({
  routes: {
    "/api/audit/:id": {
      POST: async (request) => {
        const { status, json } = await handle(request.params.id, await request.json());
        return Response.json(json, { status });
      },
    },
  },
});
```

Reading it:

```bash
npx -p @tropicalhub/kit-audit th-audit read <objectId> --errors
```

## 🧩 Subpaths

| Import                                           | For                                                                           |
| ------------------------------------------------ | ----------------------------------------------------------------------------- |
| `@tropicalhub/kit-audit`                         | recorder, redaction, sampling, mutation auditor; no DOM and no Node           |
| `/browser`                                       | capture of clicks, errors, navigation, `fetch` and XHR; HTTP transport        |
| `/react`, `/solid`                               | provider and hook that follow the life of the screen                          |
| `/node`, `/next`, `/next/instrumentation`        | requests received and calls made by the server; the route that takes batches  |
| `/hubspot`, `/file`, `/otel`                     | destinations: a property of a HubSpot object, NDJSON or stdout, OpenTelemetry |
| `/cli`                                           | the `th-audit` command as a function                                          |
| `/locale/pt-br`                                  | texts in Brazilian Portuguese                                                 |
| `/testing`, `/browser/testing`, `/solid/testing` | the audit in memory, with a fake clock                                        |

One guide for each is in the package: `npx -p @tropicalhub/kit-audit th-audit guide browser`.

## 🔁 Coming from `@tropicalhub/audit-*`

The ten packages are this one now. The options, the batches and the stored records are the same; what changes are the imports:

| Before                                                                     | Now                                                      |
| -------------------------------------------------------------------------- | -------------------------------------------------------- |
| `@tropicalhub/audit-core`                                                  | `@tropicalhub/kit-audit`                                 |
| `@tropicalhub/audit-browser`, `-react`, `-solid`, `-node`, `-next`, `-cli` | `/browser`, `/react`, `/solid`, `/node`, `/next`, `/cli` |
| `@tropicalhub/audit-transport-hubspot`, `-file`, `-otel`                   | `/hubspot`, `/file`, `/otel`                             |

The whole list is in the [migration guide](./skills/tropicalhub-kit-audit/references/migration.md).

## ⚡ Performance

What a page pays, minified and gzipped, checked in CI:

| Import                                  | gzip                                                                                |
| --------------------------------------- | ----------------------------------------------------------------------------------- |
| `/browser`                              | <!-- bench:size.sizes.kit-audit/browser.gzipBytes /1000 -->10.7 KB                   |
| `/react`, with the browser part         | <!-- bench:size.sizes.kit-audit/react.gzipBytes /1000 -->9.8 KB                     |
| device data, loaded only when turned on | <!-- bench:size.sizes.kit-audit/browser/device/collector.gzipBytes /1000 -->24.1 KB |

## 🤖 For coding agents

The package ships `AGENTS.md`, `llms.txt` and a skill with one guide per area. `bunx @tropicalhub/skills install` puts it in your project.

## 📄 License

MIT
