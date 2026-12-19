import { describe, expect, it } from "bun:test";
import { DEFAULT_FORMAT_PROFILE as profile } from "./profile.ts";
import { parseAuditLine } from "./line.ts";
import { mergeSiblingSessions } from "./merge.ts";
import { parseAuditLog, sessionsOf } from "./model.ts";
import { readAuditLog } from "./read.ts";

const header = (id: string, started: string, errors: number) =>
  `## ${id} · ${started} · usuário 7 (Bia) · staging · v1 · 1366x650 · eventos 3 · erros ${errors}`;

const RECORD = [
  "Registro de auditoria (formato 2)",
  "",
  header("s1", "16/10/2026 23:59:58", 0),
  "23:59:58 abre   opened",
  "23:59:59 clique botão salvar",
  "--- 17/10/2026",
  "00:00:02 recebe fim",
  "",
  header("other", "16/10/2026 10:00:00", 1),
  "10:00:00 ERRO   alone",
  "",
  header("s1-srv", "16/10/2026 23:59:59", 1),
  "23:59:59 api    POST /x → 200 (10 ms)",
  "--- 17/10/2026",
  "00:00:01 ERRO   POST /y → 500 (20 ms)",
  "⋯ 2 eventos omitidos",
].join("\n");

describe("mergeSiblingSessions", () => {
  it("weaves the pair by clock across midnight and marks the origin", () => {
    const merged = mergeSiblingSessions(parseAuditLog(RECORD, profile));
    const sessions = sessionsOf(merged);
    expect(sessions.map((session) => session.id)).toEqual(["s1", "other"]);
    expect(sessions[0]?.errors).toBe(1);
    expect(sessions[0]?.lines).toEqual([
      "23:59:58 [tela] abre   opened",
      "23:59:59 [tela] clique botão salvar",
      "23:59:59 [srv]  api    POST /x → 200 (10 ms)",
      "--- 17/10/2026",
      "00:00:01 [srv]  ERRO   POST /y → 500 (20 ms)",
      "⋯ 2 eventos omitidos",
      "00:00:02 [tela] recebe fim",
    ]);
    expect(sessions[1]?.lines).toEqual(["10:00:00 ERRO   alone"]);
  });

  it("parses a marked line back into origin and kind", () => {
    const line = parseAuditLine("00:00:01 [srv]  ERRO   POST /y → 500", profile);
    expect(line).toMatchObject({
      time: "00:00:01",
      origin: "server",
      kind: "error",
      text: "POST /y → 500",
    });
    expect(parseAuditLine("10:00:00 ERRO   alone", profile)?.origin).toBeNull();
    expect(parseAuditLine("not a line", profile)).toBeNull();
  });

  it("readAuditLog merges on request and --session of the srv half gives the pair", () => {
    const merged = readAuditLog(RECORD, profile, { mergeSiblings: true });
    expect(merged).toContain("[srv]");
    expect(merged).not.toContain("## s1-srv");
    const pair = readAuditLog(RECORD, profile, {
      mergeSiblings: true,
      sessionId: "s1-srv",
    });
    expect(pair).toContain("## s1 ");
    expect(pair).not.toContain("## other");
    const separate = readAuditLog(RECORD, profile, { sessionId: "s1-srv" });
    expect(separate).toContain("## s1-srv");
    expect(separate).not.toContain("[srv]");
  });
});
