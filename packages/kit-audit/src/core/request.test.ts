import { describe, expect, it } from "bun:test";
import { requestPtBR } from "./locale/pt-br.ts";
import { createTextRedactor } from "./redact.ts";
import {
  DEFAULT_SLOW_READ_MS as SLOW_READ_MS,
  describeRequest as describeWith,
  withLazyBody,
  type AuditedRequest,
  type RequestDescribeOptions,
} from "./request.ts";

/** A proxy that wraps the real request: names its target and exposes the inner body. */
const inspectBody: NonNullable<RequestDescribeOptions["inspectBody"]> = (body) => {
  if (!body || typeof body !== "object" || Array.isArray(body)) return {};
  const record = body as Record<string, unknown>;
  if (typeof record.endpoint !== "string") return {};
  const target = `RPC ${String(record.method ?? "POST").toUpperCase()} ${record.endpoint.split("?")[0]}`;
  const inner = record.body;
  return inner && typeof inner === "object" && !Array.isArray(inner)
    ? { target, fields: inner }
    : { target };
};

const options: RequestDescribeOptions = {
  locale: requestPtBR,
  ignorePaths: [/\/presence\//, /\/audit$/],
  readByPost: [/\/(bulk|search)(\/|$)/],
  inspectBody,
};
const describeRequest = (value: AuditedRequest) => describeWith(value, options);

function request(partial: Partial<AuditedRequest> = {}): AuditedRequest {
  return {
    method: "GET",
    path: "/hubspot/deals/1",
    status: 200,
    ms: 120,
    ...partial,
  };
}

describe("describeRequest", () => {
  // A read that worked is the usual noise; it must not reach the log.
  it("ignores fast successful reads", () => {
    expect(describeRequest(request())).toBeNull();
  });

  it("ignores presence heartbeats and the audit itself, even when they fail", () => {
    expect(
      describeRequest(request({ path: "/hubspot/deals/1/presence/beat", status: 500 })),
    ).toBeNull();
    expect(
      describeRequest(
        request({
          method: "POST",
          path: "/hubspot/deals/1/audit",
          status: 500,
        }),
      ),
    ).toBeNull();
    expect(
      describeRequest(
        request({
          method: "POST",
          path: "/hubspot/deals/1/audit?x=1",
          status: 500,
        }),
      ),
    ).toBeNull();
  });

  it("logs a slow read as api with the timing", () => {
    expect(describeRequest(request({ ms: SLOW_READ_MS, path: "/hana/items?cardCode=C1" }))).toEqual(
      {
        kind: "api",
        text: "GET /hana/items → 200 (4000 ms)",
      },
    );
  });

  it("logs a successful write with the keys of the body (not the values)", () => {
    expect(
      describeRequest(
        request({
          method: "patch",
          path: "/hubspot/deals/1",
          status: 200,
          body: { nome: "segredo", valor: 3, vazio: undefined },
        }),
      ),
    ).toEqual({
      kind: "api",
      text: "PATCH /hubspot/deals/1 → 200 (120 ms) · campos: nome, valor",
    });
  });

  it("shows the RPC proxy target and the inner body keys", () => {
    expect(
      describeRequest(
        request({
          method: "POST",
          path: "/rpc",
          body: {
            endpoint: "Quotations",
            method: "patch",
            body: { DocumentLines: [], Comments: "x" },
          },
        }),
      )?.text,
    ).toBe("POST /rpc → 200 (120 ms) · RPC PATCH Quotations campos: DocumentLines, Comments");
  });

  it("defaults the RPC proxy method to POST and shows only the target when the body is empty", () => {
    expect(
      describeRequest(
        request({
          method: "POST",
          path: "/rpc",
          body: { endpoint: "Orders", body: {} },
        }),
      )?.text,
    ).toBe("POST /rpc → 200 (120 ms) · RPC POST Orders");
  });

  it("treats a non-object proxy body as the request itself", () => {
    expect(
      describeRequest(
        request({
          method: "POST",
          path: "/rpc",
          body: { endpoint: "X", body: [1] },
        }),
      )?.text,
    ).toBe("POST /rpc → 200 (120 ms) · RPC POST X campos: endpoint, body");
  });

  it("adds nothing for write bodies that are empty, missing, arrays or primitives", () => {
    for (const body of [undefined, null, [1], "texto", {}]) {
      expect(describeRequest(request({ method: "POST", body }))?.text).toBe(
        "POST /hubspot/deals/1 → 200 (120 ms)",
      );
    }
  });

  it("limits the listed body keys to fourteen", () => {
    const body = Object.fromEntries(Array.from({ length: 20 }, (_, i) => [`k${i}`, i]));
    const text = describeRequest(request({ method: "PUT", body }))!.text;
    expect(text).toContain("k13");
    expect(text).not.toContain("k14");
  });

  it("logs a failure as error with status and the reason shown to the user", () => {
    expect(describeRequest(request({ status: 422, failure: "Preço inválido" }))).toEqual({
      kind: "error",
      text: 'GET /hubspot/deals/1 → 422 "Preço inválido" (120 ms)',
    });
  });

  it("logs a status >= 400 without a message", () => {
    expect(describeRequest(request({ status: 500 }))?.text).toBe(
      "GET /hubspot/deals/1 → 500 (120 ms)",
    );
  });

  it('logs "sem resposta" when no response arrived and humanises aborts', () => {
    expect(describeRequest(request({ status: 0, failure: "The operation was aborted." }))).toEqual({
      kind: "error",
      text: 'GET /hubspot/deals/1 → sem resposta "tempo esgotado ou chamada cancelada" (120 ms)',
    });
  });

  it("keeps the body keys on a failed write", () => {
    expect(
      describeRequest(
        request({
          method: "DELETE",
          status: 500,
          failure: "x",
          body: { id: 1 },
        }),
      )?.text,
    ).toBe('DELETE /hubspot/deals/1 → 500 "x" (120 ms) · campos: id');
  });

  it("flags a failure reported only through the failure message", () => {
    expect(describeRequest(request({ failure: "quebrou" }))?.kind).toBe("error");
  });
});

describe("reads sent by POST", () => {
  it("does not log a successful /bulk or /search POST as a write", () => {
    for (const path of ["/hana/items/bulk", "/hana/search", "/hubspot/prices/bulk?x=1"]) {
      expect(describeRequest({ method: "POST", path, status: 200, ms: 50 } as never)).toBeNull();
    }
  });
});

describe("opaque path segments", () => {
  const run = (path: string, extra: Partial<RequestDescribeOptions> = {}) =>
    describeWith({ method: "POST", path, status: 200, ms: 5 }, { ...options, ...extra })?.text;

  it("masks hex, uuid, base64url and token segments", () => {
    expect(run("/files/0123456789abcdef01234567/open")).toContain("POST /files/:opaque/open");
    expect(run("/u/3f2b8c1e-9a4d-4e5f-8b6a-1c2d3e4f5a6b")).toContain("POST /u/:opaque ");
    expect(run("/s/Zm9vYmFyMTIzNDU2Nzg5MGFiY2RlZg")).toContain("/s/:opaque ");
    expect(run("/x/eyJhbGciOi.eyJzdWIiOiIx.c2ln")).toContain("/x/:opaque ");
  });

  it("keeps numeric ids, short segments and long readable words", () => {
    expect(run("/deals/123456789/items")).toContain("POST /deals/123456789/items");
    expect(run("/a-very-long-readable-slug-without-digits")).toContain(
      "/a-very-long-readable-slug-without-digits",
    );
  });

  it("can be turned off, and the query never reaches the record", () => {
    expect(
      run("/files/0123456789abcdef01234567?token=abc", {
        maskOpaquePaths: false,
      }),
    ).toContain("POST /files/0123456789abcdef01234567 ");
  });

  it("does not record a call whose path matches ignorePaths", () => {
    expect(run("/audit")).toBeUndefined();
  });

  it("redacts personal data inside the path", () => {
    expect(
      run("/users/maria@example.com/notes", {
        sanitizeText: (text) => text.replace(/[\w.]+@[\w.]+/, "[e-mail]"),
      }),
    ).toContain("/users/[e-mail]/notes");
  });

  it("redacts personal data the address carries percent-encoded, and keeps the rest as it came", () => {
    const sanitizeText = createTextRedactor();
    const path = `/users/${encodeURIComponent("joão@example.com")}/${encodeURIComponent("529.982.247-25")}/${encodeURIComponent("(11) 98765-4321")}/a%20b`;
    expect(run(path, { sanitizeText })).toContain("/users/[e-mail]/[cpf]/[telefone]/a%20b ");
  });
});

describe("lazy body", () => {
  it("parses only for writes: a successful read never touches the body", () => {
    let reads = 0;
    const lazy = (method: string, status = 200) =>
      describeWith(
        withLazyBody({ method, path: "/a", status, ms: 5 }, () => {
          reads += 1;
          return { name: 1 };
        }),
        options,
      );
    expect(lazy("GET")).toBeNull();
    expect(reads).toBe(0);
    expect(lazy("POST")?.text).toContain("campos: name");
    expect(reads).toBe(1);
  });

  it("caches the parse and survives a throwing reader", () => {
    let reads = 0;
    const request = withLazyBody({ method: "POST", path: "/a", status: 500, ms: 5 }, () => {
      reads += 1;
      throw new Error("bad body");
    });
    expect(describeWith(request, options)?.kind).toBe("error");
    void request.body;
    expect(reads).toBe(1);
  });
});

describe("slowRequestMs (opt-in)", () => {
  const slow = { ...options, slowRequestMs: 3_000 };

  it("is off by default", () => {
    expect(describeWith({ method: "GET", path: "/a", status: 200, ms: 3_500 }, options)).toBeNull();
  });

  it("turns a slow call into a warn with method, path and time only", () => {
    const described = describeWith(
      {
        method: "POST",
        path: "/orders/7?token=x",
        status: 200,
        ms: 3_500,
        body: { secret: 1 },
      },
      slow,
    );
    expect(described).toEqual({
      kind: "warn",
      text: "requisição lenta: POST /orders/7 (3500 ms)",
    });
  });

  it("keeps a failure as an error and a fast read as nothing", () => {
    expect(describeWith({ method: "GET", path: "/a", status: 500, ms: 9_000 }, slow)?.kind).toBe(
      "error",
    );
    expect(describeWith({ method: "GET", path: "/a", status: 200, ms: 100 }, slow)).toBeNull();
  });
});
