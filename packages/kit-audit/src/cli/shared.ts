/** Pieces every command shares: deps, colors, flag parsing and the object read. */
import {
  createHubspotClient,
  type AuditFormatProfile,
  type HubspotError,
} from "../hubspot/index.ts";

import type { CliFileSystem } from "./files.ts";

export type { CliFileSystem } from "./files.ts";

export type CliOutput = {
  write: (text: string) => unknown;
  isTTY?: boolean | undefined;
};

export type CliDeps = {
  fetch?: typeof fetch;
  env: Readonly<Record<string, string | undefined>>;
  stdout: CliOutput;
  stderr: CliOutput;
  exit: (code: number) => unknown;
  /** Wait for `--follow`; defaults to a real timer that the signal cancels. */
  sleep?: (ms: number, signal?: AbortSignal) => Promise<void>;
  /** Aborted on Ctrl+C: ends `--follow` with exit code 0. */
  signal?: AbortSignal;
  /** Clock in ms, for `--since`. */
  now?: () => number;
  /** Project folder for `guide` and `init`. Default: `process.cwd()`. */
  cwd?: string;
  /** File system for `guide` and `init`. Default: Node's. */
  fs?: CliFileSystem;
  /** Folder of this package (bundled guides and skill). Default: derived from the module URL. */
  packageRoot?: string;
};

export const DEFAULT_PROPERTY = "auditoria";
export const DEFAULT_OBJECT_TYPE = "deals";
export const DEFAULT_FOLLOW_INTERVAL_SECONDS = 5;
export const REQUEST_TIMEOUT_MS = 30_000;

/** Command output context: `out`/`fail` and the painters. */
export type Console = {
  out: (text: string) => void;
  paint: Paint;
  fail: (message: string) => number;
};

export type Paint = (style: "bold-cyan" | "red" | "yellow" | "gray", text: string) => string;

function painter(enabled: boolean): Paint {
  if (!enabled) return (_style, text) => text;
  const codes = {
    "bold-cyan": ["\u001b[1m\u001b[36m", "\u001b[39m\u001b[22m"],
    red: ["\u001b[31m", "\u001b[39m"],
    yellow: ["\u001b[33m", "\u001b[39m"],
    gray: ["\u001b[90m", "\u001b[39m"],
  } as const;
  return (style, text) => `${codes[style][0]}${text}${codes[style][1]}`;
}

export function colorize(line: string, paint: Paint, profile: AuditFormatProfile): string {
  const time = String.raw`^\d\d:\d\d:\d\d (?:\[(?:tela|srv)\] +)?`;
  if (line.startsWith("## ")) return paint("bold-cyan", line);
  if (new RegExp(`${time}${profile.labels.error}`).test(line)) {
    return paint("red", line);
  }
  if (new RegExp(`${time}${profile.labels.warn}`).test(line)) {
    return paint("yellow", line);
  }
  return line;
}

export function createConsole(deps: CliDeps): Console {
  const useColor = (output: CliOutput): boolean => output.isTTY === true && !deps.env["NO_COLOR"];
  const errPaint = painter(useColor(deps.stderr));
  return {
    out: (text) => {
      deps.stdout.write(`${text}\n`);
    },
    paint: painter(useColor(deps.stdout)),
    fail: (message) => {
      deps.stderr.write(`${errPaint("red", `❌ ${message}`)}\n`);
      return 1;
    },
  };
}

/** Plain with dots as thousands separator: 65536 to "65.536". */
export function formatCount(value: number): string {
  return String(value).replace(/\B(?=(\d{3})+(?!\d))/g, ".");
}

export type FlagSpec = {
  booleans: readonly string[];
  values: readonly string[];
  /** Values that may repeat; the rest keep the last one. */
  repeatable?: readonly string[];
};

export type ParsedFlags =
  | { error: string }
  | { help: true }
  | {
      positionals: string[];
      booleans: Set<string>;
      /** `undefined` value: the flag came without one. */
      values: Map<string, string | undefined>;
      repeated: Map<string, string[]>;
    };

