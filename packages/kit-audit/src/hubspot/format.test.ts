import { gzipSync } from "node:zlib";
import { describe, expect, it } from "bun:test";
import { vi } from "../test-kit/vi.ts";
import type { AuditEvent } from "../core/index.ts";
import {
  AUDIT_MAX_TEXT_CHARACTERS,
  DEFAULT_FORMAT_PROFILE as profile,
  appendAuditBatch,
  cleanAuditText,
  createFormatProfile,
  decodeAuditValue,
  emptyAuditLog,
  encodeAuditValue,
  formatAuditClock,
  formatAuditDateTime,
  normalizeAuditBatch,
  parseAuditLog,
  pruneAuditLog,
  readAuditLog,
  renderAuditLog,
  shrinkAuditLines,
  type AppendOptions,
  type AuditLog,
  type AuditSession,
  type NormalizedAuditBatch,
} from "./index.ts";

const TITLE = "Registro de auditoria (formato 2)";
const PREFIX = profile.compressedPrefix;

// 2026-10-16T17:02:31Z = 14:02:31 in Brasília (UTC-3, no daylight saving time).
const T0 = Date.UTC(2026, 9, 16, 17, 2, 31);
const second = 1000;

type EventInput = Omit<AuditEvent, "n">;

/** Events numbered from `from`, as the screen sends them. */
function numbered(events: EventInput[], from = 1): AuditEvent[] {
  return events.map((event, index) => ({ n: from + index, ...event }));
}

function batch(overrides: Partial<NormalizedAuditBatch> = {}): NormalizedAuditBatch {
  return {
    sessionId: "sess-aaaa1111",
    openedAt: T0,
    userId: "51960450",
    userName: "Lucas Cavalheri",
    version: "1.19.0",
    screen: "1366x650",
    events: numbered([{ at: T0, kind: "open", text: "opened the screen" }]),
    ...overrides,
  };
}

function append(raw: unknown, value: NormalizedAuditBatch, options: Partial<AppendOptions> = {}) {
  return appendAuditBatch(
    raw,
    value,
    { now: T0 + 60 * second, env: "staging", ...options },
    profile,
  );
}

/** Text gzip barely shrinks, so the size limit really applies. */
function noise(seed: number, length: number): string {
  let state = seed * 2654435761 + 1;
  let out = "";
  while (out.length < length) {
    state = (state * 1103515245 + 12345) % 2147483648;
    out += state.toString(36);
  }
  return out.slice(0, length);
}

function eventsFor(
  start: number,
  count: number,
  { error = -1, seed = 1, width = 90, from = 1 } = {},
): AuditEvent[] {
  return numbered(
    Array.from({ length: count }, (_, index) => ({
      at: start + index * second,
      kind: index === error ? ("error" as const) : ("edit" as const),
      text: `${index === error ? "FAIL " : ""}${noise(seed * 1000 + index, width)}`,
    })),
    from,
  );
}

function parse(text: string): AuditLog {
  return parseAuditLog(text, profile);
}

function sessionsIn(log: AuditLog): AuditSession[] {
  return log.items.filter((item): item is AuditSession => item.type === "session");
}

function firstSession(log: AuditLog): AuditSession {
  const [first] = sessionsIn(log);
  if (!first) throw new Error("no session");
  return first;
}

describe("createFormatProfile", () => {
  it("has neutral defaults and is frozen", () => {
    expect(profile).toMatchObject({
      title: "Registro de auditoria",
      compressedPrefix: "th-gzip-v1:",
      timeZone: "America/Sao_Paulo",
      storedBudget: 60_000,
      propertyMaxCharacters: 65_536,
      maxEventsPerBatch: 200,
      maxTextCharacters: 320,
      maxEventNumber: 1_000_000,
      labelWidth: 7,
    });
    expect(profile.labels).toMatchObject({ open: "abre", error: "ERRO" });
    expect(profile.headerWords).toEqual({
      user: "usuário",
      events: "eventos",
      errors: "erros",
    });
    expect(Object.isFrozen(profile)).toBe(true);
    expect(Object.isFrozen(profile.labels)).toBe(true);
    expect(Object.isFrozen(profile.readPrefixes)).toBe(true);
  });

  it("merges the overrides over the defaults", () => {
    const custom = createFormatProfile({
      labels: { error: "ERR" },
      headerWords: { user: "user" },
      readPrefixes: ["old-gzip:"],
      storedBudget: 1000,
    });
    expect(custom.labels.error).toBe("ERR");
    expect(custom.labels.open).toBe("abre");
    expect(custom.headerWords).toEqual({
      user: "user",
      events: "eventos",
      errors: "erros",
    });
    expect(custom.readPrefixes).toEqual(["old-gzip:"]);
  });

  it("refuses what would corrupt the format", () => {
    expect(() => createFormatProfile({ title: "" })).toThrow("title");
    expect(() => createFormatProfile({ title: "a\nb" })).toThrow("title");
    expect(() => createFormatProfile({ compressedPrefix: "a b" })).toThrow("compressedPrefix");
    expect(() => createFormatProfile({ readPrefixes: [""] })).toThrow("readPrefixes");
    expect(() => createFormatProfile({ timeZone: "Nowhere/Land" })).toThrow("timeZone");
    expect(() => createFormatProfile({ labels: { open: "two words" } })).toThrow("labels.open");
    expect(() => createFormatProfile({ headerWords: { errors: "" } })).toThrow(
      "headerWords.errors",
    );
    expect(() => createFormatProfile({ storedBudget: 0 })).toThrow("storedBudget");
    expect(() => createFormatProfile({ maxEventsPerBatch: 1.5 })).toThrow("maxEventsPerBatch");
    expect(() =>
      createFormatProfile({
        storedBudget: 70_000,
        propertyMaxCharacters: 65_536,
      }),
    ).toThrow("below propertyMaxCharacters");
  });
});

