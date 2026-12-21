// Files: downloaded with the person's token and a size limit, uploaded by Slack's current three-step flow.
import { wireText, type Mrkdwn } from "./text.ts";
import type { Caller } from "./caller.ts";
import { SlackDeclarationError, SlackError, isSlackError } from "./errors.ts";
import { runOf, within } from "./deadline.ts";
import { checkId, checkTs } from "./ids.ts";
import { normalizeFile, type SlackFileRef } from "./messages.ts";
import { hintFor, isObject } from "./transport.ts";

/** Hosts a file URL may point to before a token is sent to it. Extend through `createSlack({ fileHosts })`. */
export const DEFAULT_FILE_HOSTS: readonly string[] = [
  "*.slack.com",
  "*.slack-edge.com",
  "*.slack-files.com",
];

export function isFileHost(hostname: string, allowed: readonly string[]): boolean {
  const host = hostname.toLowerCase();
  return allowed.some((pattern) =>
    pattern.startsWith("*.") ? host.endsWith(pattern.slice(1)) : host === pattern.toLowerCase(),
  );
}

export interface DownloadedFile {
  bytes: Uint8Array;
  mimeType: string | null;
  name: string | null;
}

export const FILE_MAX_BYTES_DEFAULT = 25 * 1024 * 1024;
const REDIRECTS_MAX = 3;

const tooLarge = (maxBytes: number): SlackError =>
  new SlackError({
    kind: "validation",
    operation: "files.download",
    isTooLarge: true,
    hint: `The file is larger than the ${maxBytes} bytes allowed.`,
  });

/** At most this many of the conversations a file was shared in are judged before the download is refused. */
export const FILE_SHARES_MAX = 10;

/**
 * What Slack says about a file to the person who asks (their own token): the file as Slack describes it now, with its addresses,
 * and the conversations it was shared in that the person can see. Nothing here comes from a caller: a download is judged against
 * these conversations and uses these addresses.
 */
export async function fileInfo(
  caller: Caller,
  fileId: string,
): Promise<{ file: SlackFileRef; conversations: string[] }> {
  checkId(fileId, "the file");
  const body = await caller.call("files.info", { file: fileId }, "read");
  const raw = isObject(body.file) ? body.file : null;
  const file = normalizeFile(raw);
  if (!raw || !file || file.id !== fileId)
    throw new SlackError({
      kind: "not_found",
      operation: "files.info",
      hint: "Slack returned no such file for this person.",
    });
  const ids = new Set<string>();
  for (const key of ["channels", "groups", "ims"] as const) {
    const list = raw[key];
    if (Array.isArray(list)) for (const id of list) if (typeof id === "string") ids.add(id);
  }
  if (isObject(raw.shares))
    for (const kind of ["public", "private"] as const) {
      const shared = raw.shares[kind];
      if (isObject(shared)) for (const id of Object.keys(shared)) ids.add(id);
    }
  return { file, conversations: [...ids].slice(0, FILE_SHARES_MAX) };
}

/**
 * Downloads a file the person can see. The token goes only to the first host (a redirect is followed by hand, to an allowed https
 * host, without the token), the size is checked on the announced length and again while reading, and a remote file is refused.
 */
export async function downloadFile(
  caller: Caller,
  file: SlackFileRef,
  options: { maxBytes?: number; hosts?: readonly string[]; timeoutMs?: number } = {},
): Promise<DownloadedFile> {
  const maxBytes = options.maxBytes ?? FILE_MAX_BYTES_DEFAULT;
  // The headers and the body are one deadline: a body that never ends is cut like an answer that never comes.
  const timeoutMs = options.timeoutMs ?? 60_000;
  const hosts = options.hosts ?? DEFAULT_FILE_HOSTS;
  if (file.isExternal)
    throw new SlackError({
      kind: "unsupported",
      operation: "files.download",
      hint: "The file lives outside Slack: it is a link, not something to download with the token.",
    });
  if (file.isUnavailable)
    throw new SlackError({
      kind: "not_found",
      operation: "files.download",
      hint: "Slack hides or deleted this file.",
    });
  if (file.size !== null && file.size > maxBytes) throw tooLarge(maxBytes);
  const first = file.urlPrivateDownload ?? file.urlPrivate;
  let target: URL;
  try {
    target = new URL(first ?? "");
  } catch {
    throw new SlackError({
      kind: "unsupported",
      operation: "files.download",
      hint: "The file has no download address.",
    });
  }
  const origin = target.host;
  const token = await caller.userToken();
  for (let hop = 0; hop <= REDIRECTS_MAX; hop++) {
    // Only the default https port and no embedded credentials: a Slack host on another port is not a Slack file server.
    if (
      target.protocol !== "https:" ||
      target.port !== "" ||
      target.username !== "" ||
      target.password !== "" ||
      !isFileHost(target.hostname, hosts)
    )
      throw new SlackError({
        kind: "unsupported",
        operation: "files.download",
        hint: "The file address is not a Slack file host.",
      });
    let response: Response;
    try {
      response = await caller.transport.fetch(
        target.toString(),
        {
          method: "GET",
          redirect: "manual",
          headers: target.host === origin ? { authorization: `Bearer ${token}` } : {},
        },
        timeoutMs,
      );
    } catch (cause) {
      throw new SlackError({
        kind: "unavailable",
        operation: "files.download",
        hint: hintFor("unavailable"),
        cause,
      });
    }
    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.get("location");
      if (!location) break;
      target = new URL(location, target);
      continue;
    }
    if (response.status === 401 || response.status === 403)
      throw new SlackError({
        kind: "forbidden",
        operation: "files.download",
        status: response.status,
        hint: "Slack refused the download: the token needs files:read and access to the file.",
      });
    if (response.status === 404)
      throw new SlackError({
        kind: "not_found",
        operation: "files.download",
        status: 404,
        hint: "No such file.",
      });
    if (!response.ok)
      throw new SlackError({
        kind: "unavailable",
        operation: "files.download",
        status: response.status,
        hint: hintFor("unavailable"),
      });
    const type = response.headers.get("content-type");
    // A sign-in page where a file was expected: the token was not accepted. Never hand it over as the file.
    if (/text\/html/i.test(type ?? "") && !/html/i.test(file.mimeType ?? ""))
      throw new SlackError({
        kind: "forbidden",
        operation: "files.download",
        hint: "Slack answered a web page instead of the file: the token cannot read it.",
      });
    const announced = Number(response.headers.get("content-length"));
    if (Number.isFinite(announced) && announced > maxBytes) throw tooLarge(maxBytes);
    const reader = response.body?.getReader();
    const chunks: Uint8Array[] = [];
    let total = 0;
    const readBody = async () => {
      if (reader)
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          total += value.byteLength;
          if (total > maxBytes) {
            await reader.cancel();
            throw tooLarge(maxBytes);
          }
          chunks.push(value);
        }
    };
    try {
      await within(readBody, timeoutMs, "files.download", "unavailable", runOf.getStore());
    } catch (error) {
      void reader?.cancel().catch(() => undefined);
      throw error;
    }
    const bytes = new Uint8Array(total);
    let offset = 0;
    for (const chunk of chunks) {
      bytes.set(chunk, offset);
      offset += chunk.byteLength;
    }
    return { bytes, mimeType: type ?? file.mimeType, name: file.name };
  }
  throw new SlackError({
    kind: "unsupported",
    operation: "files.download",
    hint: "Too many redirects.",
  });
}

