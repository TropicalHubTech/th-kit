# CLI

`th-audit` is the command of `@tropicalhub/kit-audit`: it reads the audit record stored in HubSpot, reports on the health of the devices behind it, prints the guides of the installed version and registers the library in a project. It only reads; it never writes to HubSpot.

## Run it

```sh
# no install
npx -p @tropicalhub/kit-audit th-audit --help

# installed in the project
bun add -d @tropicalhub/kit-audit
bunx th-audit --help
```

Node 22 or newer. Every example below is `th-audit <command>`: prefix it with `npx -p @tropicalhub/kit-audit` when the package is not installed. `th-audit <command> --help` prints the flags of one command.

The token comes from the environment, `HUBSPOT_ACCESS_TOKEN` (or `HUBSPOT_API_KEY`), and is never printed; the missing-token error does not contain it. `guide` and `init` need no token and no network.

Output, help and error messages are in Brazilian Portuguese, and so are the record labels (`abre`, `clique`, `edita`, `api`, `ERRO`...). Only flag names and JSON keys are English. The one English value in the output is `severity` (`critical` or `warning`) in the `--json` of `alerts`; `--fail-on` takes the same words, and the text output prints `crítico` and `aviso`.

## Mental model

- Source: a text property (default `auditoria`) of a HubSpot object (default type `deals`), the one the `/hubspot` appender writes. Another property or type: `--property`, `--object-type`, or the config file.
- A record holds one block per session. `read` interleaves the browser session `<id>` with the server session `<id>-srv` by time, marking lines `[tela]` and `[srv]`.
- Times are printed by the writer in its profile `timeZone` (default `America/Sao_Paulo`) and shown as stored. Convert before comparing with UTC logs, and keep the same `timeZone` in the config as the writer used.
- The CLI reads the text property of the object, not an NDJSON file written by `/file`: a file line is one batch and carries no object id.
- `userId` in the record is declared by the screen and never verified. Do not present it as proof of identity.
- A signal that was not collected is shown as `indisponível` (an empty cell in CSV), never as zero.

## Commands

```sh
export HUBSPOT_ACCESS_TOKEN=...            # never print or commit it

th-audit read 123456 --errors              # sessions that have errors
th-audit read 123456 --follow --interval 5 # poll while someone reproduces; Ctrl+C exits 0
th-audit search --since 24h --errors
th-audit fleet --from 2026-11-01 --to 2026-11-12 --csv --out fleet.csv
th-audit alerts --from 2026-11-01 --to 2026-11-12 --fail-on critical
th-audit calibrate --from 2026-11-01 --to 2026-11-12
th-audit guide hubspot
th-audit init --dry-run
```

| Command              | What it does and its flags                                                                                                                                                        |
| -------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `read <objectId>`    | The timeline of an object. `--errors`, `--last N`, `--session id`, `--no-merge`, `--no-group`, `--health`, `--raw`, `--json`, `--follow`, `--interval s` (default 5).             |
| `summary <objectId>` | Sessions, errors, warnings, lost events, slow requests, failures per route. `--session id`, `--slow-ms N` (default 2000), `--json`.                                               |
| `search`             | Objects whose record has errors. `--since 30m\|24h\|7d`, `--ids a,b`, `--errors`, `--limit N` (default 50), `--modified-property name`, `--json`. Needs `--since` or `--ids`.     |
| `device <objectId>`  | Device profile and health, one block per user. `--user id`, `--session id`, `--json`.                                                                                             |
| `fleet`              | One row per user, worst first. `--from D --to D` or `--since 7d`, `--csv\|--json\|--html`, `--out file`, `--sep`, `--limit N`, `--ids a,b`, `--modified-property`.                |
| `alerts`             | Alert rules applied per user, with evidence. `--from/--to` or `--since`, `--rules file.json`, `--fail-on warning\|critical`, `--json`, `--ids`, `--limit`, `--modified-property`. |
| `compare-versions`   | App versions compared by device health. `--from/--to` or `--since`, `--json`, `--ids`, `--limit`, `--modified-property`.                                                          |
| `calibrate`          | Proposes thresholds from your real distribution. `--from/--to` or `--since`, `--write`, `--json`, `--ids`, `--limit`, `--modified-property`.                                      |
| `guide [area]`       | Prints the guide of an area, or lists the areas (`--list`, or no area). `--json`.                                                                                                 |
| `init`               | Registers the library in the project. `--file AGENTS.md\|CLAUDE.md`, `--dry-run`, `--skill`, `--config`.                                                                          |

