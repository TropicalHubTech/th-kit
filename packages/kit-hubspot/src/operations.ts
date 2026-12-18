// Every operation of the contract, declared once: the method and path the client calls, and whether it reads or writes. The
// client decides what it may repeat from the same entry a consumer uses to decide what needs approval, so the two cannot drift.
import type { Hubspot, RawRequest } from "./types.ts";
import { PINNED_API_VERSION } from "./versions.ts";

export interface HubspotOperationSpec {
  method: RawRequest["method"];
  /** Path template on the API host; `{name}` is a parameter. */
  path: string;
  /** `write` changes something in the account (or beyond it): a consumer asks for approval on these. */
  access: "read" | "write";
  /** A write that sends something to a person outside the account, such as a customer. */
  isCustomerFacing?: true;
  /** A write that deletes, archives or unlinks something. */
  isDestructive?: true;
}

type Leaves<T, Prefix extends string = ""> = {
  [K in keyof T & string]: T[K] extends (...args: never[]) => unknown
    ? `${Prefix}${K}`
    : Leaves<T[K], `${Prefix}${K}.`>;
}[keyof T & string];

/** The dotted name of every operation, such as `conversations.messages.send`. `request` is judged call by call. */
export type HubspotOperationName = Exclude<Leaves<Hubspot>, "request">;

const V = PINNED_API_VERSION;
const OBJECTS = `/crm/objects/${V}/{objectType}`;
const ASSOCIATIONS = `/crm/associations/${V}/{fromType}/{toType}`;
const PIPELINES = `/crm/pipelines/${V}/{objectType}`;
const PROPERTIES = `/crm/properties/${V}/{objectType}`;
const CONVERSATIONS = `/conversations/conversations/${V}`;
const THREAD = `${CONVERSATIONS}/threads/{threadId}`;
const FILES = `/files/${V}/files`;

const read = (method: "GET" | "POST", path: string) => ({ method, path, access: "read" }) as const;
const write = (
  method: RawRequest["method"],
  path: string,
  marks: Pick<HubspotOperationSpec, "isCustomerFacing" | "isDestructive"> = {},
) => ({ method, path, access: "write", ...marks }) as const;

const declared = {
  get: read("GET", `${OBJECTS}/{id}`),
  batchGet: read("POST", `${OBJECTS}/batch/read`),
  search: read("POST", `${OBJECTS}/search`),
  searchAll: read("POST", `${OBJECTS}/search`),
  create: write("POST", OBJECTS),
  update: write("PATCH", `${OBJECTS}/{id}`),
  upsert: write("POST", `${OBJECTS}/batch/upsert`),
  archive: write("DELETE", `${OBJECTS}/{id}`, { isDestructive: true }),

  "associations.list": read("GET", `${OBJECTS}/{id}/associations/{toType}`),
  "associations.batchList": read("POST", `${ASSOCIATIONS}/batch/read`),
  "associations.types": read("GET", `${ASSOCIATIONS}/labels`),
  "associations.create": write("PUT", `${OBJECTS}/{id}/associations/{toType}/{toId}`),
  "associations.remove": write("DELETE", `${OBJECTS}/{id}/associations/{toType}/{toId}`, {
    isDestructive: true,
  }),

  "pipelines.list": read("GET", PIPELINES),
  "pipelines.get": read("GET", `${PIPELINES}/{pipelineId}`),
  "pipelines.create": write("POST", PIPELINES),
  "pipelines.update": write("PATCH", `${PIPELINES}/{pipelineId}`),
  "pipelines.stages.create": write("POST", `${PIPELINES}/{pipelineId}/stages`),
  "pipelines.stages.update": write("PATCH", `${PIPELINES}/{pipelineId}/stages/{stageId}`),

  "properties.list": read("GET", PROPERTIES),
  "properties.get": read("GET", `${PROPERTIES}/{name}`),
  "properties.create": write("POST", PROPERTIES),

  "owners.list": read("GET", `/crm/owners/${V}`),
  "owners.listAll": read("GET", `/crm/owners/${V}`),

  "account.get": read("GET", `/account-info/${V}/details`),

  "conversations.inboxes.list": read("GET", `${CONVERSATIONS}/inboxes`),
  "conversations.inboxes.get": read("GET", `${CONVERSATIONS}/inboxes/{inboxId}`),
  "conversations.channels.list": read("GET", `${CONVERSATIONS}/channels`),
  "conversations.channels.get": read("GET", `${CONVERSATIONS}/channels/{channelId}`),
  "conversations.channelAccounts.list": read("GET", `${CONVERSATIONS}/channel-accounts`),
  "conversations.channelAccounts.get": read(
    "GET",
    `${CONVERSATIONS}/channel-accounts/{channelAccountId}`,
  ),
  "conversations.actors.get": read("GET", `${CONVERSATIONS}/actors/{actorId}`),
  "conversations.actors.batchGet": read("POST", `${CONVERSATIONS}/actors/batch/read`),
  "conversations.threads.list": read("GET", `${CONVERSATIONS}/threads`),
  "conversations.threads.listAll": read("GET", `${CONVERSATIONS}/threads`),
  "conversations.threads.get": read("GET", THREAD),
  "conversations.threads.update": write("PATCH", THREAD),
  "conversations.threads.archive": write("DELETE", THREAD, { isDestructive: true }),
  "conversations.threads.assign": write("PUT", `${THREAD}/assignee`),
  "conversations.threads.unassign": write("DELETE", `${THREAD}/assignee`),
  "conversations.messages.list": read("GET", `${THREAD}/messages`),
  "conversations.messages.listAll": read("GET", `${THREAD}/messages`),
  "conversations.messages.get": read("GET", `${THREAD}/messages/{messageId}`),
  "conversations.messages.originalContent": read(
    "GET",
    `${THREAD}/messages/{messageId}/original-content`,
  ),
  "conversations.messages.send": write("POST", `${THREAD}/messages`, { isCustomerFacing: true }),
  "conversations.messages.comment": write("POST", `${THREAD}/messages`),

  "files.get": read("GET", `${FILES}/{fileId}`),
  "files.search": read("GET", `${FILES}/search`),
  "files.signedUrl": read("GET", `${FILES}/{fileId}/signed-url`),
  "files.download": read("GET", `${FILES}/{fileId}/signed-url`),
  // The signed address is the whole path: it is read from the file host, never sent to the API host, and it carries no token.
  "files.readSigned": read("GET", "{signedUrl}"),
  "files.upload": write("POST", FILES),
} satisfies Record<HubspotOperationName, HubspotOperationSpec>;

export const HUBSPOT_OPERATIONS: Readonly<Record<HubspotOperationName, HubspotOperationSpec>> =
  declared;

/** Whether a `request` call reads or writes, judged as the client judges it: GET, or a call marked `read`. */
export function requestAccess(
  request: Pick<RawRequest, "method" | "read">,
): HubspotOperationSpec["access"] {
  return request.method === "GET" || request.read === true ? "read" : "write";
}
