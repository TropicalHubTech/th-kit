#!/usr/bin/env node
/**
 * Generates the golden fixtures of the HubSpot transport: the output of the
 * reference implementation of the record format (`audit-log.js`) for a fixed
 * set of scenarios, with a fixed clock (`now`) and environment label (`env`).
 * The library must reproduce every value below byte for byte.
 *
 * Usage:
 *   node scripts/generate-golden.mjs --reference <folder> [--out fixtures/golden] [--report]
 *
 * `<folder>` holds a copy of the reference `audit-log.js` (read-only source,
 * extracted with `git archive`; the path always comes from the argument).
 *
 * Neutralisation. The gzip compresses the whole text, so the title and the
 * prefix of the product must not leak into the library. Before running, the
 * script patches a TEMPORARY copy of the reference file, in memory and on a
 * temporary folder, and only these three lines:
 *   - `AUDIT_TITLE`              -> `Registro de auditoria (formato 2)`
 *   - `AUDIT_COMPRESSED_PREFIX`  -> `th-gzip-v1:`
 *   - `TITLE_LINE` (the regex the parser uses to recognise the title line; it
 *     repeats the title, so without patching the neutral title would be read
 *     back as free text and printed twice)
 * Every other line of logic stays intact. The original file is never touched.
 */
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const NEUTRAL_TITLE = "Registro de auditoria (formato 2)";
const NEUTRAL_PREFIX = "th-gzip-v1:";
const INLINE_LIMIT = 5000;

function parseArguments(argv) {
  const options = { reference: undefined, out: undefined, report: false };
  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index];
    if (argument === "--reference") options.reference = argv[++index];
    else if (argument === "--out") options.out = argv[++index];
    else if (argument === "--report") options.report = true;
    else throw new Error(`unknown argument: ${argument}`);
  }
  if (!options.reference) throw new Error("--reference <folder> is required");
  return options;
}

function patchOnce(source, pattern, replacement, name) {
  if (!pattern.test(source)) throw new Error(`could not patch ${name}`);
  return source.replace(pattern, replacement);
}

async function loadReference(folder) {
  let source = await readFile(path.join(folder, "audit-log.js"), "utf8");
  source = patchOnce(
    source,
    /^export const AUDIT_TITLE = .*$/m,
    `export const AUDIT_TITLE = '${NEUTRAL_TITLE}'`,
    "AUDIT_TITLE",
  );
  source = patchOnce(
    source,
    /^export const AUDIT_COMPRESSED_PREFIX = .*$/m,
    `export const AUDIT_COMPRESSED_PREFIX = '${NEUTRAL_PREFIX}'`,
    "AUDIT_COMPRESSED_PREFIX",
  );
  source = patchOnce(
    source,
    /^const TITLE_LINE = .*$/m,
    "const TITLE_LINE = /^Registro de auditoria \\(formato \\d+\\)$/",
    "TITLE_LINE",
  );
  const work = await mkdtemp(path.join(tmpdir(), "golden-reference-"));
  const file = path.join(work, "audit-log.mjs");
  await writeFile(file, source);
  try {
    return await import(pathToFileURL(file).href);
  } finally {
    await rm(work, { recursive: true, force: true });
  }
}

// --- scenario helpers ------------------------------------------------------

// 2026-10-16T17:02:31Z = 14:02:31 in Brasília (UTC-3, no daylight saving time).
const T0 = Date.UTC(2026, 9, 16, 17, 2, 31);
const SECOND = 1000;
const NOW = T0 + 60 * SECOND;
const ENV = "homologação";

const pad = (index) => String(index).padStart(8, "0");

/** Text that gzip barely shrinks, so the size limit really applies. */
function noise(seed, length) {
  let state = seed * 2654435761 + 1;
  let out = "";
  while (out.length < length) {
    state = (state * 1103515245 + 12345) % 2147483648;
    out += state.toString(36);
  }
  return out.slice(0, length);
}

function numbered(events, from = 1) {
  return events.map((event, index) => ({ n: from + index, ...event }));
}

