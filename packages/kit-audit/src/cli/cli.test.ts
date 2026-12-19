import { gzipSync } from "node:zlib";
import { describe, expect, it } from "bun:test";
import { vi } from "../test-kit/vi.ts";
import {
  DEFAULT_FORMAT_PROFILE as profile,
  appendAuditBatch,
  encodeAuditValue,
  type NormalizedAuditBatch,
} from "../hubspot/index.ts";
import { runCli, type CliDeps } from "./cli.ts";

const TOKEN = "pat-super-secret-token";
const T0 = Date.UTC(2026, 9, 16, 17, 2, 31);

function batch(sessionId: string, kind: "open" | "error" | "warn" = "open"): NormalizedAuditBatch {
  return {
    sessionId,
    openedAt: T0,
    userId: "51960450",
    userName: "Bia",
    version: "1.0.0",
    screen: "1366x650",
    events: [
      { n: 1, at: T0, kind: "open", text: "opened" },
      { n: 2, at: T0 + 1000, kind, text: `the ${kind} line` },
    ],
  };
}

/** A record with three sessions: one with an error, one with a warning, one clean. */
function record(budget?: number): string {
  let value = "";
  for (const [id, kind] of [
    ["sess-aaaa1111", "error"],
    ["sess-bbbb2222", "warn"],
    ["sess-cccc3333", "open"],
  ] as const) {
    value = appendAuditBatch(
      value,
      batch(id, kind),
      { now: T0, env: "staging", ...(budget === undefined ? {} : { budget }) },
      profile,
    ).value;
  }
  return value;
}

type Run = {
  code: number;
  stdout: string;
  stderr: string;
  exit: ReturnType<typeof vi.fn>;
  fetch: ReturnType<typeof vi.fn>;
  urls: string[];
};

async function run(
  argv: string[],
  {
    property = "auditoria",
    answer,
    env = { HUBSPOT_ACCESS_TOKEN: TOKEN },
    tty = false,
  }: {
    property?: string;
    answer?: unknown;
    env?: Record<string, string | undefined>;
    tty?: boolean;
  } = {},
): Promise<Run> {
  const urls: string[] = [];
  const fetchFake = vi.fn(async (url: string | URL | Request) => {
    urls.push(String(url));
    if (answer instanceof Response) return answer;
    return new Response(JSON.stringify(answer ?? { id: "1", properties: {} }), {
      status: 200,
    });
  });
  let stdout = "";
  let stderr = "";
  const exit = vi.fn();
  const deps: CliDeps = {
    fetch: fetchFake as unknown as typeof fetch,
    env,
    stdout: { write: (text) => (stdout += text), isTTY: tty },
    stderr: { write: (text) => (stderr += text), isTTY: tty },
    exit,
  };
  void property;
  const code = await runCli(argv, deps);
  return { code, stdout, stderr, exit, fetch: fetchFake, urls };
}

const withValue = (value: unknown, property = "auditoria") => ({
  id: "42",
  properties: { [property]: value },
});

