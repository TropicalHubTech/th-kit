// A client for UI tests of the code page: the real state machine over a server that lives in the test.
import { type AccessCodeClient, createAccessCodeClient } from "./access-code-client.ts";
import { ACCESS_CODE_ERRORS, type AccessCodeErrorCode } from "./access-code-protocol.ts";

export interface FakeAccessCodeClient extends AccessCodeClient {
  /** The code the fake accepts. */
  code: string;
  /** What reached the fake server, in order. */
  calls: { code: string }[];
  /** Where the client would have gone. */
  opened: string[];
  /** The next code is refused like this, right or not. */
  failNext(error: AccessCodeErrorCode, retryAfterSeconds?: number): void;
}

interface Refusal {
  error: AccessCodeErrorCode;
  retryAfterSeconds?: number | undefined;
}

export function createFakeAccessCodeClient(options: { code?: string } = {}): FakeAccessCodeClient {
  const code = options.code ?? "fake-access-code";
  const calls: FakeAccessCodeClient["calls"] = [];
  const opened: string[] = [];
  let failure: Refusal | null = null;

  const client = createAccessCodeClient({
    open: (path) => opened.push(path),
    fetch: async (_url, init) => {
      const body = JSON.parse(String(init?.body)) as { code: string };
      calls.push(body);
      const refusal: Refusal | null =
        failure ?? (body.code === code ? null : { error: "wrong_access_code" });
      failure = null;
      if (!refusal) return Response.json({ ok: true });
      const { error, retryAfterSeconds } = refusal;
      const { status, message } = ACCESS_CODE_ERRORS[error];
      return Response.json({ error: { code: error, message, retryAfterSeconds } }, { status });
    },
  });

  return {
    ...client,
    code,
    calls,
    opened,
    failNext: (error, retryAfterSeconds) => {
      failure = { error, retryAfterSeconds };
    },
  };
}