export function parseFlags(rest: readonly string[], spec: FlagSpec): ParsedFlags {
  const positionals: string[] = [];
  const booleans = new Set<string>();
  const values = new Map<string, string | undefined>();
  const repeated = new Map<string, string[]>();
  for (let index = 0; index < rest.length; index += 1) {
    const argument = rest[index] as string;
    if (argument === "--help" || argument === "-h") return { help: true };
    if (!argument.startsWith("--")) {
      positionals.push(argument);
      continue;
    }
    const [name = "", inline] = argument.split(/=(.*)/s, 2) as [string, string | undefined];
    if (spec.booleans.includes(name)) {
      booleans.add(name);
      continue;
    }
    if (!spec.values.includes(name) && !spec.repeatable?.includes(name)) {
      return { error: `Opção desconhecida: ${name}` };
    }
    let value = inline;
    if (value === undefined) {
      const next = rest[index + 1];
      if (next !== undefined && !next.startsWith("--")) {
        value = next;
        index += 1;
      }
    }
    if (spec.repeatable?.includes(name)) {
      if (value === undefined || value.trim() === "") {
        return { error: `${name} pede um valor.` };
      }
      repeated.set(name, [...(repeated.get(name) ?? []), value]);
    } else {
      values.set(name, value);
    }
  }
  return { positionals, booleans, values, repeated };
}

export function parsePositiveInteger(
  name: string,
  parsed: Extract<ParsedFlags, { values: unknown }>,
): { value: number | undefined } | { error: string } {
  if (!parsed.values.has(name)) return { value: undefined };
  const raw = parsed.values.get(name);
  const value = Number(raw);
  if (raw === undefined || !(Number.isInteger(value) && value > 0)) {
    return { error: `${name} pede um número inteiro maior que zero.` };
  }
  return { value };
}

export function readToken(deps: CliDeps): string {
  return (deps.env["HUBSPOT_ACCESS_TOKEN"] ?? deps.env["HUBSPOT_API_KEY"] ?? "").trim();
}

export const MISSING_TOKEN = "Defina HUBSPOT_ACCESS_TOKEN (ou HUBSPOT_API_KEY) no ambiente.";

export function createClient(deps: CliDeps, token: string) {
  return createHubspotClient({
    token,
    ...(deps.fetch ? { fetch: deps.fetch } : {}),
  });
}

export function describeHubspotFailure(error: unknown): string {
  const failure = error as HubspotError;
  const status = failure.status ? ` ${failure.status}` : "";
  return `Não foi possível ler o HubSpot${status}: ${failure.message}`;
}

/** The text of a property as HubSpot returns it (plain or `{ value }`). */
export function propertyText(
  properties: Record<string, unknown> | undefined,
  property: string,
): string {
  const stored = properties?.[property];
  const value =
    stored && typeof stored === "object" ? (stored as { value?: unknown }).value : stored;
  return value == null ? "" : String(value);
}

export type ObjectTarget = {
  objectType: string;
  objectId: string;
  property: string;
};

/** Reads the audit property of one object; throws what the client throws. */
export async function fetchAuditProperty(
  client: ReturnType<typeof createClient>,
  target: ObjectTarget,
): Promise<string> {
  const object = (await client.request(
    "get",
    `/crm/v3/objects/${encodeURIComponent(target.objectType)}/${encodeURIComponent(target.objectId)}?properties=${encodeURIComponent(target.property)}&archived=false`,
    undefined,
    { timeoutMs: REQUEST_TIMEOUT_MS },
  )) as { properties?: Record<string, unknown> } | undefined;
  return propertyText(object?.properties, target.property);
}

/** Fixed flags every command that reads an object takes. */
export const OBJECT_FLAGS = {
  values: ["--property", "--object-type", "--session"],
  repeatable: ["--prefix"],
} as const;

export function defaultSleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal?.aborted) return resolve();
    const timer = setTimeout(done, ms);
    function done(): void {
      clearTimeout(timer);
      signal?.removeEventListener("abort", done);
      resolve();
    }
    signal?.addEventListener("abort", done, { once: true });
  });
}