describe("usage errors", () => {
  it("prints the usage and exits 1 without arguments or with an unknown command", async () => {
    for (const argv of [[], ["write", "1"], ["read"], ["read", "1", "2"]]) {
      const out = await run(argv);
      expect(out.code).toBe(1);
      expect(out.stderr).toContain("❌ Uso: th-audit read <objectId>");
      expect(out.exit).toHaveBeenCalledTimes(1);
      expect(out.exit).toHaveBeenCalledWith(1);
      expect(out.fetch).not.toHaveBeenCalled();
    }
  });

  it("prints the usage on stdout and exits 0 for --help", async () => {
    for (const argv of [["--help"], ["-h"], ["read", "1", "--help"]]) {
      const out = await run(argv);
      expect(out.code).toBe(0);
      expect(out.stdout).toContain("Uso: th-audit read <objectId>");
      expect(out.stderr).toBe("");
    }
  });

  it("refuses an unknown option", async () => {
    const out = await run(["read", "1", "--bogus"]);
    expect(out.code).toBe(1);
    expect(out.stderr).toContain("Opção desconhecida: --bogus");
  });

  it("refuses a --last that is not a positive integer", async () => {
    for (const value of ["0", "-1", "1.5", "abc"]) {
      const out = await run(["read", "1", "--last", value]);
      expect(out.code).toBe(1);
      expect(out.stderr).toContain("--last pede um número inteiro maior que zero.");
    }
    const missing = await run(["read", "1", "--last"]);
    expect(missing.code).toBe(1);
    expect(missing.stderr).toContain("--last pede");
    expect(missing.fetch).not.toHaveBeenCalled();
  });

  it("refuses --session without an id", async () => {
    for (const argv of [
      ["read", "1", "--session"],
      ["read", "1", "--session", "--raw"],
      ["read", "1", "--session=  "],
    ]) {
      const out = await run(argv);
      expect(out.code).toBe(1);
      expect(out.stderr).toContain("--session pede o id da sessão.");
    }
  });

  it("refuses --prefix without a value and a prefix with spaces", async () => {
    const missing = await run(["read", "1", "--prefix"]);
    expect(missing.code).toBe(1);
    expect(missing.stderr).toContain("--prefix pede");
    const bad = await run(["read", "1", "--prefix", "two words"]);
    expect(bad.code).toBe(1);
    expect(bad.stderr).toContain("readPrefixes");
  });

  it("refuses to run without a token and never calls HubSpot", async () => {
    const out = await run(["read", "1"], { env: {} });
    expect(out.code).toBe(1);
    expect(out.stderr).toContain("HUBSPOT_ACCESS_TOKEN");
    expect(out.fetch).not.toHaveBeenCalled();
  });
});

describe("token", () => {
  it("uses HUBSPOT_ACCESS_TOKEN, falls back to HUBSPOT_API_KEY, and never prints it", async () => {
    const calls: Array<{ auth: string }> = [];
    for (const env of [{ HUBSPOT_ACCESS_TOKEN: TOKEN }, { HUBSPOT_API_KEY: TOKEN }]) {
      const fetchFake = vi.fn(async (_url: unknown, init?: RequestInit) => {
        calls.push({
          auth: authOf(init),
        });
        return new Response(JSON.stringify(withValue(record())), {
          status: 200,
        });
      });
      let stdout = "";
      let stderr = "";
      await runCli(["read", "42", "--raw"], {
        fetch: fetchFake as unknown as typeof fetch,
        env,
        stdout: { write: (t) => (stdout += t) },
        stderr: { write: (t) => (stderr += t) },
        exit: () => undefined,
      });
      expect(stdout + stderr).not.toContain(TOKEN);
    }
    expect(calls).toEqual([{ auth: `Bearer ${TOKEN}` }, { auth: `Bearer ${TOKEN}` }]);
  });

  it("prefers HUBSPOT_ACCESS_TOKEN over HUBSPOT_API_KEY", async () => {
    const seen: string[] = [];
    const fetchFake = vi.fn(async (_url: unknown, init?: RequestInit) => {
      seen.push(authOf(init));
      return new Response("{}", { status: 200 });
    });
    await runCli(["read", "1"], {
      fetch: fetchFake as unknown as typeof fetch,
      env: { HUBSPOT_ACCESS_TOKEN: "first", HUBSPOT_API_KEY: "second" },
      stdout: { write: () => undefined },
      stderr: { write: () => undefined },
      exit: () => undefined,
    });
    expect(seen).toEqual(["Bearer first"]);
  });

  it("does not print the token even when HubSpot answers with an error", async () => {
    const out = await run(["read", "42"], {
      answer: new Response(JSON.stringify({ message: "Authentication failed" }), { status: 401 }),
    });
    expect(out.code).toBe(1);
    expect(out.stderr).toContain("401");
    expect(out.stderr).toContain("Authentication failed");
    expect(out.stdout + out.stderr).not.toContain(TOKEN);
  });
});

