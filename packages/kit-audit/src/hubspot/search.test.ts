import { describe, expect, it } from "bun:test";
import { vi } from "../test-kit/vi.ts";
import { DEFAULT_FORMAT_PROFILE as profile } from "./profile.ts";
import { searchAuditObjects } from "./search.ts";

const record = (errors: number): string =>
  `Registro de auditoria (formato 2)\n\n## s1 · 16/10/2026 10:00:00 · usuário 1 · staging · v1 · - · eventos 1 · erros ${errors}\n10:00:00 abre   x`;

const hit = (id: string, errors: number) => ({
  id,
  properties: {
    auditoria: record(errors),
    hs_lastmodifieddate: "2026-10-16T10:00:00Z",
  },
});

function pages(...bodies: object[]) {
  const queue = [...bodies];
  return vi.fn(async () => queue.shift());
}

describe("searchAuditObjects", () => {
  const base = { objectType: "deals", property: "auditoria", limit: 10 };

  it("asks for recent objects with the property, newest first, and keeps those with errors", async () => {
    const request = pages({ results: [hit("1", 0), hit("2", 3)] });
    const result = await searchAuditObjects(request, profile, {
      ...base,
      sinceMs: 1000,
      ids: ["2", "5"],
      errorsOnly: true,
    });
    expect(request).toHaveBeenCalledOnce();
    const [method, path, body] = request.mock.calls[0] as unknown as [
      string,
      string,
      Record<string, unknown>,
    ];
    expect(method).toBe("post");
    expect(path).toBe("/crm/v3/objects/deals/search");
    expect(body).toMatchObject({
      sorts: [{ propertyName: "hs_lastmodifieddate", direction: "DESCENDING" }],
      filterGroups: [
        {
          filters: [
            { propertyName: "auditoria", operator: "HAS_PROPERTY" },
            {
              propertyName: "hs_lastmodifieddate",
              operator: "GTE",
              value: "1000",
            },
            { propertyName: "hs_object_id", operator: "IN", values: ["2", "5"] },
          ],
        },
      ],
    });
    expect(result).toEqual({
      objects: [
        {
          objectId: "2",
          sessions: 1,
          errorSessions: 1,
          errors: 3,
          modifiedAt: "2026-10-16T10:00:00Z",
        },
      ],
      scanned: 2,
      unreadable: 0,
      truncated: false,
    });
  });

  it("pages with the cursor until the limit, and says it was cut", async () => {
    const request = pages(
      { results: [hit("1", 1), hit("2", 1)], paging: { next: { after: "A" } } },
      { results: [hit("3", 1), hit("4", 1)], paging: { next: { after: "B" } } },
    );
    const result = await searchAuditObjects(request, profile, {
      ...base,
      limit: 3,
      errorsOnly: true,
    });
    expect(result.objects.map((item) => item.objectId)).toEqual(["1", "2", "3"]);
    expect(result.truncated).toBe(true);
    expect((request.mock.calls[1] as unknown as [string, string, { after: string }])[2].after).toBe(
      "A",
    );
  });

  it("stops at the page cap and counts unreadable values", async () => {
    const bad = { id: "9", properties: { auditoria: "th-gzip-v1:@@@" } };
    const request = vi.fn(async () => ({
      results: [bad],
      paging: { next: { after: "N" } },
    }));
    const result = await searchAuditObjects(request, profile, {
      ...base,
      maxPages: 3,
    });
    expect(request).toHaveBeenCalledTimes(3);
    expect(result).toMatchObject({
      unreadable: 3,
      truncated: true,
      objects: [],
    });
  });

  it("keeps only objects with device telemetry and hands their decoded record to onRecord", async () => {
    const withTelemetry = {
      id: "9",
      properties: {
        auditoria: `${record(0)}\n10:00:01 saude  saúde do dispositivo t0=0 secs=60 lt_ms=1200`,
        hs_lastmodifieddate: "2026-10-16T10:00:00Z",
      },
    };
    const seen: string[] = [];
    const result = await searchAuditObjects(
      pages({ results: [hit("1", 0), withTelemetry] }),
      profile,
      {
        ...base,
        telemetryOnly: true,
        onRecord: (found) => seen.push(`${found.objectId}:${found.text.includes("saude")}`),
      },
    );
    expect(result.objects.map((object) => object.objectId)).toEqual(["9"]);
    expect(result.scanned).toBe(2);
    expect(seen).toEqual(["9:true"]);
  });
});