describe("cleanAuditText", () => {
  it("collapses to one line, drops control characters and caps the length", () => {
    expect(cleanAuditText("a\n\nb\t c\u0000d", profile)).toBe("a b c d");
    expect(cleanAuditText("x".repeat(400), profile, 10)).toBe(`${"x".repeat(9)}…`);
    expect(cleanAuditText(null, profile)).toBe("");
    expect(cleanAuditText("a b", profile)).toBe("a b");
    expect(cleanAuditText("x".repeat(400), profile)).toHaveLength(320);
  });

  it("never leaves a lone surrogate after cutting text", () => {
    expect(cleanAuditText("😀".repeat(200), profile, 11).isWellFormed()).toBe(true);
    expect(cleanAuditText("a\ud83db", profile).isWellFormed()).toBe(true);
  });
});

describe("clock in the zone of the profile", () => {
  it("prints local time, not the server time", () => {
    expect(formatAuditClock(T0, profile)).toBe("14:02:31");
    expect(formatAuditDateTime(T0, profile)).toBe("16/10/2026 14:02:31");
  });

  it("uses the configured zone", () => {
    const utc = createFormatProfile({ timeZone: "UTC" });
    expect(formatAuditClock(T0, utc)).toBe("17:02:31");
  });
});

describe("compression", () => {
  it("stays plain (readable in the CRM) while it fits", () => {
    expect(encodeAuditValue("short line", profile)).toEqual({
      value: "short line",
      compressed: false,
      fits: true,
    });
  });

  it("compresses once over the budget and decodes back", () => {
    const text = "abc ".repeat(20_000);
    const out = encodeAuditValue(text, profile);
    expect(out.compressed).toBe(true);
    expect(out.value.startsWith(PREFIX)).toBe(true);
    expect(out.fits).toBe(true);
    expect(decodeAuditValue(out.value, profile)).toBe(text);
  });

  it("says it does not fit when even the compressed value is too big", () => {
    expect(encodeAuditValue(noise(7, 200_000), profile).fits).toBe(false);
  });

  it("refuses text above the readable ceiling without compressing it", () => {
    expect(encodeAuditValue("a".repeat(AUDIT_MAX_TEXT_CHARACTERS + 1), profile)).toEqual({
      value: "",
      compressed: false,
      fits: false,
    });
  });

  it("returns null (never throws) for corrupt gzip", () => {
    expect(decodeAuditValue(`${PREFIX}this-is-not-gzip`, profile)).toBeNull();
  });

  it("returns null for a value that explodes past the read ceiling", () => {
    const bomb = `${PREFIX}${gzipSync(Buffer.alloc(9_000_000, 97)).toString("base64")}`;
    expect(decodeAuditValue(bomb, profile)).toBeNull();
  });

  it("reads gzip written under a read-only prefix and writes with its own", () => {
    const legacy = createFormatProfile({ readPrefixes: ["legacy-gzip-v1:"] });
    const value = `legacy-gzip-v1:${gzipSync(Buffer.from("olá")).toString("base64")}`;
    expect(decodeAuditValue(value, legacy)).toBe("olá");
    expect(decodeAuditValue(value, profile)).toBe(value);
    const out = encodeAuditValue("abc ".repeat(20_000), legacy);
    expect(out.value.startsWith("th-gzip-v1:")).toBe(true);
  });

  it("treats undefined and null as an empty value", () => {
    expect(decodeAuditValue(undefined, profile)).toBe("");
    expect(decodeAuditValue(null, profile)).toBe("");
  });

  it("keeps the write budget below the destination limit", () => {
    expect(profile.storedBudget).toBeLessThan(profile.propertyMaxCharacters);
  });
});