Every command that reads an object or searches accepts `--property name`, `--object-type type` and `--prefix prefix`. `--prefix` repeats, and replaces the `readPrefixes` of the config (extra gzip prefixes accepted on read). Dates are `YYYY-MM-DD`. An unknown flag is a usage error (exit 1). `--help` or `-h` on a command prints its usage and exits 0.

### read

- `--errors` keeps whole sessions that have at least one error, not just the error lines. `--last N` keeps the N most recent sessions. `--session id` keeps one session (and its `-srv` pair). `--no-merge` shows the `-srv` session apart.
- Identical errors of one session (same origin, same text, even if not consecutive) print as one line at the position of the first, `ERRO   text ×12 (até 14:05:09)`. `--no-group` prints every line. The stored record is never changed.
- `--health` shows the `disp`, `bench` and `saude` lines; without it they are hidden and each session gets one health summary line and one collection-policy line.
- `--raw` prints the stored value as it is (compressed values stay compressed). It cannot be combined with `--json` or `--follow`. `--interval` needs `--follow`.
- `--follow` polls and prints only lines not printed before, counted by text per session, so a late server line merged in the middle never reprints the rest. It always prints raw lines, never grouped. A 401 or 403 ends it with exit 1; other failures print a warning and try again. Ctrl+C ends it with exit 0; a second Ctrl+C exits 130.
- An object with no record prints a warning and exits 0 (with `--json`, an empty `items`). A corrupt compressed value exits 1 and suggests `--raw`.
- The last line of the text output reports the stored size against the limit (`N caracteres gravados na propriedade (limite 65.536)`).

### search

Filters by the object's modification time (`hs_lastmodifieddate` unless `--modified-property` says otherwise), not by when the error happened: widen `--since` or pass `--ids` when an error seems missing. It decides "has an error" by reading each record. It scans at most 50 pages of 100 objects and warns when results were cut (raise `--limit` or narrow `--since`). `--ids` takes 1 to 100 ids.

## JSON shapes

`--json` prints one object per command and never the token. Keys keep their meaning inside one `version`.

| Command            | Keys                                                                                                                                                                                                                                                                      |
| ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `read`             | `version: 1`, `timeZone`, `preamble`, `items` (sessions with `lines`, and omission markers), `telemetryVersion`, `telemetry` (per shown session), `objectId`, `objectType`, `property`, `storedCharacters`, `limitCharacters`. A grouped line carries `count` and `last`. |
| `read --follow`    | One object per line: `{ version: 1, objectId, type: "session", session }` when a session appears and `{ ..., type: "line", sessionId, line }` for each new line.                                                                                                          |
| `summary`          | `{ version: 1, objectId, slowMs, summary }`, `summary` is `null` for an object with no record.                                                                                                                                                                            |
| `search`           | `version: 1`, `objectType`, `property`, `since` (ISO or `null`), `ids` (or `null`), `errorsOnly`, `objects`, `scanned`, `unreadable`, `truncated`.                                                                                                                        |
| `device`           | `{ version: 1, objectId, objectType, property, users }`.                                                                                                                                                                                                                  |
| `fleet`            | `version: 1`, `auditJsonVersion`, `period`, `scoreWeights`, `objects`, `scanned`, `truncated`, `gpuTiers`, `users`.                                                                                                                                                       |
| `alerts`           | `version: 1`, `period`, `failOn`, `failed`, `incomplete`, `truncated`, `scanned`, `unreadable`, `alerts`.                                                                                                                                                                 |
| `compare-versions` | `version: 1`, `period`, and the report (`versions`, each with its `worse`, `same` or `better` verdict against the previous version).                                                                                                                                      |
| `calibrate`        | `version: 1`, `period`, `proposed`, `reason`, `sessions`, `scanned`, `truncated`, `unreadable`, `skipped`, `signals`, `proposal`, `written`.                                                                                                                              |
| `guide`            | `version: 2`: see below.                                                                                                                                                                                                                                                  |

