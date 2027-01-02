#!/usr/bin/env bash
# Packs every package and imports each export from the tarball in a clean directory, the way a consumer would.
set -euo pipefail
root="$(cd "$(dirname "$0")/.." && pwd)"
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT
cd "$root"
if [ "${CI:-}" = "true" ] && [ -d packages/kit-tools/dist ]; then
  echo "verify-package: using the build already made in this clean CI workspace"
else
  rm -rf packages/*/dist # what no source makes any more must not be packed
  bunx tsc -b --force
fi
mkdir -p "$work/tarballs"
pids=()
for dir in packages/*; do
  (cd "$dir" && bun pm pack --destination "$work/tarballs" --quiet >/dev/null) &
  pids+=($!)
done
for pid in "${pids[@]}"; do
  wait "$pid"
done
ls "$work/tarballs"
mkdir -p "$work/consumer" && cd "$work/consumer"
# Overrides make the tarballs resolve each other, since nothing is on a registry yet.
bun -e '
import { readdirSync } from "node:fs";
const dir = process.argv[1];
const files = Object.fromEntries(readdirSync(dir).map((file) => [file.replace(/^tropicalhub-/, "@tropicalhub/").replace(/-\d.*$/, ""), `file:${dir}/${file}`]));
await Bun.write("package.json", JSON.stringify({ name: "consumer", type: "module", private: true, dependencies: files, overrides: files }));
' "$work/tarballs"
bun install >/dev/null
# The optional peers of kit-auth/saml, at the versions this repository tests with.
bun add "@node-saml/node-saml@$(bun -p 'require(process.argv[1]).version' "$root/packages/kit-auth/node_modules/@node-saml/node-saml/package.json")" "@xmldom/xmldom@$(bun -p 'require(process.argv[1]).version' "$root/packages/kit-auth/node_modules/@xmldom/xmldom/package.json")" >/dev/null
# What only sends files must not need sharp: it is not here yet.
bun -e 'await import("@tropicalhub/kit-upload"); await import("@tropicalhub/kit-upload/pictures/client");'
test ! -d node_modules/sharp || { echo "sharp came along without being asked"; exit 1; }
# The optional peer of kit-upload/pictures.
bun add "sharp@$(bun -p 'JSON.parse(require("node:fs").readFileSync(process.argv[1], "utf8")).version' "$root/packages/kit-upload/node_modules/sharp/package.json")" >/dev/null
cat > check.ts <<'TS'
import { defineTool } from "@tropicalhub/kit-tools";
import { defineAssistant } from "@tropicalhub/kit-ai";
import { createModelCatalog } from "@tropicalhub/kit-ai/catalog";
import { claudeIcon } from "@tropicalhub/kit-ai/icons";
import { ModelIcon } from "@tropicalhub/kit-ai/icons/react";
import { modelOptions } from "@tropicalhub/kit-ai/models";
import { KNOWN_PRICES } from "@tropicalhub/kit-ai/prices";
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
import { createQuickSignInRoutes } from "@tropicalhub/kit-auth/quick-sign-in";
import { createQuickSignInClient } from "@tropicalhub/kit-auth/quick-sign-in/client";
import { useQuickSignIn } from "@tropicalhub/kit-auth/quick-sign-in/react";
import { runAuthConformance } from "@tropicalhub/kit-auth/testing";
import { createSamlRoutes, defineSaml } from "@tropicalhub/kit-auth/saml";
import { createPostgresSamlStore } from "@tropicalhub/kit-auth/saml/postgres";
import { createFakeIdentityProvider } from "@tropicalhub/kit-auth/saml/testing";
import { createAccess } from "@tropicalhub/kit-access";
import { defineAccess } from "@tropicalhub/kit-access/policy";
import { createPostgresAccessStore } from "@tropicalhub/kit-access/postgres";
import { runAccessConformance } from "@tropicalhub/kit-access/testing";
import { createUploads } from "@tropicalhub/kit-upload";
import { createUploadClient } from "@tropicalhub/kit-upload/client";
import { createFolderFileStore } from "@tropicalhub/kit-upload/folder";
import { treatLogo, treatPortrait } from "@tropicalhub/kit-upload/pictures";
import { readPicture } from "@tropicalhub/kit-upload/pictures/client";
import { createPostgresUploadStore } from "@tropicalhub/kit-upload/postgres";
import { defineUploadPolicy } from "@tropicalhub/kit-upload/protocol";
import { useUploads } from "@tropicalhub/kit-upload/react";
import { createS3FileStore } from "@tropicalhub/kit-upload/s3";
import { runFileStoreConformance } from "@tropicalhub/kit-upload/testing";
import { defineDraftForm, createDraftStore } from "@tropicalhub/kit-drafts";
import { createBrowserDrafts } from "@tropicalhub/kit-drafts/browser";
import { DraftsProvider } from "@tropicalhub/kit-drafts/react";
import { createDraftRoutes } from "@tropicalhub/kit-drafts/server";
import { createPostgresDraftRepository } from "@tropicalhub/kit-drafts/postgres";
import { runDraftRepositoryConformance } from "@tropicalhub/kit-drafts/testing";
import { parsePutDraft } from "@tropicalhub/kit-drafts/protocol";
import { createHubspot, createFakeHubspot, verifyWebhookSignature } from "@tropicalhub/kit-hubspot";
import { runHubspotConformance } from "@tropicalhub/kit-hubspot/testing";
import { createMemoryAcceptanceStore, parseAcceptancePackage, validateAcceptanceDecisionInput } from "@tropicalhub/kit-acceptance";
import { listAcceptancePackageFiles, readAcceptancePackageFile } from "@tropicalhub/kit-acceptance/node";
import { createHubspotAcceptanceStore } from "@tropicalhub/kit-acceptance/hubspot";
import { deriveAcceptanceAccessCode } from "@tropicalhub/kit-acceptance/access";
import { runAcceptanceStoreConformance, runAcceptanceVersionedConformance } from "@tropicalhub/kit-acceptance/testing";
import { createPostgresAcceptanceStore } from "@tropicalhub/kit-acceptance/postgres";
import { createOpenAiMediaProvider, createFakeMediaProvider, saveMedia, readMedia } from "@tropicalhub/kit-media";
import { createMediaServer } from "@tropicalhub/kit-media/server";
import { createMediaClient } from "@tropicalhub/kit-media/client";
import { MediaClientProvider } from "@tropicalhub/kit-media/react";
import { createFakeMediaClient } from "@tropicalhub/kit-media/testing";
import { createRag, createMemoryVectorStore, similaritySearchTool } from "@tropicalhub/kit-rag";
import { createRagServer } from "@tropicalhub/kit-rag/server";
import { createRagClient } from "@tropicalhub/kit-rag/client";
import { RagProvider } from "@tropicalhub/kit-rag/react";
import { createPostgresVectorStore } from "@tropicalhub/kit-rag/postgres";
import { createFakeRagClient, runVectorStoreConformance } from "@tropicalhub/kit-rag/testing";
import { createChat, createMemoryChatStore } from "@tropicalhub/kit-chat";
import { createChatServer } from "@tropicalhub/kit-chat/server";
import { createChatClient } from "@tropicalhub/kit-chat/client";
import { createChatController } from "@tropicalhub/kit-chat/controller";
import { ChatProvider } from "@tropicalhub/kit-chat/react";
import { createAgUiMapper } from "@tropicalhub/kit-chat/ag-ui";
import { createPostgresChatStore } from "@tropicalhub/kit-chat/postgres";
import { createFakeChatClient, runChatStoreConformance } from "@tropicalhub/kit-chat/testing";
import { createSlack } from "@tropicalhub/kit-slack";
import { createSlackReadTools } from "@tropicalhub/kit-slack/tools";
import { createTestWorld, createFakeSlack } from "@tropicalhub/kit-slack/testing";
import { runSlackConformance, runConnectionStoreConformance } from "@tropicalhub/kit-slack/conformance";
for (const value of [defineTool, defineAssistant, createModelCatalog, ModelIcon, modelOptions, createMcpServer, createChannelRegistry, defineChannelFormat, createRealtimeClient, RealtimeProvider, defineJob, createPostgresDriver, defineMailTemplate, createHubspotTransactionalProvider, createMailer, defineAuth, createPostgresAuthStore, createAuthRoutes, createAuthClient, AuthProvider, createQuickSignInRoutes, createQuickSignInClient, useQuickSignIn, runAuthConformance, createSamlRoutes, defineSaml, createPostgresSamlStore, createFakeIdentityProvider, createAccess, defineAccess, createPostgresAccessStore, runAccessConformance, createUploads, createUploadClient, createFolderFileStore, treatLogo, treatPortrait, readPicture, createPostgresUploadStore, defineUploadPolicy, useUploads, createS3FileStore, runFileStoreConformance, defineDraftForm, createDraftStore, createBrowserDrafts, DraftsProvider, createDraftRoutes, createPostgresDraftRepository, runDraftRepositoryConformance, parsePutDraft, createHubspot, createFakeHubspot, verifyWebhookSignature, runHubspotConformance, parseAcceptancePackage, validateAcceptanceDecisionInput, createMemoryAcceptanceStore, listAcceptancePackageFiles, readAcceptancePackageFile, createHubspotAcceptanceStore, runAcceptanceStoreConformance, runAcceptanceVersionedConformance, createPostgresAcceptanceStore, createOpenAiMediaProvider, createFakeMediaProvider, saveMedia, readMedia, createMediaServer, createMediaClient, MediaClientProvider, createFakeMediaClient, createRag, createMemoryVectorStore, similaritySearchTool, createRagServer, createRagClient, RagProvider, createPostgresVectorStore, createFakeRagClient, runVectorStoreConformance, createChat, createMemoryChatStore, createChatServer, createChatClient, createChatController, ChatProvider, createAgUiMapper, createPostgresChatStore, createFakeChatClient, runChatStoreConformance, createSlack, createFakeSlack, createSlackReadTools, runSlackConformance, runConnectionStoreConformance, createTestWorld]) {
  if (typeof value !== "function") throw new Error("export missing");
}
if (!claudeIcon.paths.length || !KNOWN_PRICES.anthropic) throw new Error("catalog data missing");
console.log("verify-package: all exports resolve from the tarballs");
TS
bun check.ts
# A face is looked for with a file of the package: it has to be found from the tarball and from a server bundled into one file.
cat > portrait.ts <<'TS'
import sharp from "sharp";
import { treatPortrait } from "@tropicalhub/kit-upload/pictures";
const sent = await sharp({ create: { width: 300, height: 400, channels: 3, background: "#ccc" } }).png().toBuffer();
if ((await treatPortrait(sent)).contentType !== "image/webp") throw new Error("the portrait was not treated");
TS
bun portrait.ts
bun build portrait.ts --target bun --external sharp --outdir "$work/consumer/bundled" >/dev/null
(cd / && bun "$work/consumer/bundled/portrait.js")
# kit-audit also runs on Node, where the servers of some projects are: every entry is imported there too.
bun add solid-js@1.9.15 @opentelemetry/api-logs@0.223.0 >/dev/null
cat > audit.mjs <<'JS'
import { AUDIT_VERSION, createAuditRecorder } from "@tropicalhub/kit-audit";
import { ptBR } from "@tropicalhub/kit-audit/locale/pt-br";
import { createCollectingTransport } from "@tropicalhub/kit-audit/testing";
import { startBrowserAudit } from "@tropicalhub/kit-audit/browser";
import { createTestAudit } from "@tropicalhub/kit-audit/browser/testing";
import { AuditProvider as ReactAuditProvider } from "@tropicalhub/kit-audit/react";
import { createAudit } from "@tropicalhub/kit-audit/solid";
import { createTestAudit as createSolidTestAudit } from "@tropicalhub/kit-audit/solid/testing";
import { createServerAudit } from "@tropicalhub/kit-audit/node";
import { createAuditRouteHandler } from "@tropicalhub/kit-audit/next";
import { createAuditInstrumentation } from "@tropicalhub/kit-audit/next/instrumentation";
import { createHubspotAuditAppender } from "@tropicalhub/kit-audit/hubspot";
import { createNdjsonFileTransport } from "@tropicalhub/kit-audit/file";
import { createOtelAuditTransport } from "@tropicalhub/kit-audit/otel";
import { runCli } from "@tropicalhub/kit-audit/cli";
for (const value of [createAuditRecorder, createCollectingTransport, startBrowserAudit, createTestAudit, ReactAuditProvider, createAudit, createSolidTestAudit, createServerAudit, createAuditRouteHandler, createAuditInstrumentation, createHubspotAuditAppender, createNdjsonFileTransport, createOtelAuditTransport, runCli]) {
  if (typeof value !== "function") throw new Error("kit-audit: export missing");
}
if (typeof ptBR.repeated !== "function") throw new Error("kit-audit: locale missing");
const { version } = JSON.parse(await (await import("node:fs/promises")).readFile("node_modules/@tropicalhub/kit-audit/package.json", "utf8"));
if (AUDIT_VERSION !== version) throw new Error(`kit-audit: bundle says ${AUDIT_VERSION}, package is ${version}`);
const test = createTestAudit();
test.audit.record("click", "smoke");
await test.flush();
if (test.last()?.text !== "smoke") throw new Error("kit-audit: nothing recorded");
test.audit.stop();
JS
node audit.mjs
bun audit.mjs
# The command, under Node: help, a guide of its own version, and the skill, which a second run leaves as it is.
audit_cli() { node node_modules/@tropicalhub/kit-audit/dist/cli/bin.js "$@"; }
audit_cli --help >/dev/null
audit_cli guide audit-transport-hubspot > "$work/guide.md"
grep -q "^# HubSpot" "$work/guide.md" || { echo "th-audit guide answered something else"; exit 1; }
mkdir -p "$work/audited" && (cd "$work/audited" && audit="$work/consumer/node_modules/.bin/th-audit" && "$audit" init --skill >/dev/null && "$audit" init --skill > "$work/init.txt")
test -f "$work/audited/.claude/skills/tropicalhub-kit-audit/references/browser.md"
test "$(grep -c "sem mudanças" "$work/init.txt")" = 2 || { echo "th-audit init changed something the second time"; exit 1; }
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
for pkg in kit-ai kit-chat kit-rag kit-media kit-realtime kit-tools kit-mcp kit-react kit-realtime-client kit-queue kit-mail kit-auth kit-access kit-audit kit-upload kit-drafts kit-hubspot kit-acceptance kit-slack skills; do
  test -f "node_modules/@tropicalhub/$pkg/AGENTS.md" || { echo "missing AGENTS.md in $pkg"; exit 1; }
  test -f "node_modules/@tropicalhub/$pkg/llms.txt" || { echo "missing llms.txt in $pkg"; exit 1; }
  test -f "node_modules/@tropicalhub/$pkg/LICENSE" || { echo "missing LICENSE in $pkg"; exit 1; }
  test -f "node_modules/@tropicalhub/$pkg/README.md" || { echo "missing README.md in $pkg"; exit 1; }
done
test -f node_modules/@tropicalhub/kit-acceptance/sql/acceptance.sql
test -f node_modules/@tropicalhub/kit-ai/sql/ai-ledger.sql
test -f node_modules/@tropicalhub/kit-ai/sql/ai-models.sql
test -f node_modules/@tropicalhub/kit-ai/THIRD_PARTY_NOTICES.md
test -f node_modules/@tropicalhub/kit-realtime/sql/realtime-outbox.sql
test -f node_modules/@tropicalhub/kit-queue/sql/queue.sql
test -f node_modules/@tropicalhub/kit-auth/sql/auth.sql
test -f node_modules/@tropicalhub/kit-access/sql/access.sql
test -f node_modules/@tropicalhub/kit-upload/sql/upload.sql
test -f node_modules/@tropicalhub/kit-chat/sql/chat.sql
test -f node_modules/@tropicalhub/kit-rag/sql/rag.sql
test -f node_modules/@tropicalhub/kit-drafts/sql/drafts.sql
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
# thkit runs from the tarball under Node and Bun: the table for scripts, and a plan that knows the package manager.
thkit_cli="$work/consumer/node_modules/thkit/dist/cli.js"
mkdir -p "$work/app"
printf '{"name":"app","private":true}\n' > "$work/app/package.json"
printf 'lockfileVersion: 9\n' > "$work/app/pnpm-lock.yaml"
for runtime in node bun; do
  (cd "$work/app" && "$runtime" "$thkit_cli" list --json | grep -q '"slug": "kit-queue"') || { echo "thkit list failed on $runtime"; exit 1; }
  (cd "$work/app" && "$runtime" "$thkit_cli" add mail --dry-run | grep -q "pnpm add @tropicalhub/kit-queue @tropicalhub/kit-mail") || { echo "thkit add gave another plan on $runtime"; exit 1; }
done
echo "verify-package: ok"
