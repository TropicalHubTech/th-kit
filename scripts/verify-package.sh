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
const files = Object.fromEntries(readdirSync(dir).map((file) => [`@tropicalhubtech/${file.replace(/^tropicalhubtech-/, "").replace(/-\d.*$/, "")}`, `file:${dir}/${file}`]));
await Bun.write("package.json", JSON.stringify({ name: "consumer", type: "module", private: true, dependencies: files, overrides: files }));
' "$work/tarballs"
bun install >/dev/null
cat > check.ts <<'TS'
import { defineTool } from "@tropicalhubtech/kit-tools";
import { defineAssistant } from "@tropicalhubtech/kit-ai";
import { createMcpServer } from "@tropicalhubtech/kit-mcp";
import { createChannelRegistry } from "@tropicalhubtech/kit-realtime";
import { defineChannelFormat } from "@tropicalhubtech/kit-realtime/protocol";
import { createRealtimeClient } from "@tropicalhubtech/kit-realtime-client";
import { RealtimeProvider } from "@tropicalhubtech/kit-react";
import { defineJob } from "@tropicalhubtech/kit-queue";
import { createPostgresDriver } from "@tropicalhubtech/kit-queue/postgres";
import { defineMailTemplate } from "@tropicalhubtech/kit-mail";
import { createMailer } from "@tropicalhubtech/kit-mail/queue";
for (const value of [defineTool, defineAssistant, createMcpServer, createChannelRegistry, defineChannelFormat, createRealtimeClient, RealtimeProvider, defineJob, createPostgresDriver, defineMailTemplate, createMailer]) {
  if (typeof value !== "function") throw new Error("export missing");
}
console.log("verify-package: all exports resolve from the tarballs");
TS
bun check.ts
for pkg in kit-ai kit-realtime kit-tools kit-mcp kit-react kit-realtime-client kit-queue kit-mail; do
  test -f "node_modules/@tropicalhubtech/$pkg/AGENTS.md" || { echo "missing AGENTS.md in $pkg"; exit 1; }
  test -f "node_modules/@tropicalhubtech/$pkg/llms.txt" || { echo "missing llms.txt in $pkg"; exit 1; }
done
test -f node_modules/@tropicalhubtech/kit-ai/sql/ai-ledger.sql
test -f node_modules/@tropicalhubtech/kit-realtime/sql/realtime-outbox.sql
test -f node_modules/@tropicalhubtech/kit-queue/sql/queue.sql
echo "verify-package: ok"