describe("append", () => {
  it("opens the session with a header and lines in the zone of the profile", () => {
    const out = append("", batch());
    expect(out).toMatchObject({
      duplicate: false,
      appended: 1,
      pruned: false,
      compressed: false,
    });
    expect(out.value).toBe(
      [
        TITLE,
        "",
        "## sess-aaaa1111 · 16/10/2026 14:02:31 · usuário 51960450 (Lucas Cavalheri) · staging · v1.19.0 · 1366x650 · eventos 1 · erros 0",
        "14:02:31 abre   opened the screen",
      ].join("\n"),
    );
  });

  it("prints the words and labels of a custom profile and reads them back", () => {
    const custom = createFormatProfile({
      title: "Audit trail",
      labels: { open: "open", edit: "edit" },
      labelWidth: 6,
      headerWords: { user: "user", events: "events", errors: "errors" },
    });
    const value = appendAuditBatch("", batch(), { now: T0, env: "prod" }, custom).value;
    expect(value).toContain("Audit trail (formato 2)");
    expect(value).toContain("· user 51960450 (Lucas Cavalheri) · prod ·");
    expect(value).toContain("· events 1 · errors 0");
    expect(value).toContain("14:02:31 open  opened the screen");
    const log = parseAuditLog(value, custom);
    expect(log.preamble).toEqual([]);
    expect(firstSession(log)).toMatchObject({ seq: 1, userId: "51960450" });
    expect(renderAuditLog(log, custom)).toBe(value);
  });

  it("appends to the same session and advances the event counter", () => {
    const first = append("", batch()).value;
    const out = append(
      first,
      batch({
        events: numbered(
          [
            {
              at: T0 + 5 * second,
              kind: "edit",
              text: "row 3 quantity 10 → 12",
            },
          ],
          2,
        ),
      }),
    );
    const log = parse(out.value);
    expect(log.items).toHaveLength(1);
    expect(firstSession(log).seq).toBe(2);
    expect(firstSession(log).lines).toEqual([
      "14:02:31 abre   opened the screen",
      "14:02:36 edita  row 3 quantity 10 → 12",
    ]);
  });

  it("ignores a resent batch: the retry does not duplicate lines", () => {
    const first = append("", batch()).value;
    const out = append(first, batch());
    expect(out).toEqual({
      value: first,
      duplicate: true,
      appended: 0,
      pruned: false,
      compressed: false,
    });
  });

  it("reports a compressed duplicate as compressed", () => {
    const events = numbered(
      Array.from({ length: 40 }, (_, index) => ({
        at: T0 + index * second,
        kind: "edit" as const,
        text: "repeats the same thing ".repeat(6),
      })),
    );
    const first = append("", batch({ events }), { budget: 1000 });
    expect(first.compressed).toBe(true);
    const again = append(first.value, batch({ events }), { budget: 1000 });
    expect(again).toMatchObject({ duplicate: true, compressed: true });
  });

  it("takes only the new events of an overlapping batch", () => {
    const first = append("", batch({ events: eventsFor(T0, 5) })).value;
    const out = append(first, batch({ events: eventsFor(T0, 8) }));
    expect(out).toMatchObject({ duplicate: false, appended: 3 });
    expect(firstSession(parse(out.value)).lines).toHaveLength(8);
  });

  it("says how many events never arrived", () => {
    const first = append("", batch({ events: eventsFor(T0, 3) })).value;
    const out = append(first, batch({ events: eventsFor(T0 + 100 * second, 2, { from: 9 }) }));
    const session = firstSession(parse(out.value));
    expect(session.lines.some((line) => line.includes("5 eventos não chegaram"))).toBe(true);
    expect(session.seq).toBe(10);
  });

  it("uses the singular for one missing event", () => {
    const first = append("", batch()).value;
    const out = append(
      first,
      batch({
        events: numbered([{ at: T0 + second, kind: "edit", text: "x" }], 3),
      }),
    );
    expect(out.value).toContain("1 evento não chegou");
  });

  it("opening again creates another session and the first stays whole", () => {
    let value = append(
      "",
      batch({
        events: numbered([{ at: T0, kind: "error", text: "failed to save" }]),
      }),
    ).value;
    value = append(
      value,
      batch({
        sessionId: "sess-bbbb2222",
        openedAt: T0 + 600 * second,
        events: numbered([{ at: T0 + 600 * second, kind: "open", text: "opened again" }]),
      }),
    ).value;
    const log = parse(value);
    expect(sessionsIn(log).map((item) => item.id)).toEqual(["sess-aaaa1111", "sess-bbbb2222"]);
    expect(firstSession(log).errors).toBe(1);
    expect(firstSession(log).lines[0]).toContain("failed to save");
  });

  it("counts errors in the header", () => {
    const value = append(
      "",
      batch({
        events: numbered([
          { at: T0, kind: "error", text: "a" },
          { at: T0 + second, kind: "warn", text: "b" },
          { at: T0 + 2 * second, kind: "error", text: "c" },
        ]),
      }),
    ).value;
    expect(firstSession(parse(value)).errors).toBe(2);
    expect(value).toContain("· erros 2");
  });

  it("marks the day change so a line after midnight keeps its day", () => {
    const beforeMidnight = Date.UTC(2026, 9, 17, 2, 59, 58); // 23:59:58 BRT on 16/10
    const out = append(
      "",
      batch({
        openedAt: beforeMidnight,
        events: numbered([
          { at: beforeMidnight, kind: "edit", text: "before" },
          { at: beforeMidnight + 5 * second, kind: "edit", text: "after" },
        ]),
      }),
    );
    expect(out.value).toContain("23:59:58 edita  before\n--- 17/10/2026\n00:00:03 edita  after");
    const next = append(
      out.value,
      batch({
        events: numbered([{ at: beforeMidnight + 10 * second, kind: "edit", text: "later" }], 3),
      }),
    );
    expect(next.value).not.toContain("--- 17/10/2026\n00:00:03 edita  after\n---");
    expect(next.value.match(/--- 17\/10\/2026/g)).toHaveLength(1);
  });

  it("keeps text that is not ours and discards an unreadable compressed value", () => {
    const manual = append("hand written note", batch()).value;
    expect(parse(manual).preamble).toEqual(["hand written note"]);
    const corrupt = append(`${PREFIX}xx`, batch()).value;
    expect(corrupt).toContain("ilegível");
    expect(sessionsIn(parse(corrupt))).toHaveLength(1);
  });

  it("caps the preamble in lines and in characters", () => {
    const lines = Array.from({ length: 40 }, (_, i) => `note ${i}`);
    lines.push("y".repeat(900));
    const log = parse(lines.join("\n"));
    expect(log.preamble).toHaveLength(20);
    expect(parse("y".repeat(900)).preamble[0]).toHaveLength(500);
  });

  it("round-trips: render(parse(text)) returns the same text", () => {
    const value = append("", batch({ events: eventsFor(T0, 20, { error: 5 }) })).value;
    expect(renderAuditLog(parse(value), profile)).toBe(value);
  });

  it("survives a CRLF conversion done by the destination editor", () => {
    const value = append("", batch({ events: eventsFor(T0, 4) })).value;
    const crlf = value.replace(/\n/g, "\r\n");
    expect(parse(crlf)).toEqual(parse(value));
    const out = append(crlf, batch({ events: eventsFor(T0, 6) }));
    expect(out.value.match(/## sess-aaaa1111/g)).toHaveLength(1);
  });

  it("prints an unknown kind with the info label", () => {
    const out = append(
      "",
      batch({
        events: [{ n: 1, at: T0, kind: "weird" as AuditEvent["kind"], text: "x" }],
      }),
    );
    expect(out.value).toContain("14:02:31 info   x");
  });

  it('reads a record written with the old "seq" header', () => {
    const old =
      "## sess-aaaa1111 · 16/10/2026 14:00:00 · usuário 1 (Bia) · produção · v1 · 1366x650 · seq 3 · erros 0\n14:00:00 abre   x";
    const log = parse(`${TITLE.replace("2", "1")}\n\n${old}`);
    expect(firstSession(log)).toMatchObject({ id: "sess-aaaa1111", seq: 3 });
    expect(log.preamble).toEqual([]);
    const out = append(
      `${TITLE.replace("2", "1")}\n\n${old}`,
      batch({
        sessionId: "sess-aaaa1111",
        events: numbered([{ at: T0, kind: "edit", text: "fourth" }], 4),
      }),
    );
    expect(out.value.startsWith(TITLE)).toBe(true);
    expect(out.value).toContain("eventos 4");
  });

  it("throws instead of returning an empty value that would wipe the record", () => {
    expect(() => append("", batch(), { budget: 5 })).toThrow("does not fit");
    expect(() => append("", batch(), { budget: 5 })).toThrow(
      expect.objectContaining({ code: "AUDIT_INTERNAL" }) as Error,
    );
  });
});

describe("hooks", () => {
  it("onPrune fires when the record had to be pruned, with what was written", () => {
    const onPrune = vi.fn();
    let value = "";
    for (let index = 0; index < 8; index += 1) {
      value = append(
        value,
        batch({
          sessionId: `sess-${String(index).padStart(8, "0")}`,
          events: eventsFor(T0, 20, { seed: index + 1 }),
        }),
        { budget: 2500, onPrune },
      ).value;
    }
    expect(onPrune).toHaveBeenCalled();
    const info = onPrune.mock.calls.at(-1)?.[0];
    expect(info).toMatchObject({ budget: 2500, sessionId: "sess-00000007" });
    expect(info.size).toBe(value.length);
    expect(typeof info.compressed).toBe("boolean");
  });

  it("onNearLimit fires above 80% of the budget and not below it", () => {
    const onNearLimit = vi.fn();
    append("", batch(), { budget: 10_000, onNearLimit });
    expect(onNearLimit).not.toHaveBeenCalled();
    const out = append("", batch({ events: eventsFor(T0, 5, { width: 100 }) }), {
      budget: 500,
      onNearLimit,
    });
    expect(out.value.length).toBeGreaterThan(400);
    expect(onNearLimit).toHaveBeenCalledOnce();
    expect(onNearLimit.mock.calls[0]?.[0]).toMatchObject({
      budget: 500,
      size: out.value.length,
      ratio: out.value.length / 500,
    });
  });

  it("a hook that throws changes nothing that is written", () => {
    const boom = () => {
      throw new Error("boom");
    };
    const plain = append("", batch({ events: eventsFor(T0, 40) }), {
      budget: 1200,
    });
    const hooked = append("", batch({ events: eventsFor(T0, 40) }), {
      budget: 1200,
      onPrune: boom,
      onNearLimit: boom,
    });
    expect(hooked).toEqual(plain);
  });
});

describe("batch from the screen", () => {
  const now = T0;
  const ok = (overrides: Record<string, unknown> = {}) => ({
    sessionId: "sess-aaaa1111",
    events: [{ n: 1, at: now, kind: "edit", text: "a" }],
    ...overrides,
  });
  const normalize = (body: unknown) => normalizeAuditBatch(body, now, profile);
  const must = (body: unknown): NormalizedAuditBatch => {
    const out = normalize(body);
    if (!out) throw new Error("batch refused");
    return out;
  };

  it("rejects what is not usable", () => {
    expect(normalize(null)).toBeNull();
    expect(normalize("text")).toBeNull();
    expect(normalize(ok({ sessionId: "x" }))).toBeNull();
    expect(normalize(ok({ events: [] }))).toBeNull();
    expect(normalize(ok({ events: "no" }))).toBeNull();
    expect(normalize(ok({ events: [{ n: 1, at: now, text: "  " }] }))).toBeNull();
    expect(normalize(ok({ events: [null, 3, "x"] }))).toBeNull();
  });

  it("rejects event numbers that could corrupt the header", () => {
    for (const n of [0, -1, 1e21, 2 ** 60, Infinity, NaN, "1e3", "5", 1.5, 1_000_001]) {
      expect(normalize(ok({ events: [{ n, at: now, text: "a" }] }))).toBeNull();
    }
  });

  it("accepts schemaVersion 1 or absent and refuses a version it does not know", () => {
    expect(normalize(ok({ schemaVersion: 1 }))).not.toBeNull();
    expect(normalize(ok({ schemaVersion: null }))).not.toBeNull();
    expect(normalize(ok())).not.toBeNull();
    expect(normalize(ok({ schemaVersion: 2 }))).toBeNull();
    expect(normalize(ok({ schemaVersion: "1" }))).toBeNull();
  });

  it("ignores extra fields and an optional source", () => {
    const out = must(ok({ source: "node", other: { a: 1 } }));
    expect(out).not.toHaveProperty("source");
    expect(out).not.toHaveProperty("other");
  });

  it('drops duplicated numbers and non-string text instead of printing "[object Object]"', () => {
    const out = must(
      ok({
        events: [
          { n: 1, at: now, text: "a" },
          { n: 1, at: now, text: "again" },
          { n: 2, at: now, text: { a: 1 } },
          { n: 3, at: now, text: "c" },
        ],
      }),
    );
    expect(out.events.map((event) => event.text)).toEqual(["a", "c"]);
  });

  it("treats a non-string kind as info, so a fake error cannot hide from the error count", () => {
    const out = must(ok({ events: [{ n: 1, at: now, kind: ["error"], text: "a" }] }));
    expect(out.events[0]?.kind).toBe("info");
    const value = appendAuditBatch("", out, { now, env: "staging" }, profile).value;
    expect(firstSession(parse(value)).errors).toBe(0);
    expect(value).toContain("info   a");
  });

  it("corrects the device clock by the difference to the server clock", () => {
    const out = must(
      ok({
        sentAt: now - 3_600_000,
        events: [{ n: 1, at: now - 3_600_000 - 2000, kind: "edit", text: "a" }],
      }),
    );
    expect(out.events[0]?.at).toBe(now - 2000);
  });

  it("does not let an absurd clock send a line to the future or to last year", () => {
    const out = must(
      ok({
        events: [
          { n: 1, at: now + 10 ** 12, text: "a" },
          { n: 2, at: 0, text: "b" },
          { n: 3, at: "nope", text: "c" },
        ],
      }),
    );
    const times = out.events.map((event) => event.at);
    expect(Math.max(...times)).toBeLessThanOrEqual(now + 60_000);
    expect(Math.min(...times)).toBeGreaterThanOrEqual(now - 86_400_000);
  });

  it("cleans the fields, falls back to info, sorts by number and limits the batch", () => {
    const events = Array.from({ length: 300 }, (_, i) => ({
      n: i + 1,
      at: now + (300 - i),
      kind: "hack",
      text: `e${i}`,
    }));
    const out = must(
      ok({
        userId: "12x",
        userName: "Bia · (X)",
        version: " 1.2 .3 ",
        screen: "wide",
        events,
      }),
    );
    expect(out.events).toHaveLength(200);
    expect(out.events.every((event) => event.kind === "info")).toBe(true);
    const numbers = out.events.map((event) => event.n);
    expect(numbers).toEqual([...numbers].sort((a, b) => a - b));
    expect(out).toMatchObject({
      userId: "",
      userName: "Bia X",
      version: "1.2.3",
      screen: "",
    });
  });

  it('uses "?" for a version that is empty after cleaning', () => {
    expect(must(ok({ version: "·()" })).version).toBe("?");
  });

  it("takes openedAt from the first event when it is missing", () => {
    const out = must(
      ok({
        events: [
          { n: 2, at: now + 5000, text: "b" },
          { n: 1, at: now + 1000, text: "a" },
        ],
      }),
    );
    expect(out.openedAt).toBe(now + 1000);
  });

  it("cannot forge a session header through any event text", () => {
    const forged =
      "## sess-forged01 · 16/10/2026 14:00:00 · usuário 1 · produção · v1 · - · eventos 9 · erros 0";
    const value = append("", must(ok({ events: [{ n: 1, at: now, text: forged }] }))).value;
    expect(sessionsIn(parse(value)).map((item) => item.id)).toEqual(["sess-aaaa1111"]);
  });

  it("honours the limits of the profile", () => {
    const small = createFormatProfile({
      maxEventsPerBatch: 2,
      maxEventNumber: 5,
    });
    const out = normalizeAuditBatch(
      ok({
        events: [
          { n: 1, at: now, text: "a" },
          { n: 9, at: now, text: "b" },
          { n: 3, at: now, text: "c" },
        ],
      }),
      now,
      small,
    );
    expect(out?.events.map((event) => event.n)).toEqual([1]);
  });
});

describe("shrinkAuditLines", () => {
  const lines = Array.from(
    { length: 50 },
    (_, i) => `00:00:${String(i).padStart(2, "0")} edita  l${i}`,
  );
  const shrink = (input: string[], shape: Parameters<typeof shrinkAuditLines>[1]) =>
    shrinkAuditLines(input, shape, profile);

  it("leaves a short list alone", () => {
    expect(shrink(lines.slice(0, 10), { head: 5, tail: 5, context: 0 })).toHaveLength(10);
  });

  it("keeps the start, the end and the surroundings of the error; the rest becomes a count", () => {
    const withError = [...lines];
    withError[25] = "00:00:25 ERRO   blew up";
    const out = shrink(withError, { head: 3, tail: 3, context: 2 });
    expect(out.filter((l) => l.startsWith("⋯")).join("|")).toBe(
      "⋯ 20 eventos omitidos|⋯ 19 eventos omitidos",
    );
    expect(out).toContain("00:00:25 ERRO   blew up");
    expect(out).toContain("00:00:23 edita  l23");
    expect(out).toContain("00:00:49 edita  l49");
    expect(out).not.toContain("00:00:10 edita  l10");
  });

  it("adds up old omissions instead of counting them as one event", () => {
    const once = shrink(lines, { head: 2, tail: 2, context: 0 });
    const twice = shrink(once, { head: 1, tail: 1, context: 0 });
    expect(twice.join("\n")).toContain("⋯ 48 eventos omitidos");
  });

  it("merges neighbouring omission markers into one", () => {
    const marked = ["a", "⋯ 3 eventos omitidos", "b", "c", "d", "e"];
    expect(shrink(marked, { head: 2, tail: 1, context: 0 })).toEqual([
      "a",
      "⋯ 6 eventos omitidos",
      "e",
    ]);
  });

  it("uses the singular for a single omitted event", () => {
    const out = shrink(["a", "b", "00:00:00 ERRO   x", "c", "d"], {
      head: 1,
      tail: 1,
      context: 0,
    });
    expect(out).toEqual([
      "a",
      "⋯ 1 evento omitido",
      "00:00:00 ERRO   x",
      "⋯ 1 evento omitido",
      "d",
    ]);
  });

  it("keeps the date mark", () => {
    const dated = [...lines];
    dated[30] = "--- 17/10/2026";
    expect(shrink(dated, { head: 2, tail: 2, context: 0 })).toContain("--- 17/10/2026");
  });

  it("keeps only the first and last errors of a flood", () => {
    const flood = Array.from({ length: 300 }, (_, i) => `00:00:00 ERRO   boom ${i}`);
    const out = shrink(flood, { head: 0, tail: 0, context: 0, maxErrors: 4 });
    expect(out.filter((line) => line.includes("boom"))).toEqual([
      "00:00:00 ERRO   boom 0",
      "00:00:00 ERRO   boom 1",
      "00:00:00 ERRO   boom 298",
      "00:00:00 ERRO   boom 299",
    ]);
  });

  it("knows the error label of a custom profile", () => {
    const custom = createFormatProfile({ labels: { error: "ERR" } });
    const input = [...lines];
    input[25] = "00:00:25 ERR    blew up";
    const out = shrinkAuditLines(input, { head: 1, tail: 1, context: 0 }, custom);
    expect(out).toContain("00:00:25 ERR    blew up");
  });
});

describe("pruning", () => {
  const budget = 6_000;

  function build(sessions: Array<{ count: number; error?: number }>): string {
    let value = "";
    sessions.forEach((session, index) => {
      value = appendAuditBatch(
        value,
        batch({
          sessionId: `sess-${String(index).padStart(8, "0")}`,
          openedAt: T0 + index * 3_600_000,
          events: eventsFor(T0 + index * 3_600_000, session.count, {
            error: session.error ?? -1,
            seed: index + 1,
          }),
        }),
        { now: T0 + 86_400_000, env: "staging", budget: 10 ** 9 },
        profile,
      ).value;
    });
    return value;
  }

  const sizeOf = (log: AuditLog, limit = budget) =>
    encodeAuditValue(renderAuditLog(log, profile), profile, limit);
  const prune = (log: AuditLog, limit = budget, protectedSessionId?: string) =>
    pruneAuditLog(log, profile, limit, { protectedSessionId });

  it("does not prune what fits", () => {
    const log = parse(build([{ count: 3 }]));
    expect(prune(log)).toEqual({ log, pruned: false });
  });

  it("drops clean middle sessions first and leaves one marker with the count", () => {
    const log = parse(
      build([
        { count: 6, error: 2 },
        ...Array.from({ length: 12 }, () => ({ count: 30 })),
        { count: 4 },
        { count: 4 },
      ]),
    );
    const { log: pruned, pruned: did } = prune(log);
    expect(did).toBe(true);
    expect(sizeOf(pruned).fits).toBe(true);
    const ids = sessionsIn(pruned).map((item) => item.id);
    expect(ids[0]).toBe("sess-00000000");
    expect(ids.slice(-2)).toEqual(["sess-00000013", "sess-00000014"]);
    const marker = pruned.items.find((item) => item.type === "omitted");
    expect(marker).toBeDefined();
    expect(pruned.items[1]).toBe(marker);
    expect(renderAuditLog(pruned, profile)).toContain("por limite de tamanho");
  });

  it("a session with an error survives while there is a clean session to drop", () => {
    const log = parse(
      build([
        { count: 5 },
        { count: 20, error: 8 },
        ...Array.from({ length: 10 }, () => ({ count: 25 })),
        { count: 3 },
        { count: 3 },
      ]),
    );
    const { log: pruned } = prune(log);
    expect(sizeOf(pruned).fits).toBe(true);
    const errorSession = sessionsIn(pruned).find((item) => item.id === "sess-00000001");
    expect(errorSession?.lines.some((line) => line.includes("FAIL"))).toBe(true);
  });

  it("the first session with an error keeps the error even when heavily shrunk", () => {
    const log = parse(build([{ count: 400, error: 200 }, { count: 2 }, { count: 2 }]));
    const { log: pruned } = prune(log, 2_500);
    expect(sizeOf(pruned, 2_500).fits).toBe(true);
    const first = firstSession(pruned);
    expect(first.id).toBe("sess-00000000");
    expect(first.lines.some((line) => line.includes("FAIL"))).toBe(true);
  });

  it("a one-session marker parses back and never inflates the first session", () => {
    const text = [
      TITLE,
      "",
      "## sess-00000000 · 16/10/2026 14:00:00 · usuário - · staging · v1 · - · eventos 1 · erros 0",
      "14:00:00 abre   x",
      "",
      "## ⋯ 1 sessão omitida por limite de tamanho (16/10/2026 15:00:00 a 16/10/2026 15:00:00)",
      "",
      "## ⋯ 2 sessões omitidas por limite de tamanho (16/10/2026 15:00:00 a 16/10/2026 17:00:00)",
    ].join("\n");
    const log = parse(text);
    expect(log.items.map((item) => item.type)).toEqual(["session", "omitted", "omitted"]);
    expect(firstSession(log).lines).toEqual(["14:00:00 abre   x"]);
    expect(renderAuditLog(log, profile)).toBe(text);
  });

  it("dropping one session at a time leaves the first session untouched", () => {
    let log = parse(
      build([
        { count: 6 },
        ...Array.from({ length: 5 }, () => ({ count: 10 })),
        { count: 2 },
        { count: 2 },
      ]),
    );
    const firstLines = firstSession(log).lines.length;
    for (const limit of [3_500, 3_000, 2_600, 2_200]) {
      log = prune(log, limit).log;
      expect(firstSession(log).lines.length).toBe(firstLines);
      expect(
        parse(renderAuditLog(log, profile)).items.filter((item) => item.type === "omitted"),
      ).toHaveLength(1);
    }
  });

  it("never goes above the budget in any composition (many draws)", () => {
    let seed = 42;
    const rand = (n: number): number => {
      seed = (seed * 1103515245 + 12345) % 2147483648;
      return seed % n;
    };
    for (let round = 0; round < 60; round += 1) {
      const sessions = Array.from({ length: 1 + rand(25) }, () => ({
        count: 1 + rand(80),
        error: rand(3) === 0 ? rand(40) : -1,
      }));
      const log = parse(build(sessions));
      const limit = 1_500 + rand(8_000);
      const { log: pruned } = prune(log, limit);
      expect(sizeOf(pruned, limit).fits).toBe(true);
      const text = renderAuditLog(pruned, profile);
      expect(renderAuditLog(parse(text), profile)).toBe(text);
    }
  });

  it("the last resort never overflows even with a tiny budget", () => {
    const log = parse(build([{ count: 50, error: 3 }, { count: 50 }]));
    const { log: pruned } = prune(log, 200);
    expect(sizeOf(pruned, 200).fits).toBe(true);
    expect(prune(log, 40).log.items.every((item) => item.type === "omitted")).toBe(true);
  });

  it("a flood of distinct errors still fits, with the first error, the tail and more than the title", () => {
    const errors = Array.from({ length: 5_000 }, (_, i) => ({
      at: T0 + i * 10,
      kind: "error" as const,
      text: `failure ${i} ${noise(i, 120)}`,
    }));
    let value = "";
    for (let from = 0; from < errors.length; from += 200) {
      value = append(value, batch({ events: numbered(errors.slice(from, from + 200), from + 1) }), {
        now: T0,
      }).value;
      expect(value.length).toBeLessThanOrEqual(profile.storedBudget);
    }
    const text = decodeAuditValue(value, profile) ?? "";
    expect(text.length).toBeGreaterThan(TITLE.length + 400);
    expect(text).toContain("failure 0 ");
    expect(text).toContain("failure 4999 ");
  });

  it("identical events beyond the ceiling are never silently cut or frozen", () => {
    let value = "";
    for (let round = 0; round < 120; round += 1) {
      value = append(
        value,
        batch({
          events: numbered(
            Array.from({ length: 200 }, () => ({
              at: T0,
              kind: "edit" as const,
              text: "repeats the same thing",
            })),
            round * 200 + 1,
          ),
        }),
        { now: T0 },
      ).value;
      const text = decodeAuditValue(value, profile) ?? "";
      expect(text.length).toBeLessThanOrEqual(AUDIT_MAX_TEXT_CHARACTERS);
      expect(value.length).toBeLessThanOrEqual(profile.storedBudget);
    }
    expect(firstSession(parse(decodeAuditValue(value, profile) ?? "")).seq).toBe(120 * 200);
  });

  it("the session that just received the batch is not cut ahead of older middle sessions", () => {
    const log = parse(
      build([
        { count: 3 },
        { count: 30, error: 4 },
        { count: 30, error: 5 },
        { count: 30 },
        { count: 3 },
        { count: 3 },
      ]),
    );
    const target = "sess-00000002";
    const { log: pruned } = prune(log, 2_800, target);
    expect(sessionsIn(pruned).some((item) => item.id === target)).toBe(true);
  });

  it("appending prunes by itself and writes at most the budget", () => {
    let value = "";
    for (let index = 0; index < 40; index += 1) {
      value = append(
        value,
        batch({
          sessionId: `sess-${String(index).padStart(8, "0")}`,
          openedAt: T0 + index * 1000,
          events: eventsFor(T0 + index * 1000, 60, {
            seed: index + 1,
            width: 120,
          }),
        }),
        { now: T0 },
      ).value;
      expect(value.length).toBeLessThanOrEqual(profile.storedBudget);
    }
    expect(value.startsWith(PREFIX)).toBe(true);
    const text = decodeAuditValue(value, profile) ?? "";
    expect(text).toContain("sess-00000039");
    expect(text).toContain("sess-00000000");
  });

  it("an empty log fits and is returned as is", () => {
    const log = emptyAuditLog();
    expect(prune(log)).toEqual({ log, pruned: false });
  });
});

describe("reading", () => {
  const value = (() => {
    let out = "";
    const put = (sessionId: string, kind: "error" | "open") => {
      out = append(
        out,
        batch({
          sessionId,
          events: numbered([{ at: T0, kind, text: "x" }]),
        }),
        { now: T0 },
      ).value;
    };
    put("sess-aaaa1111", "error");
    put("sess-bbbb2222", "open");
    put("sess-cccc3333", "open");
    return out;
  })();
  const read = (filter?: Parameters<typeof readAuditLog>[2]) =>
    readAuditLog(value, profile, filter);

  it("returns everything without a filter and only what was asked with one", () => {
    expect(read()).toBe(decodeAuditValue(value, profile));
    expect(read({ errorsOnly: true })).toContain("sess-aaaa1111");
    expect(read({ errorsOnly: true })).not.toContain("sess-bbbb2222");
    expect(read({ last: 1 })).toContain("sess-cccc3333");
    expect(read({ last: 1 })).not.toContain("sess-bbbb2222");
    expect(read({ sessionId: "sess-bbbb2222" })).toContain("· v1.19.0");
    expect(read({ sessionId: "sess-bbbb2222" })).not.toContain("sess-aaaa1111");
  });

  it("combines the filters", () => {
    expect(read({ errorsOnly: true, last: 1 })).toContain("sess-aaaa1111");
    expect(read({ last: 2, errorsOnly: false })).not.toContain("sess-aaaa1111");
    expect(read({ errorsOnly: true, sessionId: "sess-bbbb2222" })).toBe(TITLE);
  });

  it("ignores an invalid last", () => {
    expect(read({ last: 0 })).toBe(decodeAuditValue(value, profile));
    expect(read({ last: 1.5 })).toBe(decodeAuditValue(value, profile));
  });

  it("returns null for a corrupt compressed value", () => {
    expect(readAuditLog(`${PREFIX}garbage`, profile)).toBeNull();
  });
});