function body(overrides = {}) {
  return {
    sessionId: "sess-aaaa1111",
    sentAt: NOW,
    openedAt: T0,
    userId: "51960450",
    userName: "Lucas Cavalheri",
    version: "1.19.0",
    screen: "1366x650",
    events: numbered([{ at: T0, kind: "open", text: "abriu a tela" }]),
    ...overrides,
  };
}

function append(bodyValue, extra = {}) {
  return { op: "append", body: bodyValue, now: NOW, env: ENV, ...extra };
}

function noisyEvents(start, count, { error = -1, seed = 1, width = 40, from = 1 } = {}) {
  return numbered(
    Array.from({ length: count }, (_, index) => ({
      at: start + index * SECOND,
      kind: index === error ? "error" : "edit",
      text: `${index === error ? "FALHA " : ""}${noise(seed * 1000 + index, width)}`,
    })),
    from,
  );
}

/** Steps that build a record of many sessions with no pressure on the budget. */
function buildSteps(sessions, { width = 40 } = {}) {
  return sessions.map((session, index) =>
    append(
      body({
        sessionId: `sess-${pad(index)}`,
        sentAt: T0 + index * 3_600_000 + 86_400_000,
        openedAt: T0 + index * 3_600_000,
        events: noisyEvents(T0 + index * 3_600_000, session.count, {
          error: session.error ?? -1,
          seed: index + 1,
          width,
        }),
      }),
      { now: T0 + index * 3_600_000 + 86_400_000, budget: 1_000_000_000 },
    ),
  );
}

function pressure(sessionId, from, at, budget) {
  return append(
    body({
      sessionId,
      sentAt: NOW,
      events: numbered([{ at, kind: "edit", text: `pressure ${budget}` }], from),
    }),
    { budget },
  );
}

// --- scenarios -------------------------------------------------------------

const MIDNIGHT = Date.UTC(2026, 9, 17, 2, 59, 58); // 23:59:58 BRT on 16/10

const longUnicode = `${"é".repeat(100)}${"😀".repeat(150)}${"z".repeat(100)}`;