describe("reading", () => {
  it("asks for the audit property of the object, by default of deals", async () => {
    const out = await run(["read", "42"], { answer: withValue(record()) });
    expect(out.urls).toEqual([
      "https://api.hubapi.com/crm/v3/objects/deals/42?properties=auditoria&archived=false",
    ]);
    expect(out.code).toBe(0);
    expect(out.exit).toHaveBeenCalledTimes(1);
    expect(out.exit).toHaveBeenCalledWith(0);
  });

  it("--property and --object-type change what is read", async () => {
    const out = await run(["read", "7", "--property", "audit_log", "--object-type", "contacts"], {
      answer: withValue(record(), "audit_log"),
    });
    expect(out.urls).toEqual([
      "https://api.hubapi.com/crm/v3/objects/contacts/7?properties=audit_log&archived=false",
    ]);
    expect(out.stdout).toContain("## sess-aaaa1111");
  });

  it("accepts --flag=value", async () => {
    const out = await run(["read", "42", "--last=1"], {
      answer: withValue(record()),
    });
    expect(out.stdout).toContain("sess-cccc3333");
    expect(out.stdout).not.toContain("sess-bbbb2222");
  });

  it("prints the whole record, then the footer with the size", async () => {
    const value = record();
    const out = await run(["read", "42"], { answer: withValue(value) });
    expect(out.stdout).toContain("Registro de auditoria (formato 2)");
    expect(out.stdout).toContain("## sess-aaaa1111");
    expect(out.stdout).toContain("## sess-bbbb2222");
    expect(out.stdout).toContain("## sess-cccc3333");
    expect(
      out.stdout.endsWith(
        `\n\n✅ ${value.length} caracteres gravados na propriedade (limite 65.536).\n`,
      ),
    ).toBe(true);
    expect(out.stderr).toBe("");
  });

  it("also reads the {value} shape of a property", async () => {
    const out = await run(["read", "42"], {
      answer: withValue({ value: record() }),
    });
    expect(out.stdout).toContain("## sess-aaaa1111");
  });

  it("--errors keeps only the sessions with an error", async () => {
    const out = await run(["read", "42", "--errors"], {
      answer: withValue(record()),
    });
    expect(out.stdout).toContain("sess-aaaa1111");
    expect(out.stdout).not.toContain("sess-bbbb2222");
    expect(out.stdout).not.toContain("sess-cccc3333");
  });

  it("--last N keeps the N most recent sessions", async () => {
    const out = await run(["read", "42", "--last", "2"], {
      answer: withValue(record()),
    });
    expect(out.stdout).not.toContain("sess-aaaa1111");
    expect(out.stdout).toContain("sess-bbbb2222");
    expect(out.stdout).toContain("sess-cccc3333");
  });

  it("--session keeps one session", async () => {
    const out = await run(["read", "42", "--session", "sess-bbbb2222"], {
      answer: withValue(record()),
    });
    expect(out.stdout).toContain("sess-bbbb2222");
    expect(out.stdout).not.toContain("sess-aaaa1111");
  });

  it("combines the filters", async () => {
    const out = await run(["read", "42", "--errors", "--last", "1", "--session", "sess-aaaa1111"], {
      answer: withValue(record()),
    });
    expect(out.stdout).toContain("sess-aaaa1111");
    expect(out.stdout).not.toContain("sess-bbbb2222");
  });

  it("--raw prints the stored value untouched, with no footer", async () => {
    const value = compressedRecord();
    expect(value.startsWith("th-gzip-v1:")).toBe(true);
    const out = await run(["read", "42", "--raw"], { answer: withValue(value) });
    expect(out.stdout).toBe(`${value}\n`);
    expect(out.code).toBe(0);
  });

  it("decompresses a gzip value", async () => {
    const out = await run(["read", "42"], {
      answer: withValue(compressedRecord()),
    });
    expect(out.code).toBe(0);
    expect(out.stdout).toContain("Registro de auditoria (formato 2)");
  });

  it("reads a value under another prefix given by --prefix (repeatable)", async () => {
    const legacy = `old-gzip-v1:${gzipSync(Buffer.from(record())).toString("base64")}`;
    const without = await run(["read", "42"], { answer: withValue(legacy) });
    expect(without.stdout).not.toContain("## sess-aaaa1111");
    const withPrefix = await run(
      ["read", "42", "--prefix", "other-gzip:", "--prefix", "old-gzip-v1:"],
      { answer: withValue(legacy) },
    );
    expect(withPrefix.stdout).toContain("## sess-aaaa1111");
  });

  it("exits 1 with a hint for a corrupted compressed value", async () => {
    const out = await run(["read", "42"], {
      answer: withValue("th-gzip-v1:this-is-not-gzip"),
    });
    expect(out.code).toBe(1);
    expect(out.stderr).toContain(
      "❌ O valor compactado está corrompido; use --raw para ver o que foi gravado.",
    );
    expect(out.stdout).toBe("");
    const raw = await run(["read", "42", "--raw"], {
      answer: withValue("th-gzip-v1:this-is-not-gzip"),
    });
    expect(raw.code).toBe(0);
    expect(raw.stdout).toBe("th-gzip-v1:this-is-not-gzip\n");
  });

  it("exits 0 with a warning when there is no audit stored", async () => {
    for (const answer of [{ id: "42", properties: {} }, withValue(""), withValue(null), {}]) {
      const out = await run(["read", "42"], { answer });
      expect(out.code).toBe(0);
      expect(out.stdout).toBe("⚠️  O objeto 42 ainda não tem auditoria gravada.\n");
      expect(out.stderr).toBe("");
    }
  });

  it("exits 1 with the HubSpot status when the read fails", async () => {
    const notFound = await run(["read", "42"], {
      answer: new Response(JSON.stringify({ message: "resource not found" }), {
        status: 404,
      }),
    });
    expect(notFound.code).toBe(1);
    expect(notFound.stderr).toContain("404");
    expect(notFound.stderr).toContain("resource not found");

    const network = await runCli(["read", "42"], {
      fetch: (async () => {
        throw new Error("socket hang up");
      }) as unknown as typeof fetch,
      env: { HUBSPOT_ACCESS_TOKEN: TOKEN },
      stdout: { write: () => undefined },
      stderr: { write: () => undefined },
      exit: () => undefined,
    });
    expect(network).toBe(1);
  });

  it("escapes the object id in the path", async () => {
    const out = await run(["read", "a/b?x"], { answer: withValue(record()) });
    expect(out.urls[0]).toContain("/deals/a%2Fb%3Fx?");
  });
});

