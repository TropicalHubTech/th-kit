// The answers of the fake portal, shared by its parts.

export interface Reply {
  status: number;
  body?: unknown;
  /** Raw content of a download, sent as is. */
  content?: Uint8Array<ArrayBuffer>;
  contentType?: string;
}

export const refusal = (
  status: number,
  category: string,
  extra: Record<string, unknown> = {},
): Reply => ({
  status,
  body: {
    status: "error",
    category,
    message: "emulated error",
    correlationId: "fake-correlation",
    ...extra,
  },
});

export const notFound = (): Reply => refusal(404, "OBJECT_NOT_FOUND");
export const unsupported = (): Reply => refusal(501, "NOT_EMULATED");
export const ok = (body: unknown, status = 200): Reply => ({ status, body });
export const noContent = (): Reply => ({ status: 204 });

/** One page of a listing by offset, as `limit` and `after` ask. */
export function pageOf(items: unknown[], query: URLSearchParams, defaultLimit = 100): Reply {
  const offset = Number(query.get("after") ?? 0);
  const limit = Number(query.get("limit") ?? defaultLimit);
  const next = offset + limit;
  return ok({
    results: items.slice(offset, next),
    ...(next < items.length ? { paging: { next: { after: String(next) } } } : {}),
  });
}