const scenarios = [
  {
    name: "simple-session",
    steps: [
      append(
        body({
          events: numbered([
            { at: T0, kind: "open", text: "abriu a tela" },
            {
              at: T0 + 9 * SECOND,
              kind: "click",
              text: 'clicou em "Adicionar"',
            },
            {
              at: T0 + 24 * SECOND,
              kind: "edit",
              text: "linha 3 quantidade 10 → 12",
            },
            {
              at: T0 + 39 * SECOND,
              kind: "api",
              text: "PATCH /objects/update → 200 (812 ms)",
            },
            {
              at: T0 + 40 * SECOND,
              kind: "remote",
              text: "recebeu 2 alterações",
            },
            {
              at: T0 + 41 * SECOND,
              kind: "nav",
              text: "foi para a tela de itens",
            },
          ]),
        }),
      ),
    ],
  },
  {
    name: "duplicate-resend",
    steps: [
      append(body({ events: noisyEvents(T0, 3, { width: 12 }) })),
      append(body({ events: noisyEvents(T0, 3, { width: 12 }) })),
      append(body({ events: noisyEvents(T0, 5, { width: 12 }) })),
      append(body({ events: noisyEvents(T0, 5, { width: 12 }) })),
    ],
  },
  {
    name: "gap-in-order-number",
    steps: [
      append(body({ events: noisyEvents(T0, 2, { width: 10 }) })),
      append(
        body({
          events: noisyEvents(T0 + 100 * SECOND, 1, { width: 10, from: 5 }),
        }),
      ),
      append(
        body({
          events: noisyEvents(T0 + 200 * SECOND, 2, { width: 10, from: 9 }),
        }),
      ),
      append(
        body({
          events: noisyEvents(T0 + 300 * SECOND, 1, { width: 10, from: 11 }),
        }),
      ),
    ],
  },
  {
    name: "events-out-of-time-order",
    steps: [
      append(
        body({
          events: numbered([
            { at: T0 + 30 * SECOND, kind: "edit", text: "terceiro por hora" },
            { at: T0 + 10 * SECOND, kind: "edit", text: "primeiro por hora" },
            {
              at: T0 + 10 * SECOND,
              kind: "click",
              text: "mesma hora, número maior",
            },
            { at: T0 + 20 * SECOND, kind: "edit", text: "segundo por hora" },
          ]),
        }),
      ),
      append(
        body({
          events: numbered(
            [
              {
                at: T0 + 5 * SECOND,
                kind: "edit",
                text: "chegou depois, hora antiga",
              },
              {
                at: T0 + 50 * SECOND,
                kind: "edit",
                text: "chegou depois, hora nova",
              },
            ],
            5,
          ),
        }),
      ),
    ],
  },
  {
    name: "day-rollover",
    steps: [
      append(
        body({
          openedAt: MIDNIGHT,
          sentAt: NOW,
          events: numbered([
            { at: MIDNIGHT, kind: "edit", text: "antes" },
            { at: MIDNIGHT + 5 * SECOND, kind: "edit", text: "depois" },
            { at: MIDNIGHT + 6 * SECOND, kind: "edit", text: "mesmo dia novo" },
          ]),
        }),
        { now: MIDNIGHT + 10 * SECOND },
      ),
      append(
        body({
          openedAt: MIDNIGHT,
          sentAt: NOW,
          events: numbered([{ at: MIDNIGHT + 86_400_000, kind: "edit", text: "dia seguinte" }], 4),
        }),
        { now: MIDNIGHT + 86_410_000 },
      ),
    ],
  },
  {
    name: "two-sessions",
    steps: [
      append(
        body({
          sessionId: "sess-aaaa1111",
          events: noisyEvents(T0, 2, { width: 14 }),
        }),
      ),
      append(
        body({
          sessionId: "sess-bbbb2222",
          userId: "777",
          userName: "",
          screen: "",
          openedAt: T0 + 600 * SECOND,
          events: noisyEvents(T0 + 600 * SECOND, 2, { width: 14, seed: 2 }),
        }),
      ),
      append(
        body({
          sessionId: "sess-aaaa1111",
          events: noisyEvents(T0 + 700 * SECOND, 2, { width: 14, from: 3 }),
        }),
      ),
    ],
  },
  {
    name: "session-with-error",
    steps: [
      append(
        body({
          events: numbered([
            { at: T0, kind: "open", text: "abriu a tela" },
            {
              at: T0 + SECOND,
              kind: "error",
              text: 'POST /remote/save → 400 "mensagem"',
            },
            {
              at: T0 + 2 * SECOND,
              kind: "warn",
              text: "campo obrigatório vazio",
            },
            { at: T0 + 3 * SECOND, kind: "error", text: "outra falha" },
          ]),
        }),
      ),
      append(
        body({
          events: numbered([{ at: T0 + 10 * SECOND, kind: "error", text: "mais uma falha" }], 5),
        }),
      ),
    ],
  },
  {
    name: "clock-skew",
    steps: [
      // The device clock is one hour behind the server clock.
      append(
        body({
          sentAt: NOW - 3_600_000,
          openedAt: T0 - 3_600_000,
          events: numbered([
            { at: T0 - 3_600_000, kind: "open", text: "relógio atrasado" },
            {
              at: T0 - 3_600_000 + 5 * SECOND,
              kind: "edit",
              text: "cinco segundos depois",
            },
          ]),
        }),
      ),
      // No sentAt: no correction. Absurd times are clamped to the window.
      append(
        body({
          sessionId: "sess-bbbb2222",
          sentAt: undefined,
          openedAt: 0,
          events: numbered([
            { at: NOW + 10 ** 12, kind: "edit", text: "futuro absurdo" },
            { at: 0, kind: "edit", text: "passado absurdo" },
            { at: "not a number", kind: "edit", text: "hora inválida" },
          ]),
        }),
      ),
      // The device clock is ahead of the server clock.
      append(
        body({
          sessionId: "sess-cccc3333",
          sentAt: NOW + 7_200_000,
          openedAt: T0 + 7_200_000,
          events: numbered([
            {
              at: T0 + 7_200_000 + 3 * SECOND,
              kind: "edit",
              text: "relógio adiantado",
            },
          ]),
        }),
      ),
    ],
  },
  {
    name: "text-cleaning",
    steps: [
      append(
        body({
          userName: "Ana · (Silva)   Souza",
          version: " 1.2 .3 ",
          screen: "wide",
          userId: "12x",
          events: numbered([
            {
              at: T0,
              kind: "edit",
              text: "a\n\nb\t c\u0000d e f\u007fg\u0085h",
            },
            { at: T0 + SECOND, kind: "edit", text: longUnicode },
            { at: T0 + 2 * SECOND, kind: "edit", text: "😀".repeat(400) },
            { at: T0 + 3 * SECOND, kind: "edit", text: "a\ud83db" },
            { at: T0 + 4 * SECOND, kind: "edit", text: "x".repeat(320) },
            { at: T0 + 5 * SECOND, kind: "edit", text: "x".repeat(321) },
            { at: T0 + 6 * SECOND, kind: "edit", text: "   " },
            { at: T0 + 7 * SECOND, kind: "edit", text: { not: "text" } },
            {
              at: T0 + 8 * SECOND,
              kind: "edit",
              text: "texto com ## e · e ( )",
            },
          ]),
        }),
      ),
      append(
        body({
          sessionId: "sess-bbbb2222",
          events: numbered([
            {
              at: T0,
              kind: "edit",
              text: "## sess-forged01 · 16/10/2026 14:00:00 · usuário 1 · produção · v1 · - · eventos 9 · erros 0",
            },
          ]),
        }),
      ),
    ],
  },
  {
    name: "unknown-kind",
    steps: [
      append(
        body({
          events: numbered([
            { at: T0, kind: "hack", text: "tipo desconhecido" },
            { at: T0 + SECOND, kind: ["error"], text: "tipo que não é texto" },
            { at: T0 + 2 * SECOND, text: "sem tipo" },
            { at: T0 + 3 * SECOND, kind: "toString", text: "nome de método" },
            {
              at: T0 + 4 * SECOND,
              kind: "error",
              text: "este é erro de verdade",
            },
          ]),
        }),
      ),
    ],
  },
  {
    name: "invalid-batches",
    steps: [
      append(null),
      append({}),
      append(body({ sessionId: "x" })),
      append(body({ sessionId: "has space here" })),
      append(body({ events: [] })),
      append(body({ events: "not a list" })),
      append(body({ events: [{ n: 1, at: T0, kind: "edit", text: "  " }] })),
      append(body({ events: [null, 5, "x", { n: 1, at: T0, text: "ok" }] })),
      ...[0, -1, 1.5, "5", 1_000_001, 1e21, null].map((n) =>
        append(body({ events: [{ n, at: T0, kind: "edit", text: "a" }] })),
      ),
      append(
        body({
          events: [
            { n: 1, at: T0, text: "a" },
            { n: 1, at: T0, text: "again" },
            { n: 2, at: T0, text: { a: 1 } },
            { n: 3, at: T0, text: "c" },
          ],
        }),
      ),
      append(
        body({
          schemaVersion: 1,
          source: "browser",
          extra: { ignored: true },
          events: [
            {
              n: 1,
              at: T0,
              kind: "edit",
              text: "extra fields are ignored",
              other: 1,
            },
          ],
        }),
      ),
    ],
  },
  {
    name: "corrupted-current-value",
    steps: [
      { op: "set", value: `${NEUTRAL_PREFIX}this-is-not-gzip` },
      append(body()),
      append(
        body({
          events: numbered([{ at: T0 + 5 * SECOND, kind: "edit", text: "depois" }], 2),
        }),
      ),
    ],
  },
  {
    name: "format-1-record",
    steps: [
      {
        op: "set",
        value: [
          NEUTRAL_TITLE.replace("formato 2", "formato 1"),
          "",
          "## sess-old00001 · 16/10/2026 14:00:00 · usuário 1 (Ana) · produção · v1 · 1366x650 · seq 3 · erros 1",
          "14:00:00 abre   x",
          "14:00:01 ERRO   y",
          "14:00:02 edita  z",
        ].join("\n"),
      },
      { op: "read", filter: {} },
      append(
        body({
          sessionId: "sess-old00001",
          events: numbered([{ at: T0, kind: "edit", text: "quarto" }], 4),
        }),
        { env: "produção" },
      ),
      append(
        body({
          sessionId: "sess-new00002",
          events: numbered([{ at: T0, kind: "edit", text: "sessão nova" }]),
        }),
      ),
    ],
  },
  {
    name: "free-text-preamble",
    steps: [
      { op: "set", value: "nota escrita à mão\n\nsegunda linha da nota" },
      append(body()),
      {
        op: "set",
        value: [
          NEUTRAL_TITLE,
          "",
          "## sess-aaaa1111 · 16/10/2026 14:02:31 · usuário 51960450 (Lucas Cavalheri) · homologação · v1.19.0 · 1366x650 · eventos 1 · erros 0",
          "14:02:31 abre   abriu a tela",
        ].join("\r\n"),
      },
      append(
        body({
          events: numbered([{ at: T0 + 5 * SECOND, kind: "edit", text: "depois do CRLF" }], 2),
        }),
      ),
      {
        op: "set",
        value: `${Array.from({ length: 30 }, (_, i) => `linha solta ${i}`).join("\n")}\n${"y".repeat(700)}`,
      },
      append(body()),
    ],
  },
  {
    name: "gzip-small-budget",
    steps: [
      append(body({ events: noisyEvents(T0, 20, { width: 60 }) }), {
        budget: 1500,
      }),
      append(body({ events: noisyEvents(T0, 26, { width: 60 }) }), {
        budget: 1500,
      }),
      // A resend of a compressed record does not write again.
      append(body({ events: noisyEvents(T0, 26, { width: 60 }) }), {
        budget: 1500,
      }),
      { op: "read", filter: {} },
      { op: "read", filter: { last: 1 } },
    ],
  },
  {
    name: "prune-clean-middle-sessions",
    steps: [
      ...buildSteps([
        { count: 6, error: 2 },
        ...Array.from({ length: 12 }, () => ({ count: 30 })),
        { count: 4 },
        { count: 4 },
      ]),
      pressure("sess-00000014", 5, T0 + 20 * 3_600_000, 2700),
      pressure("sess-00000014", 6, T0 + 21 * 3_600_000, 2025),
    ],
  },
  {
    name: "prune-clean-session-events",
    steps: [
      ...buildSteps([
        { count: 4 },
        ...Array.from({ length: 5 }, () => ({ count: 60 })),
        { count: 3 },
        { count: 3 },
      ]),
      pressure("sess-00000007", 4, T0 + 20 * 3_600_000, 2340),
      pressure("sess-00000007", 5, T0 + 21 * 3_600_000, 1800),
      pressure("sess-00000007", 6, T0 + 22 * 3_600_000, 1530),
    ],
  },
  {
    name: "prune-error-session-events",
    steps: [
      ...buildSteps([
        { count: 5 },
        { count: 60, error: 20 },
        { count: 60, error: 30 },
        { count: 4 },
        { count: 4 },
      ]),
      pressure("sess-00000004", 5, T0 + 20 * 3_600_000, 2700),
      pressure("sess-00000004", 6, T0 + 21 * 3_600_000, 1890),
      pressure("sess-00000004", 7, T0 + 22 * 3_600_000, 1350),
    ],
  },
  {
    name: "prune-error-sessions-dropped",
    steps: [
      ...buildSteps([
        { count: 4 },
        ...Array.from({ length: 6 }, (_, index) => ({
          count: 20,
          error: index + 3,
        })),
        { count: 3 },
        { count: 3 },
      ]),
      pressure("sess-00000008", 4, T0 + 20 * 3_600_000, 1440),
      pressure("sess-00000008", 5, T0 + 21 * 3_600_000, 1170),
    ],
  },
  {
    name: "prune-ladder-and-current-session-only",
    steps: [
      ...buildSteps(
        [
          { count: 40, error: 10 },
          { count: 40, error: 11 },
          { count: 40 },
          { count: 40, error: 12 },
          { count: 40 },
        ],
        { width: 50 },
      ),
      ...[2500, 1750, 1250, 900, 700, 550, 450, 380, 330, 300, 290, 280].map((budget, index) =>
        pressure("sess-00000004", 41 + index, T0 + (30 + index) * 3_600_000, budget),
      ),
    ],
  },
  {
    name: "prune-tiny-budget-last-resort",
    steps: [
      ...buildSteps([{ count: 50, error: 3 }, { count: 50 }]),
      pressure("sess-00000001", 51, T0 + 20 * 3_600_000, 90),
      pressure("sess-00000001", 52, T0 + 21 * 3_600_000, 36),
    ],
  },
  {
    name: "budget-too-small-is-an-internal-error",
    steps: [append(body(), { budget: 5 }), append(body(), { budget: 5 }), append(body())],
  },
  {
    name: "error-storm",
    steps: [
      ...Array.from({ length: 4 }, (_, round) =>
        append(
          body({
            events: numbered(
              Array.from({ length: 75 }, (_, index) => ({
                at: T0 + (round * 75 + index) * 10,
                kind: "error",
                text: `falha ${round * 75 + index} ${noise(round * 75 + index, 60)}`,
              })),
              round * 75 + 1,
            ),
          }),
          { budget: 3000 },
        ),
      ),
      { op: "read", filter: { errorsOnly: true } },
    ],
  },
  {
    name: "read-filters",
    steps: [
      append(
        body({
          sessionId: "sess-aaaa1111",
          events: numbered([{ at: T0, kind: "error", text: "falhou" }]),
        }),
      ),
      append(
        body({
          sessionId: "sess-bbbb2222",
          events: numbered([{ at: T0, kind: "open", text: "abriu" }]),
        }),
      ),
      append(
        body({
          sessionId: "sess-cccc3333",
          events: numbered([{ at: T0, kind: "open", text: "abriu de novo" }]),
        }),
      ),
      append(
        body({
          sessionId: "sess-dddd4444",
          events: numbered([{ at: T0, kind: "error", text: "falhou outra vez" }]),
        }),
      ),
      { op: "read", filter: {} },
      { op: "read", filter: { errorsOnly: true } },
      { op: "read", filter: { last: 1 } },
      { op: "read", filter: { last: 2 } },
      { op: "read", filter: { last: 0 } },
      { op: "read", filter: { sessionId: "sess-bbbb2222" } },
      { op: "read", filter: { sessionId: "sess-missing" } },
      { op: "read", filter: { errorsOnly: true, last: 1 } },
      { op: "read", filter: { errorsOnly: true, sessionId: "sess-bbbb2222" } },
      {
        op: "read",
        filter: { errorsOnly: true, last: 1, sessionId: "sess-aaaa1111" },
      },
      { op: "set", value: `${NEUTRAL_PREFIX}garbage` },
      { op: "read", filter: {} },
    ],
  },
];