describe("colors", () => {
  const answer = withValue(record());
  const ESC = "\u001b[";

  it("paints sessions, errors and warnings, and the footer, on a terminal", async () => {
    const out = await run(["read", "42"], { answer, tty: true });
    const lines = out.stdout.split("\n");
    const sessionLine = lines.find((line) => line.includes("## sess-aaaa1111"));
    const errorLine = lines.find((line) => line.includes("the error line"));
    const warnLine = lines.find((line) => line.includes("the warn line"));
    const plainLine = lines.find((line) => line.includes("opened"));
    expect(sessionLine?.startsWith(`${ESC}1m${ESC}36m## `)).toBe(true);
    expect(errorLine?.startsWith(`${ESC}31m`)).toBe(true);
    expect(warnLine?.startsWith(`${ESC}33m`)).toBe(true);
    expect(plainLine?.includes(ESC)).toBe(false);
    expect(out.stdout).toContain(`${ESC}90m`);
    expect(out.stdout).toContain("✅");
  });

  it("paints the warning and the failures on a terminal", async () => {
    const empty = await run(["read", "42"], {
      answer: { id: "42", properties: {} },
      tty: true,
    });
    expect(empty.stdout).toBe(
      `${ESC}33m⚠️  O objeto 42 ainda não tem auditoria gravada.${ESC}39m\n`,
    );
    const usage = await run([], { tty: true });
    expect(usage.stderr.startsWith(`${ESC}31m❌ Uso:`)).toBe(true);
  });

  it("prints no escape codes when the output is not a terminal", async () => {
    const out = await run(["read", "42"], { answer, tty: false });
    expect(out.stdout).not.toContain(ESC);
    const err = await run([], { tty: false });
    expect(err.stderr).not.toContain(ESC);
  });

  it("prints no escape codes on a terminal with NO_COLOR set", async () => {
    const out = await run(["read", "42"], {
      answer,
      tty: true,
      env: { HUBSPOT_ACCESS_TOKEN: TOKEN, NO_COLOR: "1" },
    });
    expect(out.stdout).not.toContain(ESC);
  });
});

function authOf(init: RequestInit | undefined): string {
  const headers = (init?.headers ?? {}) as Record<string, string>;
  return headers["Authorization"] ?? "";
}

