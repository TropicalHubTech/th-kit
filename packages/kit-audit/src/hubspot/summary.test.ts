import { describe, expect, it } from "bun:test";
import { DEFAULT_FORMAT_PROFILE as profile } from "./profile.ts";
import { parseAuditLog } from "./model.ts";
import { summarizeAuditLog } from "./summary.ts";

const header = (id: string, started: string, errors: number) =>
  `## ${id} · ${started} · usuário 7 (Bia) · staging · v1 · 1366x650 · eventos 9 · erros ${errors}`;

const RECORD = [
  "Registro de auditoria (formato 2)",
  "",
  "## ⋯ 3 sessões omitidas por limite de tamanho (01/10/2026 10:00:00 a 02/10/2026 10:00:00)",
  "",
  header("s1", "16/10/2026 23:59:00", 0),
  "23:59:00 abre   opened",
  "23:59:30 aviso  2 eventos não chegaram (limite da tela, falha de envio ou omitidos por tamanho)",
  "23:59:40 api    GET /slow → 200 (5200 ms)",
  "--- 17/10/2026",
  "00:01:00 recebe fim",
  "",
  header("s1-srv", "16/10/2026 23:59:35", 2),
  "23:59:35 ERRO   POST /orders → 500 (30 ms)",
  "23:59:50 ERRO   POST /orders → 502 (40 ms)",
  "⋯ 4 eventos omitidos",
  "",
  header("s2", "16/10/2026 10:00:00", 1),
  "10:00:00 ERRO   GET /a → 0 (100 ms)",
  "10:00:10 aviso  something",
].join("\n");

describe("summarizeAuditLog", () => {
  const summary = summarizeAuditLog(parseAuditLog(RECORD, profile), profile);

  it("counts logical sessions, errors, warnings, lost and omitted events", () => {
    expect(summary).toMatchObject({
      sessions: 2,
      errors: 3,
      warnings: 2,
      lostEvents: 2,
      omittedEvents: 4,
      omittedSessions: 3,
    });
  });

  it("measures the duration across midnight, pair included", () => {
    const s1 = summary.perSession.find((item) => item.id === "s1");
    expect(s1).toMatchObject({ durationSeconds: 120, hasServerLines: true });
    expect(summary.durationSeconds).toBe(130);
  });

  it("lists slow requests and failures by route", () => {
    expect(summary.slowRequests).toEqual([
      {
        sessionId: "s1",
        date: "16/10/2026",
        time: "23:59:40",
        method: "GET",
        path: "/slow",
        status: "200",
        ms: 5200,
      },
    ]);
    expect(summary.failuresByRoute[0]).toEqual({
      route: "POST /orders",
      count: 2,
      statuses: ["500", "502"],
    });
    expect(
      summarizeAuditLog(parseAuditLog(RECORD, profile), profile, {
        slowMs: 50,
      }).slowRequests,
    ).toHaveLength(2);
  });

  it("narrows to one session, the -srv id meaning the pair", () => {
    for (const sessionId of ["s1", "s1-srv"]) {
      const one = summarizeAuditLog(parseAuditLog(RECORD, profile), profile, {
        sessionId,
      });
      expect(one.sessions).toBe(1);
      expect(one.omittedSessions).toBe(0);
      expect(one.errors).toBe(2);
    }
  });
});

describe("summarizeAuditLog ordering and edges", () => {
  const record = [
    "Registro de auditoria (formato 2)",
    "",
    header("a1", "16/10/2026 10:00:00", 1),
    "10:00:00 abre   opened",
    "10:00:05 api    GET /fast → 200 (1999 ms)",
    "10:00:06 api    GET /edge → 200 (2000 ms)",
    "10:00:07 api    GET /slower → 200 (9000 ms)",
    "10:00:08 api    GET /slow → 200 (4000 ms)",
    "10:00:09 info   GET /info → 200 (9999 ms)",
    "10:00:10 ERRO   POST /b → 500 (10 ms)",
    "10:00:11 ERRO   POST /a → 502 (10 ms)",
    "10:00:12 ERRO   POST /a → 500 (10 ms)",
    "10:00:13 ERRO   POST /c → 500 (10 ms)",
    "10:00:14 ERRO   POST /c → 500 (10 ms)",
    "10:00:15 ERRO   POST /c → 404 (10 ms)",
    "10:00:16 aviso  something",
    "10:00:17 aviso  3 eventos não chegaram (x)",
    "",
    header("a2", "17/10/2026 08:00:00", 0),
    "08:00:00 abre   only one event",
    "",
    header("a3", "18/10/2026 08:00:00", 0),
    "",
    "## ⋯ 2 sessões omitidas por limite de tamanho (01/10/2026 10:00:00 a 02/10/2026 10:00:00)",
    "",
  ].join("\n");
  const log = parseAuditLog(record, profile);
  const summary = summarizeAuditLog(log, profile);

  it("counts a request at exactly the threshold as slow, and sorts slowest first", () => {
    expect(summary.slowRequests.map((item) => item.ms)).toEqual([9000, 4000, 2000]);
    expect(summary.slowRequests.map((item) => item.path)).toEqual(["/slower", "/slow", "/edge"]);
  });

  it("honours a custom threshold", () => {
    const custom = summarizeAuditLog(log, profile, { slowMs: 4000 });
    expect(custom.slowRequests.map((item) => item.ms)).toEqual([9000, 4000]);
  });

  it("sorts failures by count, then by route, with the statuses sorted", () => {
    expect(summary.failuresByRoute).toEqual([
      { route: "POST /c", count: 3, statuses: ["404", "500"] },
      { route: "POST /a", count: 2, statuses: ["500", "502"] },
      { route: "POST /b", count: 1, statuses: ["500"] },
    ]);
  });

  it("counts warnings and lost events, and gives zero duration to sessions with at most one event", () => {
    expect(summary).toMatchObject({
      warnings: 2,
      lostEvents: 3,
      omittedSessions: 2,
      omittedEvents: 0,
      errors: 1,
    });
    const byId = Object.fromEntries(summary.perSession.map((item) => [item.id, item]));
    expect(byId["a1"]).toMatchObject({
      warnings: 2,
      lostEvents: 3,
      durationSeconds: 17,
      hasServerLines: false,
    });
    expect(byId["a2"]).toMatchObject({ durationSeconds: 0, warnings: 0 });
    expect(byId["a3"]).toMatchObject({ durationSeconds: 0 });
    expect(summary.durationSeconds).toBe(17);
  });

  it("does not count omitted sessions when a single session is asked for", () => {
    const one = summarizeAuditLog(log, profile, { sessionId: "a2" });
    expect(one.omittedSessions).toBe(0);
    expect(one.sessions).toBe(1);
  });

  it("reads the date of the session header across months", () => {
    const month = summarizeAuditLog(
      parseAuditLog(
        [
          header("m1", "28/02/2026 23:59:00", 0),
          "23:59:00 abre   a",
          "--- 01/03/2026",
          "00:00:00 recebe b",
        ].join("\n"),
        profile,
      ),
      profile,
    );
    expect(month.durationSeconds).toBe(60);
  });
});