// --- running the reference -------------------------------------------------

/** Plain text as lines; compressed and long values as value / hash. */
function snapshot(reference, value) {
  const out = { length: value.length };
  if (value.length > INLINE_LIMIT) {
    out.sha256 = createHash("sha256").update(value).digest("hex");
    return out;
  }
  if (value.startsWith(NEUTRAL_PREFIX)) {
    out.value = value;
    const decoded = reference.decodeAuditValue(value);
    if (decoded !== null) out.decodedLines = decoded.split("\n");
    return out;
  }
  out.lines = value.split("\n");
  return out;
}

function runStep(reference, step, state) {
  if (step.op === "set") {
    state.value = step.value;
    return { op: "set", value: step.value };
  }
  if (step.op === "read") {
    const text = reference.readAuditLog(state.value, step.filter);
    return {
      op: "read",
      filter: step.filter,
      expected: text === null ? null : snapshot(reference, text),
    };
  }
  const input = {
    op: "append",
    body: step.body,
    now: step.now,
    env: step.env,
    ...(step.budget === undefined ? {} : { budget: step.budget }),
  };
  const batch = reference.normalizeAuditBatch(step.body, step.now);
  const normalized = batch === null ? null : JSON.parse(JSON.stringify(batch));
  const smallBatch = batch === null || batch.events.length <= 8;
  if (batch === null) return { ...input, expected: { rejected: true } };
  const options = {
    now: step.now,
    env: step.env,
    ...(step.budget === undefined ? {} : { budget: step.budget }),
  };
  try {
    const result = reference.appendAuditBatch(state.value, batch, options);
    state.value = result.value;
    return {
      ...input,
      ...(smallBatch ? { normalized } : {}),
      expected: {
        appended: result.appended,
        duplicate: result.duplicate,
        pruned: result.pruned,
        compressed: result.compressed,
        value: snapshot(reference, result.value),
      },
    };
  } catch (error) {
    return {
      ...input,
      ...(smallBatch ? { normalized } : {}),
      expected: { error: { code: error.code, message: error.message } },
    };
  }
}