function compressedRecord(): string {
  return encodeAuditValue(record(), profile, 100).value;
}

describe("sibling server session", () => {
  const pair = (): string => {
    let value = "";
    for (const id of ["sess-aaaa1111", "sess-aaaa1111-srv"]) {
      value = appendAuditBatch(
        value,
        batch(id, id.endsWith("-srv") ? "error" : "open"),
        { now: T0, env: "staging" },
        profile,
      ).value;
    }
    return value;
  };

  it("weaves <id> and <id>-srv into one timeline by default", async () => {
    const out = await run(["read", "1"], { answer: withValue(pair()) });
    expect(out.stdout).toContain("## sess-aaaa1111 ");
    expect(out.stdout).not.toContain("## sess-aaaa1111-srv");
    expect(out.stdout).toMatch(/\[tela\] +abre/);
    expect(out.stdout).toMatch(/\[srv\] +ERRO/);
  });

  it("--no-merge shows the two sessions apart", async () => {
    const out = await run(["read", "1", "--no-merge"], {
      answer: withValue(pair()),
    });
    expect(out.stdout).toContain("## sess-aaaa1111-srv");
    expect(out.stdout).not.toContain("[srv]");
  });
});

describe("repeated errors", () => {
  const repeated = [
    "Registro de auditoria (formato 2)",
    "",
    "## s1 · 16/10/2026 10:00:00 · usuário 7 · staging · v1 · - · eventos 3 · erros 3",
    "10:00:01 ERRO   boom",
    "10:00:02 ERRO   boom",
    "10:00:09 ERRO   boom",
  ].join("\n");

  it("groups them by default, and --no-group shows every line", async () => {
    const grouped = await run(["read", "1"], { answer: withValue(repeated) });
    expect(grouped.stdout).toContain("ERRO   boom ×3 (até 10:00:09)");
    const raw = await run(["read", "1", "--no-group"], {
      answer: withValue(repeated),
    });
    expect(raw.stdout.match(/ERRO {3}boom/g)).toHaveLength(3);
  });

  it("--json carries the count", async () => {
    const out = await run(["read", "1", "--json"], {
      answer: withValue(repeated),
    });
    expect(JSON.parse(out.stdout).items[0].lines[0]).toMatchObject({
      count: 3,
      last: { time: "10:00:09" },
    });
  });
});

describe("summary", () => {
  const failing = (): string => {
    const value = appendAuditBatch(
      "",
      {
        sessionId: "sess-aaaa1111-srv",
        openedAt: T0,
        userId: "1",
        userName: "",
        version: "1",
        screen: "",
        events: [
          { n: 1, at: T0, kind: "error", text: "POST /orders → 500 (40 ms)" },
          {
            n: 4,
            at: T0 + 90_000,
            kind: "api",
            text: "GET /slow → 200 (9000 ms)",
          },
        ],
      },
      { now: T0, env: "staging" },
      profile,
    ).value;
    return appendAuditBatch(value, batch("sess-aaaa1111"), { now: T0, env: "staging" }, profile)
      .value;
  };

  it("prints the numbers someone asks first, with the lost events", async () => {
    const out = await run(["summary", "1"], { answer: withValue(failing()) });
    expect(out.code).toBe(0);
    expect(out.stdout).toContain("Sessões: 1");
    expect(out.stdout).toContain("2 eventos não chegaram");
    expect(out.stdout).toContain("1x POST /orders (status 500)");
    expect(out.stdout).toContain("9000 ms GET /slow");
    expect(out.stdout).not.toContain(TOKEN);
  });

  it("validates its flags and warns when nothing is stored", async () => {
    expect((await run(["summary"])).code).toBe(1);
    expect((await run(["summary", "1", "--slow-ms", "0"])).stderr).toContain("--slow-ms pede");
    const empty = await run(["summary", "1"]);
    expect(empty.stdout).toContain("ainda não tem auditoria");
  });
});

