// A channel apart from the `Hubspot` contract, for code that passes along a call another piece of code built and wants the
// status back, not a typed error. It shares the transport: token, timeout, `fetch`, `sleep` and the wait on a 429.
import { createTransport, type HubspotOptions, type RawAnswer, type RawCall } from "./transport.ts";

export type { RawAnswer, RawCall } from "./transport.ts";

export interface RawHubspot {
  /**
   * Sends the call and gives back the status HubSpot answered, a 4xx or 5xx included, with the text of the answer. A 429 is
   * waited for and tried again up to `maxAttempts`; on the last try, on the daily policy or past `maxRetryWaitMs` (unless
   * `shouldCapRetryWait`), the 429 itself comes back. A redirect comes back too, never followed. Throws `HubspotError` only for
   * a path that leaves the API host (`validation`, nothing sent), a token that cannot be used (`auth`, or `tokenFailure()`)
   * and a call that got no answer (`unavailable` for a GET, `unknown_outcome` for any other method: the write may have happened).
   */
  send(call: RawCall): Promise<RawAnswer>;
}

/** The raw channel over the same options as `createHubspot`. Server side only: the token must never reach a browser. */
export function createRawHubspot(options: HubspotOptions): RawHubspot {
  const transport = createTransport(options);
  return { send: (call) => transport.sendRaw(call) };
}
