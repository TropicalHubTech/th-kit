export { createHubspot, type HubspotFetch, type HubspotOptions } from "./client.ts";
export {
  HubspotDeclarationError,
  HubspotError,
  isHubspotError,
  type HubspotErrorDetails,
  type HubspotErrorKind,
} from "./errors.ts";
export {
  createFakeHubspot,
  type FakeCall,
  type FakeFailure,
  type FakeHubspot,
  type FakeHubspotOptions,
} from "./fake.ts";
export type {
  Association,
  AssociationType,
  BatchGetResult,
  CreateInput,
  CrmRecord,
  Hubspot,
  ObjectRef,
  PropertiesInput,
  PropertyValue,
  RawRequest,
  ReadOptions,
  SearchFilter,
  SearchPage,
  SearchQuery,
  UpsertInput,
  UpsertResult,
} from "./types.ts";
export {
  addMonths,
  describeEnd,
  endsWithin,
  hasEnded,
  MONITOR_MONTHS,
  PINNED_API_VERSION,
  versionEnd,
  WARN_MONTHS,
  type VersionEnd,
} from "./versions.ts";
export {
  verifyWebhookSignature,
  WEBHOOK_TOLERANCE_MS,
  type WebhookRequest,
  type WebhookVerification,
} from "./webhooks.ts";
