/**
 * Generates `fixtures/golden/recorder/recorder-expected.json` by running the scenario
 * steps against the REFERENCE implementation (the system this library was
 * extracted from). The library must reproduce the same batches byte for byte
 * (`src/core/golden.test.ts`).
 *
 * Usage:
 *   1. copy the reference screen's audit folder to a directory inside this
 *      repository tree (so `solid-js` resolves), e.g. `.reference-tmp/`:
 *        git -C <reference-repo> archive <branch> src/audit | tar -x -C .reference-tmp
 *   2. bun scripts/generate-recorder-golden.ts --reference .reference-tmp
 *
 * Only the reference's own files are used; nothing in them is modified.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import {
  runScenario,
  type Adapter,
  type Scenario,
} from "../fixtures/golden/recorder/recorder-driver.ts";

const flag = process.argv.indexOf("--reference");
const directory = flag >= 0 ? process.argv[flag + 1] : undefined;
if (!directory) {
  console.error("Usage: bun scripts/generate-recorder-golden.ts --reference <dir>");
  process.exit(1);
}
const base = resolve(directory, "src/audit");
const { createAuditRecorder } = await import(resolve(base, "audit-recorder.ts"));
const { createMutationAuditor } = await import(resolve(base, "mutation-audit.ts"));

/** The reference names a line's code differently and speaks Portuguese in a few arguments. */
function toReference(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(toReference);
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value).map(([key, inner]) => [
        key === "code" ? "codigo" : key,
        toReference(inner),
      ]),
    );
  }
  return value;
}

const adapter: Adapter = {
  createRecorder: ({ clock, send, beacon, ...rest }) =>
    createAuditRecorder({
      ...rest,
      send,
      ...(beacon ? { beacon } : {}),
      now: clock.now,
      setTimer: clock.setTimer,
      clearTimer: clock.clearTimer,
    }),
  createMutations: ({ record, clock }) => {
    const inner = createMutationAuditor({
      record,
      now: clock.now,
      setTimer: clock.setTimer,
      clearTimer: clock.clearTimer,
    });
    return {
      ...Object.fromEntries(
        Object.entries(inner).map(([name, method]) => [
          name,
          (...args: unknown[]) => {
            const mapped = args.map(toReference);
            if (name === "linesRemoved") {
              mapped[1] = mapped[1] === "removed" ? "removida" : "excluída";
            }
            return (method as (...a: unknown[]) => unknown)(...mapped);
          },
        ]),
      ),
      flushAll: inner.flushAll,
    } as ReturnType<Adapter["createMutations"]>;
  },
};

const file = JSON.parse(
  readFileSync(resolve("fixtures/golden/recorder/recorder-scenarios.json"), "utf8"),
) as { scenarios: Scenario[] };
const expected = [];
for (const scenario of file.scenarios) {
  expected.push({
    name: scenario.name,
    ...(await runScenario(adapter, scenario)),
  });
}
writeFileSync(
  resolve("fixtures/golden/recorder/recorder-expected.json"),
  `${JSON.stringify(expected, null, 1)}\n`,
);
console.log(`✅ ${expected.length} scenarios written`);