function describeReport(entry, index) {
  if (entry.op !== "append" || !entry.expected.value) return null;
  const lines = entry.expected.value.lines ?? entry.expected.value.decodedLines;
  const text = lines ? lines.join("\n") : "(large)";
  const markers = (text.match(/sessões? omitidas?/g) ?? []).length;
  const omitted = (text.match(/eventos? omitidos?/g) ?? []).length;
  const sessions = (text.match(/^## sess-/gm) ?? []).length;
  return `  step ${index}: budget=${entry.budget ?? "-"} pruned=${entry.expected.pruned} compressed=${entry.expected.compressed} length=${entry.expected.value.length} sessions=${sessions} sessionMarkers=${markers} eventMarkers=${omitted}`;
}

/** Pretty JSON that keeps short objects and arrays on one line (events, lines). */
function formatJson(value, indent = "") {
  const flat = JSON.stringify(value);
  if (flat === undefined) return "null";
  if (flat.length <= 150 || typeof value !== "object" || value === null) {
    return flat;
  }
  const inner = `${indent}  `;
  if (Array.isArray(value)) {
    const items = value.map((item) => `${inner}${formatJson(item, inner)}`);
    return `[\n${items.join(",\n")}\n${indent}]`;
  }
  const members = Object.entries(value)
    .filter(([, member]) => member !== undefined)
    .map(([key, member]) => `${inner}${JSON.stringify(key)}: ${formatJson(member, inner)}`);
  return `{\n${members.join(",\n")}\n${indent}}`;
}

async function main() {
  const options = parseArguments(process.argv.slice(2));
  const here = path.dirname(fileURLToPath(import.meta.url));
  const out = path.resolve(here, "..", options.out ?? "fixtures/golden");
  const reference = await loadReference(options.reference);
  await mkdir(out, { recursive: true });
  for (const scenario of scenarios) {
    const state = { value: "" };
    const steps = scenario.steps.map((step) => runStep(reference, step, state));
    const fixture = { name: scenario.name, steps };
    await writeFile(path.join(out, `${scenario.name}.json`), `${formatJson(fixture)}\n`);
    console.log(`ok ${scenario.name} (${steps.length} steps)`);
    if (options.report) {
      steps.forEach((entry, index) => {
        const line = describeReport(entry, index);
        if (line && entry.budget !== undefined && entry.budget < 1_000_000) console.log(line);
      });
    }
  }
}

main().catch((error) => {
  console.error(error.message);
  process.exit(1);
});
