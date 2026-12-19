// How the client talks to a server. One function, so that a test, a phone or another runtime can bring its own.

export interface TransportRequest {
  method: string;
  url: string;
  headers: Record<string, string>;
  body: Blob | null;
  /** Sends the cookies also to another site. */
  withCredentials: boolean;
  /** Bytes of this body that have gone. */
  onProgress?: (sent: number) => void;
  signal: AbortSignal;
}
export interface TransportResponse {
  status: number;
  header: (name: string) => string | null;
  text: string;
}
/** Rejects when there was no answer at all. */
export type Transport = (request: TransportRequest) => Promise<TransportResponse>;

/** With XMLHttpRequest, in browsers and React Native: `fetch` does not say how much of a body has gone. */
export const xhrTransport: Transport = ({
  method,
  url,
  headers,
  body,
  withCredentials,
  onProgress,
  signal,
}) =>
  new Promise((resolve, reject) => {
    const request = new XMLHttpRequest();
    const stop = () => request.abort();
    request.open(method, url);
    request.withCredentials = withCredentials;
    for (const [name, value] of Object.entries(headers)) request.setRequestHeader(name, value);
    if (onProgress) request.upload.onprogress = (event) => onProgress(event.loaded);
    request.onload = () =>
      resolve({
        status: request.status,
        header: (name) => request.getResponseHeader(name),
        text: request.responseText,
      });
    request.onerror = () => reject(new TypeError("network"));
    request.onabort = () => reject(signal.reason);
    request.onloadend = () => signal.removeEventListener("abort", stop);
    if (signal.aborted) return reject(signal.reason);
    signal.addEventListener("abort", stop);
    request.send(body);
  });

/** With `fetch`: progress only at the end of each part. For servers, scripts and tests. */
export const createFetchTransport =
  (send: (url: string, init: RequestInit) => Promise<Response> = fetch): Transport =>
  async ({ method, url, headers, body, withCredentials, onProgress, signal }) => {
    const credentials = withCredentials ? "include" : "same-origin";
    const response = await send(url, { method, headers, body, signal, credentials });
    const text = await response.text();
    if (body && response.ok) onProgress?.(body.size);
    return { status: response.status, header: (name) => response.headers.get(name), text };
  };
