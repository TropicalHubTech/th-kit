#!/usr/bin/env bash
# Packs every package and imports each export from the tarball in a clean directory, the way a consumer would.
set -euo pipefail
root="$(cd "$(dirname "$0")/.." && pwd)"
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT
cd "$root"
bunx tsc -b
mkdir -p "$work/tarballs"
for dir in packages/*; do
  (cd "$dir" && bun pm pack --destination "$work/tarballs" --quiet >/dev/null)
done
ls "$work/tarballs"
mkdir -p "$work/consumer" && cd "$work/consumer"
# Overrides make the tarballs resolve each other, since nothing is on a registry yet.
bun -e '
import { readdirSync } from "node:fs";
const dir = process.argv[1];
const files = Object.fromEntries(readdirSync(dir).map((file) => [`@tropicalhub/${file.replace(/^tropicalhub-/, "").replace(/-\d.*$/, "")}`, `file:${dir}/${file}`]));
await Bun.write("package.json", JSON.stringify({ name: "consumer", type: "module", private: true, dependencies: files, overrides: files }));
' "$work/tarballs"
bun install >/dev/null
# The optional peers of kit-auth/saml, at the versions this repository tests with.
bun add "@node-saml/node-saml@$(bun -p 'require(process.argv[1]).version' "$root/packages/kit-auth/node_modules/@node-saml/node-saml/package.json")" "@xmldom/xmldom@$(bun -p 'require(process.argv[1]).version' "$root/packages/kit-auth/node_modules/@xmldom/xmldom/package.json")" >/dev/null
cat > check.ts <<'TS'
import { defineTool } from "@tropicalhub/kit-tools";
import { defineAssistant } from "@tropicalhub/kit-ai";
import { createMcpServer } from "@tropicalhub/kit-mcp";
import { createChannelRegistry } from "@tropicalhub/kit-realtime";
import { defineChannelFormat } from "@tropicalhub/kit-realtime/protocol";
import { createRealtimeClient } from "@tropicalhub/kit-realtime-client";
import { RealtimeProvider } from "@tropicalhub/kit-react";
import { defineJob } from "@tropicalhub/kit-queue";
import { createPostgresDriver } from "@tropicalhub/kit-queue/postgres";
import { defineMailTemplate, createHubspotTransactionalProvider } from "@tropicalhub/kit-mail";
import { createMailer } from "@tropicalhub/kit-mail/queue";
import { defineAuth } from "@tropicalhub/kit-auth";
import { createPostgresAuthStore } from "@tropicalhub/kit-auth/postgres";
import { createAuthRoutes } from "@tropicalhub/kit-auth/http";
import { createAuthClient } from "@tropicalhub/kit-auth/client";
import { AuthProvider } from "@tropicalhub/kit-auth/react";
import { runAuthConformance } from "@tropicalhub/kit-auth/testing";
import { createSamlRoutes, defineSaml } from "@tropicalhub/kit-auth/saml";
import { createPostgresSamlStore } from "@tropicalhub/kit-auth/saml/postgres";
import { createFakeIdentityProvider } from "@tropicalhub/kit-auth/saml/testing";
import { createAccess } from "@tropicalhub/kit-access";
import { defineAccess } from "@tropicalhub/kit-access/policy";
import { createPostgresAccessStore } from "@tropicalhub/kit-access/postgres";
import { runAccessConformance } from "@tropicalhub/kit-access/testing";
import { createHubspot, createFakeHubspot, verifyWebhookSignature } from "@tropicalhub/kit-hubspot";
import { runHubspotConformance } from "@tropicalhub/kit-hubspot/testing";
import { createSlack } from "@tropicalhub/kit-slack";
import { createSlackReadTools } from "@tropicalhub/kit-slack/tools";
import { createTestWorld, createFakeSlack } from "@tropicalhub/kit-slack/testing";
import { runSlackConformance, runConnectionStoreConformance } from "@tropicalhub/kit-slack/conformance";
for (const value of [defineTool, defineAssistant, createMcpServer, createChannelRegistry, defineChannelFormat, createRealtimeClient, RealtimeProvider, defineJob, createPostgresDriver, defineMailTemplate, createHubspotTransactionalProvider, createMailer, defineAuth, createPostgresAuthStore, createAuthRoutes, createAuthClient, AuthProvider, runAuthConformance, createSamlRoutes, defineSaml, createPostgresSamlStore, createFakeIdentityProvider, createAccess, defineAccess, createPostgresAccessStore, runAccessConformance, createHubspot, createFakeHubspot, verifyWebhookSignature, runHubspotConformance, createSlack, createFakeSlack, createSlackReadTools, runSlackConformance, runConnectionStoreConformance, createTestWorld]) {
  if (typeof value !== "function") throw new Error("export missing");
}
console.log("verify-package: all exports resolve from the tarballs");
TS
bun check.ts
# The fake Slack and the test world load under Node too (the conformance suites need Bun's test runner, and say so).
cat > node-check.mjs <<'MJS'
import { createTestWorld } from "@tropicalhub/kit-slack/testing";
const world = await createTestWorld();
const person = await world.connect({ appId: "A1", userId: "UALICE", ownerId: "owner" });
world.fake.say({ channel: "CGEN1", user: "UBOB", text: "hello" });
await world.settle();
if (world.delivered.length !== 1 || person.status !== "active") throw new Error("the fake Slack does not run under Node");
await world.stop();
console.log("verify-package: the fake Slack runs under Node");
MJS
node node-check.mjs
for pkg in kit-ai kit-realtime kit-tools kit-mcp kit-react kit-realtime-client kit-queue kit-mail kit-auth kit-access kit-hubspot kit-slack skills; do
  test -f "node_modules/@tropicalhub/$pkg/AGENTS.md" || { echo "missing AGENTS.md in $pkg"; exit 1; }
  test -f "node_modules/@tropicalhub/$pkg/llms.txt" || { echo "missing llms.txt in $pkg"; exit 1; }
  test -f "node_modules/@tropicalhub/$pkg/LICENSE" || { echo "missing LICENSE in $pkg"; exit 1; }
  test -f "node_modules/@tropicalhub/$pkg/README.md" || { echo "missing README.md in $pkg"; exit 1; }
done
test -f node_modules/@tropicalhub/kit-ai/sql/ai-ledger.sql
test -f node_modules/@tropicalhub/kit-realtime/sql/realtime-outbox.sql
test -f node_modules/@tropicalhub/kit-queue/sql/queue.sql
test -f node_modules/@tropicalhub/kit-auth/sql/auth.sql
test -f node_modules/@tropicalhub/kit-access/sql/access.sql
# The CLI runs from the tarball under Node and Bun against a node_modules fixture (a skill inside a scoped package).
fixture="$work/fixture"
mkdir -p "$fixture/node_modules/@tropicalhub/demo/skills/demo-skill"
printf '{"name":"fixture","private":true}\n' > "$fixture/package.json"
printf '{"name":"@tropicalhub/demo","version":"1.0.0"}\n' > "$fixture/node_modules/@tropicalhub/demo/package.json"
printf -- '---\nname: demo-skill\ndescription: Use when verifying the th-skills tarball.\n---\n\nBody.\n' > "$fixture/node_modules/@tropicalhub/demo/skills/demo-skill/SKILL.md"
cli="$work/consumer/node_modules/@tropicalhub/skills/dist/cli.js"
(cd "$fixture" && node "$cli" install >/dev/null && test -f .claude/skills/demo-skill/.th-skills.json && node "$cli" check >/dev/null && bun "$cli" check >/dev/null)
# The check command runs from the tarball under Node: it lists a legacy path with its replacement. No step may depend on
# today's date: the packed command warns about date versions near their end.
hubspot_cli="$work/consumer/node_modules/@tropicalhub/kit-hubspot/dist/cli.js"
mkdir -p "$work/legacy"
printf 'fetch("https://api.hubapi.com/crm/v3/objects/contacts");\n' > "$work/legacy/client.js"
if node "$hubspot_cli" check --json "$work/legacy" > "$work/legacy.json"; then echo "kit-hubspot check missed a legacy path"; exit 1; fi
if ! grep -q '"replacement": "/crm/objects/' "$work/legacy.json"; then echo "kit-hubspot check gave no replacement"; exit 1; fi
echo "verify-package: ok"