describe("--json", () => {
  it("read prints one parseable object with the structure and no token", async () => {
    const out = await run(["read", "42", "--json", "--errors"], {
      answer: withValue(record()),
    });
    expect(out.code).toBe(0);
    const json = JSON.parse(out.stdout) as {
      version: number;
      objectId: string;
      storedCharacters: number;
      items: Array<{ id: string; lines: Array<{ kind: string }> }>;
    };
    expect(json).toMatchObject({ version: 1, objectId: "42" });
    expect(json.items.map((item) => item.id)).toEqual(["sess-aaaa1111"]);
    expect(json.items[0]?.lines.some((line) => line.kind === "error")).toBe(true);
    expect(out.stdout).not.toContain(TOKEN);
    expect(out.stdout.trim().split("\n")).toHaveLength(1);
  });

  it("read --json on an object with no audit prints an empty structure, and refuses --raw", async () => {
    const empty = await run(["read", "42", "--json"]);
    expect(JSON.parse(empty.stdout)).toMatchObject({ version: 1, items: [] });
    const both = await run(["read", "42", "--json", "--raw"]);
    expect(both.code).toBe(1);
    expect(both.stderr).toContain("--json e --raw");
  });

  it("summary prints the summary object, null when nothing is stored", async () => {
    const full = await run(["summary", "42", "--json"], {
      answer: withValue(record()),
    });
    expect(JSON.parse(full.stdout)).toMatchObject({
      version: 1,
      objectId: "42",
      slowMs: 2000,
      summary: { sessions: 3, errors: 1 },
    });
    const empty = await run(["summary", "42", "--json"]);
    expect(JSON.parse(empty.stdout)).toMatchObject({ summary: null });
  });
});