## Device health commands

`device`, `fleet`, `alerts`, `compare-versions`, `calibrate` and `read --health` only read. They consider only objects that have `disp`, `bench` or `saude` lines, which exist only when the browser enabled its opt-in `device` option. Signals and their meaning are in the `device-health` guide.

- `device`: per user, the device class, benchmark, memory, stalled time, INP, FPS, network, likely bottleneck, culprit scripts, slow actions, comparison with the user's own normal, the collection policy and the initial load block.
- `fleet`: default `--limit` 200. `--csv` writes 13 columns, a BOM, `\r\n` line ends, a decimal comma (a dot when `--sep ,`) and an empty cell for a missing signal; a text cell that starts with `=`, `+`, `-`, `@`, tab or return gets a leading apostrophe, so a spreadsheet never reads it as a formula. `--sep` accepts `;` (default), `,`, `|` and `\t`, and only with `--csv`. `--out` needs one of `--csv`, `--json` or `--html` and writes the file instead of printing. Use only one of the three formats. `--json` and `--html` carry the per-user collection policy.
- `alerts`: `--rules file.json` has the shape of the `alertRules` config block and replaces it for that run.
- `compare-versions`: per app version, INP p50 and p75, stalled time per minute, FPS and the share of time bottlenecked on the device. A version with fewer than `minWindows` (3) windows is `same`.
- `calibrate`: shows p50, p75, p90 and p95 of each signal and proposes thresholds as a piece of the `device` block. It needs 30 or more sessions with health windows, and a signal with fewer than 20 values is left out. It only prints; `--write` merges the proposal into the nearest `th-audit.config.json` (creating one in the current folder when there is none), keeps every other key and refuses to write when the result fails validation or the file is a symbolic link. A config that lives in the `"th-audit"` field of `package.json` is never written: move it to the dedicated file first.

Rules of thumb:

- Period: `--from` and `--to` are days in the profile `timeZone`, both included. `--since 7d` replaces them, and cannot be mixed with them. A period is required: `--ids` alone is not enough. Objects are searched by modification date from the start of the period, then only one-minute windows inside the period count; a session counts when it started in the period or has a window in it.
- The user is the `userId` the screen declared; else the name in the session header; else `objeto <id>`. No IP, machine name or location appears.
- Collection policy proof: the `device` event carries `coleta` (the groups that were on) and `consent`. A session without them (an older record) shows `política não registrada`, and `collection` is `null` in JSON.
- Fleet score (0 healthy, 100 worst) is a weighted mean of the components that exist: stalled time 35, INP 25, device-bound share 15, device class 15, FPS 10 by default. A missing component is not zero: its weight is redistributed. Weights live in `device.fleetScoreWeights`.
- Suspected leak: the last 5 windows of the last session all grow the heap at or above `leakTrendMbPerMin` (3 MB per minute by default).
- With `thresholds.bottleneck` set, the verdict is recomputed on every window instead of using the recorded one.
- Records without the newer lines (`coleta`, `consent`, `phase=load`) pass through every command. Readers of `--json` should tolerate GPU tiers they do not know.

## Project config

