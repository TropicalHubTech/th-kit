import { describe, expect, it } from "bun:test";
import { DEFAULT_FORMAT_PROFILE as profile } from "./profile.ts";
import { mergeSiblingSessions } from "./merge.ts";
import { parseAuditLog } from "./model.ts";
import { AUDIT_JSON_VERSION, buildAuditJson } from "./read-json.ts";

const RECORD = [
  "Registro de auditoria (formato 2)",
  "texto solto",
  "",
  "## ⋯ 2 sessões omitidas por limite de tamanho (a a b)",
  "",
  "## s1 · 16/10/2026 23:59:58 · usuário 7 (Bia) · staging · v1 · 1366x650 · eventos 2 · erros 0",
  "23:59:58 abre   opened",
  "--- 17/10/2026",
  "00:00:02 recebe fim",
  "⋯ 3 eventos omitidos",
  "",
  "## s1-srv · 16/10/2026 23:59:59 · usuário - · staging · v1 · - · eventos 1 · erros 1",
  "23:59:59 ERRO   POST /x → 500 (1 ms)",
].join("\n");

describe("buildAuditJson", () => {
  it("turns the log into a versioned structure with date, origin and kind", () => {
    const json = buildAuditJson(parseAuditLog(RECORD, profile), profile);
    expect(json.version).toBe(AUDIT_JSON_VERSION);
    expect(json.preamble).toEqual(["texto solto"]);
    expect(json.items[0]).toEqual({
      type: "omitted",
      count: 2,
      from: "a",
      to: "b",
    });
    const [, client, server] = json.items;
    expect(client).toMatchObject({
      type: "session",
      id: "s1",
      startedAt: "16/10/2026 23:59:58",
    });
    expect(client && "lines" in client && client.lines).toEqual([
      {
        date: "16/10/2026",
        time: "23:59:58",
        origin: "client",
        kind: "open",
        label: "abre",
        text: "opened",
      },
      {
        date: "17/10/2026",
        time: "00:00:02",
        origin: "client",
        kind: "remote",
        label: "recebe",
        text: "fim",
      },
      {
        date: "17/10/2026",
        time: null,
        origin: "client",
        kind: null,
        label: null,
        text: "⋯ 3 eventos omitidos",
      },
    ]);
    expect(server && "lines" in server && server.lines[0]).toMatchObject({
      origin: "server",
      kind: "error",
    });
  });

  it("keeps the origin of each line of a merged pair", () => {
    const merged = mergeSiblingSessions(parseAuditLog(RECORD, profile));
    const json = buildAuditJson(merged, profile);
    const session = json.items.find((item) => item.type === "session");
    const origins = session && "lines" in session ? session.lines.map((line) => line.origin) : [];
    expect(origins).toContain("server");
    expect(origins).toContain("client");
  });
});