export interface UploadInput {
  filename: string;
  bytes: Uint8Array;
  title?: string;
  /** Share in this conversation. Without it the file stays private to the person. */
  channel?: string;
  threadTs?: string;
  /** A string is escaped; `Mrkdwn` (from `mrkdwn` or `slackText`) is sent as built. */
  comment?: string | Mrkdwn;
}

/**
 * Slack's current flow: reserve an address, send the bytes to it (no token goes there), then complete once. The complete step
 * "can only be called once": when it is ambiguous the result is `unknown_outcome` and nothing repeats it.
 */
export async function uploadFile(
  caller: Caller,
  input: UploadInput,
  options: { maxBytes?: number; hosts?: readonly string[] } = {},
): Promise<{ fileId: string }> {
  const maxBytes = options.maxBytes ?? FILE_MAX_BYTES_DEFAULT;
  if (input.bytes.byteLength === 0 || input.bytes.byteLength > maxBytes)
    throw new SlackDeclarationError(`the file must have between 1 and ${maxBytes} bytes`);
  if (input.threadTs && !input.channel) throw new SlackDeclarationError("threadTs needs a channel");
  if (input.channel) checkId(input.channel, "the channel");
  if (input.threadTs) checkTs(input.threadTs, "threadTs");
  // Reserving an address creates nothing that matters until it is completed: it may be repeated.
  const reserved = await caller.call(
    "files.getUploadURLExternal",
    { filename: input.filename, length: input.bytes.byteLength },
    "read",
  );
  const fileId = typeof reserved.file_id === "string" ? reserved.file_id : null;
  let uploadUrl: URL | null = null;
  try {
    uploadUrl = new URL(typeof reserved.upload_url === "string" ? reserved.upload_url : "");
  } catch {
    uploadUrl = null;
  }
  if (
    !fileId ||
    !uploadUrl ||
    uploadUrl.protocol !== "https:" ||
    uploadUrl.port !== "" ||
    !isFileHost(uploadUrl.hostname, options.hosts ?? DEFAULT_FILE_HOSTS)
  )
    throw new SlackError({
      kind: "unavailable",
      operation: "files.getUploadURLExternal",
      hint: "Slack returned no usable upload address.",
    });
  let response: Response;
  try {
    response = await caller.transport.fetch(
      uploadUrl.toString(),
      {
        method: "POST",
        redirect: "error",
        headers: { "content-type": "application/octet-stream" },
        body: new Blob([new Uint8Array(input.bytes)]),
      },
      120_000,
    );
  } catch (cause) {
    throw new SlackError({
      kind: "unavailable",
      operation: "files.upload",
      hint: "The bytes did not reach Slack; nothing was shared: try again.",
      cause,
    });
  }
  if (!response.ok)
    throw new SlackError({
      kind: "unavailable",
      operation: "files.upload",
      status: response.status,
      hint: "Slack did not take the bytes; nothing was shared: try again.",
    });
  let done;
  try {
    done = await caller.call(
      "files.completeUploadExternal",
      {
        files: [{ id: fileId, ...(input.title ? { title: input.title } : {}) }],
        ...(input.channel ? { channel_id: input.channel } : {}),
        ...(input.threadTs ? { thread_ts: input.threadTs } : {}),
        ...(input.comment ? { initial_comment: wireText(input.comment) } : {}),
      },
      "write",
    );
  } catch (error) {
    // The file exists at Slack under this id and the last step is not confirmed: say which file, so it can be looked for.
    if (isSlackError(error, "unknown_outcome"))
      throw new SlackError({
        kind: "unknown_outcome",
        operation: "files.completeUploadExternal",
        hint: hintFor("unknown_outcome"),
        fileId,
      });
    throw error;
  }
  if (
    !Array.isArray(done.files) ||
    !done.files.some((item) => isObject(item) && item.id === fileId)
  )
    throw new SlackError({
      kind: "unknown_outcome",
      operation: "files.completeUploadExternal",
      hint: hintFor("unknown_outcome"),
      fileId,
    });
  return { fileId };
}