describe("--follow", () => {
  type Step = Response | { value: string };
  async function follow(
    steps: Step[],
    argv: string[] = [],
  ): Promise<{
    stdout: string;
    stderr: string;
    code: number;
    waits: number[];
    calls: number;
  }> {
    let stdout = "";
    let stderr = "";
    let calls = 0;
    const waits: number[] = [];
    const controller = new AbortController();
    const fetchFake = async (): Promise<Response> => {
      const step = steps[Math.min(calls, steps.length - 1)] as Step;
      calls += 1;
      if (step instanceof Response) return step.clone();
      return new Response(JSON.stringify(withValue(step.value)), {
        status: 200,
      });
    };
    const code = await runCli(["read", "42", "--follow", ...argv], {
      fetch: fetchFake as unknown as typeof fetch,
      env: { HUBSPOT_ACCESS_TOKEN: TOKEN },
      stdout: { write: (text) => (stdout += text) },
      stderr: { write: (text) => (stderr += text) },
      exit: () => undefined,
      signal: controller.signal,
      // Fake clock: no real wait; stops after the last scripted answer.
      sleep: async (ms) => {
        waits.push(ms);
        if (waits.length >= steps.length) controller.abort();
      },
    });
    return { stdout, stderr, code, waits, calls };
  }

  const grow = (sessions: string[]): string => {
    let value = "";
    for (const id of sessions) {
      value = appendAuditBatch(value, batch(id), { now: T0, env: "staging" }, profile).value;
    }
    return value;
  };

  it("prints everything first, then only the new lines, and ends on abort with exit 0", async () => {
    const out = await follow([
      { value: grow(["sess-aaaa1111"]) },
      { value: grow(["sess-aaaa1111"]) },
      { value: grow(["sess-aaaa1111", "sess-bbbb2222"]) },
    ]);
    expect(out.code).toBe(0);
    expect(out.waits).toEqual([5000, 5000, 5000]);
    expect(out.stdout.match(/## sess-aaaa1111/g)).toHaveLength(1);
    expect(out.stdout.match(/## sess-bbbb2222/g)).toHaveLength(1);
    expect(out.stdout.match(/opened/g)).toHaveLength(2);
    expect(out.stdout).toContain("Acompanhamento encerrado.");
    expect(out.stdout).not.toContain(TOKEN);
  });

  it("--interval sets the wait, and a transient failure only warns", async () => {
    const out = await follow(
      [new Response("{}", { status: 500 }), { value: grow(["sess-aaaa1111"]) }],
      ["--interval", "2"],
    );
    expect(out.code).toBe(0);
    expect(out.waits).toEqual([2000, 2000]);
    expect(out.stderr).toContain("tentando de novo");
    expect(out.stdout).toContain("## sess-aaaa1111");
  });

  it("stops with exit 1 on an authorization failure", async () => {
    const out = await follow([new Response('{"message":"nope"}', { status: 401 })]);
    expect(out.code).toBe(1);
    expect(out.stderr).toContain("401");
    expect(out.waits).toEqual([]);
  });

  it("--json prints one object per new session and line", async () => {
    const out = await follow(
      [{ value: grow(["sess-aaaa1111"]) }, { value: grow(["sess-aaaa1111"]) }],
      ["--json"],
    );
    const rows = out.stdout
      .trim()
      .split("\n")
      .map((row) => JSON.parse(row) as { type: string });
    expect(rows.map((row) => row.type)).toEqual(["session", "line", "line"]);
  });

  it("refuses --raw with --follow and --interval without --follow", async () => {
    expect((await run(["read", "1", "--follow", "--raw"])).stderr).toContain("--follow e --raw");
    expect((await run(["read", "1", "--interval", "3"])).stderr).toContain("--interval só vale");
    expect((await run(["read", "1", "--follow", "--interval", "0"])).stderr).toContain(
      "--interval pede",
    );
  });
});

describe("search", () => {
  const NOW = Date.UTC(2026, 9, 17, 12, 0, 0);

  async function search(argv: string[], pages: object[]) {
    const bodies: Array<Record<string, unknown>> = [];
    let stdout = "";
    let stderr = "";
    const code = await runCli(["search", ...argv], {
      fetch: (async (_url: string, init?: RequestInit) => {
        bodies.push(JSON.parse(String(init?.body)) as Record<string, unknown>);
        return new Response(JSON.stringify(pages[bodies.length - 1] ?? { results: [] }), {
          status: 200,
        });
      }) as unknown as typeof fetch,
      env: { HUBSPOT_ACCESS_TOKEN: TOKEN },
      stdout: { write: (text) => (stdout += text) },
      stderr: { write: (text) => (stderr += text) },
      exit: () => undefined,
      now: () => NOW,
    });
    return { code, stdout, stderr, bodies };
  }

  const found = (id: string, value: string) => ({
    id,
    properties: {
      auditoria: value,
      hs_lastmodifieddate: "2026-10-17T11:00:00Z",
    },
  });

  it("lists objects with errors from the last 24h and builds the filter from the clock", async () => {
    const out = await search(
      ["--since", "24h", "--errors"],
      [
        {
          results: [
            found("10", record()),
            found("11", appendAuditBatch("", batch("s-ok"), { now: T0, env: "x" }, profile).value),
          ],
        },
      ],
    );
    expect(out.code).toBe(0);
    expect(out.stdout).toContain("10 · 3 sessões, 1 com erro");
    expect(out.stdout).not.toContain("11 ·");
    const groups = out.bodies[0]?.["filterGroups"] as Array<{
      filters: Array<{ value?: string }>;
    }>;
    expect(groups[0]?.filters[1]?.value).toBe(String(NOW - 86_400_000));
    expect(out.stdout).not.toContain(TOKEN);
  });

  it("--json prints the result with the cut flags, --ids narrows", async () => {
    const out = await search(
      ["--ids", "a, b", "--json", "--limit", "1"],
      [{ results: [found("a", record()), found("b", record())] }],
    );
    expect(JSON.parse(out.stdout)).toMatchObject({
      version: 1,
      ids: ["a", "b"],
      since: null,
      truncated: true,
      objects: [{ objectId: "a", errorSessions: 1 }],
    });
  });

  it("refuses a search with no bounds, a bad --since and a bad --limit", async () => {
    expect((await search(["--errors"], [])).stderr).toContain("--since ou --ids");
    expect((await search(["--since", "ontem"], [])).stderr).toContain("--since pede");
    expect((await search(["--since", "1h", "--limit", "0"], [])).stderr).toContain("--limit pede");
    expect((await search(["--since", "1h", "x"], [])).code).toBe(1);
  });

  it("says so when nothing matches", async () => {
    const out = await search(["--since", "1h", "--errors"], [{ results: [] }]);
    expect(out.stdout).toContain("Nenhum objeto com erro");
  });
});