No flags needed: the CLI walks up from the current folder looking, in each folder, for `th-audit.config.json` and then for a `"th-audit"` field in `package.json`. The first found wins. Precedence: flags, then the file, then defaults. `th-audit init --config` writes a commented example and never overwrites a file.

```json
{
  "readPrefixes": ["legacy-gzip:"],
  "property": "auditoria",
  "objectType": "deals"
}
```

Fields: `title`, `compressedPrefix`, `readPrefixes`, `timeZone`, `labels`, `headerWords`, `labelWidth`, `storedBudget`, `propertyMaxCharacters`, `maxEventNumber`, `maxEventsPerBatch`, `maxTextCharacters` (the same as `createFormatProfile`), `property` and `objectType` for reading, and an optional `device` block. Match `title`, `compressedPrefix`, labels and `timeZone` to what the writer used, or older records are unreadable; `readPrefixes` keeps legacy prefixes decodable. Keys that start with `//` are comments. An unknown field or an invalid value is a usage error (exit 1) that names the file and the field.

The optional `device` block tunes the analyses; every value is optional and an absent one keeps the default. `thresholds` takes `bottleneck` (for example `{ "stalledPctHigh": 8 }`), `deviceClass` (`{ "bench": { "a": 160, "b": 90, "c": 45 } }`), `versionCompare` (`{ "minWindows": 5 }`), `deviationZ` and `leakTrendMbPerMin`. `alertRules` takes the rule overrides (`{ "inpStreak": { "limitMs": 400 }, "memoryLeak": { "enabled": false } }`). `fleetScoreWeights` takes `stalled`, `inp`, `deviceShare`, `deviceClass` and `fps`, with at least one above zero.

## guide and init

`th-audit guide [area] [--list] [--json]` prints the guide of one area of the package, from the version installed in the project (it looks for `node_modules/@tropicalhub/kit-audit` from the current folder upward) and falls back to the guides bundled with the command, saying so on stderr. Guides are the `.md` files of `skills/tropicalhub-kit-audit/references/`, so `th-audit guide --list` shows the areas this version has. A leading `@tropicalhub/`, then a leading `audit-` or `audit-transport-`, is dropped from the name before the lookup. An unknown area exits 1 and lists the valid ones.

```json
{
  "version": 2,
  "package": "@tropicalhub/kit-audit",
  "packageVersion": "1.2.3",
  "source": "installed",
  "guides": ["browser", "cli", "core"]
}
```

With an area, the JSON has `guide` (the area), `path` and `content` instead of `guides`. `source` is `installed` or `bundled`. The text list prints a first line with the package, version and how to call `guide`, then one area per line.

`th-audit init [--file AGENTS.md|CLAUDE.md] [--dry-run] [--skill] [--config]` is idempotent:

- It adds or updates a fixed block (the rules and a usage roadmap) between `<!-- th-audit:begin -->` and `<!-- th-audit:end -->`, and creates once a "project policy" section between `<!-- th-audit:policy:begin -->` and `<!-- th-audit:policy:end -->` for the project's decisions about personal data and the origin of `userId` (each ends in `Decisão do projeto: ____`). That section is never overwritten, and nothing outside the markers is touched. Broken or misordered markers exit 1 and name the markers to fix by hand. The default file is `AGENTS.md`.
- `--skill` copies `SKILL.md` and every guide into `.claude/skills/tropicalhub-kit-audit/`, and warns when the older `.claude/skills/th-audit/` folder exists: delete it.
- `--config` creates `th-audit.config.json` with the defaults, if it does not exist.
- `--dry-run` writes nothing and prints the block and the policy section.
- The policy decisions belong to the project owner: never decide them on your own.

## Exit codes

