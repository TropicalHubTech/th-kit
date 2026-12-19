import { describe, expect, it } from "bun:test";
import { buildAuditJson } from "./read-json.ts";
import { parseAuditLog } from "./model.ts";
import { DEFAULT_FORMAT_PROFILE as profile } from "./profile.ts";
import { readAuditLog, selectAuditLog } from "./read.ts";

const header = (id: string) =>
  `## ${id} · 16/10/2026 10:00:00 · usuário 7 (Bia) · staging · v1 · 1366x650 · eventos 9 · erros 5`;

const RECORD = [
  "Registro de auditoria (formato 2)",
  "",
  header("s1"),
  "10:00:01 ERRO   POST /x → 500 (20 ms)",
  "10:00:02 clique botão salvar",
  "10:00:03 ERRO   POST /x → 500 (20 ms) (×2)",
  "10:00:04 ERRO   POST /y → 500 (20 ms)",
  "--- 17/10/2026",
  "00:00:05 ERRO   POST /x → 500 (20 ms)",
  "00:00:06 clique botão salvar",
  "00:00:07 clique botão salvar",
  "",
  header("s2"),
  "11:00:00 ERRO   POST /x → 500 (20 ms)",
].join("\n");

const lines = (text: string, id: string): string[] => {
  const block = text.split("\n\n").find((part) => part.includes(`## ${id} `));
  return (block ?? "").split("\n").slice(1);
};

describe("groupRepeats", () => {
  it("folds identical errors of a session, summing folded counters, keeping the first line and the last time", () => {
    const text = readAuditLog(RECORD, profile, { groupRepeats: true }) as string;
    expect(lines(text, "s1")).toEqual([
      "10:00:01 ERRO   POST /x → 500 (20 ms) ×4 (até 17/10/2026 00:00:05)",
      "10:00:02 clique botão salvar",
      "10:00:04 ERRO   POST /y → 500 (20 ms)",
      "--- 17/10/2026",
      "00:00:06 clique botão salvar",
      "00:00:07 clique botão salvar",
    ]);
  });

  it("never mixes sessions and leaves the record untouched when off", () => {
    const text = readAuditLog(RECORD, profile, { groupRepeats: true }) as string;
    expect(lines(text, "s2")).toEqual(["11:00:00 ERRO   POST /x → 500 (20 ms)"]);
    expect(readAuditLog(RECORD, profile)).toBe(
      readAuditLog(RECORD, profile, { groupRepeats: false }),
    );
    expect(readAuditLog(RECORD, profile)).toContain("(×2)");
  });

  it("gives the count and last time in JSON only on grouped lines", () => {
    const log = selectAuditLog(RECORD, profile) as NonNullable<ReturnType<typeof selectAuditLog>>;
    const json = buildAuditJson(log, profile, { groupRepeats: true });
    const session = json.items[0];
    if (session?.type !== "session") throw new Error("expected a session");
    expect(session.lines[0]).toMatchObject({
      time: "10:00:01",
      count: 4,
      last: { date: "17/10/2026", time: "00:00:05" },
    });
    expect(session.lines[1]).not.toHaveProperty("count");
    expect(buildAuditJson(parseAuditLog(RECORD, profile), profile).items[0]).toMatchObject({
      lines: expect.arrayContaining([expect.objectContaining({ time: "00:00:05" })]),
    });
  });

  it("writes the group count once: no folded counter left in the JSON text", () => {
    const record = [
      "Registro de auditoria (formato 2)",
      "",
      header("s3"),
      "10:00:01 ERRO   falha (×3)",
      "10:00:02 ERRO   falha",
    ].join("\n");
    const log = selectAuditLog(record, profile) as NonNullable<ReturnType<typeof selectAuditLog>>;
    const session = buildAuditJson(log, profile, { groupRepeats: true }).items[0];
    if (session?.type !== "session") throw new Error("expected a session");
    expect(session.lines).toHaveLength(1);
    expect(session.lines[0]).toMatchObject({ text: "falha", count: 4 });
  });

  it("only reads the collector counter written with the multiplication sign", () => {
    const record = [
      "Registro de auditoria (formato 2)",
      "",
      header("s4"),
      "10:00:01 ERRO   falha",
      "10:00:02 ERRO   falha (x2)",
    ].join("\n");
    const text = readAuditLog(record, profile, { groupRepeats: true }) as string;
    expect(lines(text, "s4")).toEqual(["10:00:01 ERRO   falha", "10:00:02 ERRO   falha (x2)"]);
  });
});