| Code | Meaning                                                                                                                                                                                                                  |
| ---- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 0    | Success, `--help`, and `read --follow` ended with Ctrl+C.                                                                                                                                                                |
| 1    | Usage error, missing token, HubSpot read failure, invalid config (the message names the file), or a CLI too old to run.                                                                                                  |
| 2    | `alerts --fail-on X` and an alert reached level X.                                                                                                                                                                       |
| 3    | `alerts --fail-on X` with no alert at that level but incomplete data (search cut, or objects that could not be read); or `calibrate` with too little data (fewer than 30 sessions, or a partial read), nothing proposed. |
| 130  | A second Ctrl+C during `read --follow`.                                                                                                                                                                                  |

Without `--fail-on`, `alerts` always exits 0. A cut or partial read is reported, never hidden: use codes 2 and 3 in CI.

## Self-update

Before every command except `guide` and `init`, the binary checks at most once a day (cache in `$XDG_CACHE_HOME/th-audit/update.json`, else `~/.cache/th-audit/update.json`; 3 s limit; a failed check never blocks the command) for a newer version. In a terminal (stdin and stdout interactive), or when the running version is below the published minimum, it runs `npm install -g @tropicalhub/kit-audit@latest` and reruns your command with the new version; if it cannot update and the version is below the minimum, it exits 1 with the manual command. Otherwise it only prints a warning.

The check is off when `TH_AUDIT_NO_UPDATE=1`, when `CI` is set to anything but empty or `false`, and during the rerun (`TH_AUDIT_UPDATED=1`). Set `TH_AUDIT_NO_UPDATE=1` in reproducible scripts and agent sandboxes. `runCli` never updates anything: only the binary does.

## Testing and scripting from code

`runCli(argv, deps)` takes everything the process touches and returns the exit code, calling `deps.exit` once. No network, no terminal.

```ts
import { runCli } from "@tropicalhub/kit-audit/cli";

const record = [
  "Registro de auditoria (formato 2)",
  "",
  "## sess-aaaa1111 · 16/10/2026 14:02:31 · usuário 42 · homologação · v1.0.0 · 1366x650 · eventos 2 · erros 0",
  "14:02:31 abre   abriu a tela",
  '14:02:40 clique clicou em "Adicionar"',
].join("\n");

let stdout = "";
let stderr = "";
const code = await runCli(["read", "1001"], {
  env: { HUBSPOT_ACCESS_TOKEN: "test-token-not-real" },
  fetch: (async () =>
    new Response(JSON.stringify({ id: "1001", properties: { auditoria: record } }), {
      status: 200,
    })) as unknown as typeof fetch,
  stdout: { write: (text) => (stdout += text) },
  stderr: { write: (text) => (stderr += text) },
  exit: () => undefined,
});
console.log(code, stdout.includes("sess-aaaa1111"), stderr === "");
```

`CliDeps` also takes `cwd`, `fs` and `packageRoot` (for `guide` and `init`), `now`, `sleep` and `signal` (for `--since` and `--follow`). Answer `GET /crm/v3/objects/<type>/<id>?...` with `{ id, properties: { <property>: <record text> } }`. Never use a real token in tests.

To try the CLI over batches stored in an NDJSON file, convert them into the record text first, then serve that text from the fake `fetch`. Pass the batch's own `sentAt` as `now`: with `Date.now()` an old file would be rewritten as if it just happened.

```ts
import { readFileSync } from "node:fs";
import {
  appendAuditBatch,
  createFormatProfile,
  normalizeAuditBatch,
} from "@tropicalhub/kit-audit/hubspot";

const profile = createFormatProfile(); // the same profile (and timeZone) the CLI will use
let record = "";
for (const line of readFileSync("audit.ndjson", "utf8").split("\n")) {
  if (!line) continue;
  const body = JSON.parse(line) as { sentAt: number };
  const batch = normalizeAuditBatch(body, body.sentAt, profile);
  if (batch) {
    record = appendAuditBatch(
      record,
      batch,
      { now: body.sentAt, env: "homologação" },
      profile,
    ).value;
  }
}
```
