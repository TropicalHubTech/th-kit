// The manifest of an app for this kit, as data: scopes and events follow from the capabilities, so what the app asks for and what
// the kit checks cannot drift. Paste the JSON into "Create app from manifest" (one internal app per workspace).
import { SlackDeclarationError } from "./errors.ts";
import { LIFECYCLE_EVENTS, SLACK_CAPABILITIES, scopesFor, type SlackCapability } from "./scopes.ts";

export interface ManifestOptions {
  /** At most 35 characters. */
  name: string;
  /** At most 140 characters. */
  description?: string;
  capabilities: readonly SlackCapability[];
  /** HTTPS URLs of the OAuth callback. Slack requires HTTPS, with no fragment. */
  redirectUrls: readonly string[];
  /** Socket Mode on (default) or HTTP: with `false` give `requestUrl`. */
  socketMode?: boolean;
  requestUrl?: string;
  /** Rotating tokens: they expire in 12 hours and the kit refreshes them. Cannot be turned off once on. Default false. */
  tokenRotation?: boolean;
}

export interface AppManifest {
  display_information: { name: string; description?: string };
  oauth_config: {
    redirect_urls: string[];
    scopes: { user: string[] };
  };
  settings: {
    event_subscriptions: { request_url?: string; user_events: string[] };
    socket_mode_enabled: boolean;
    token_rotation_enabled: boolean;
    org_deploy_enabled: boolean;
  };
}

export function createAppManifest(options: ManifestOptions): AppManifest {
  if (options.name.length === 0 || options.name.length > 35)
    throw new SlackDeclarationError("the app name has 1 to 35 characters");
  if ((options.description ?? "").length > 140)
    throw new SlackDeclarationError("the app description has at most 140 characters");
  if (
    options.redirectUrls.length === 0 ||
    options.redirectUrls.some((url) => !/^https:\/\/[^#]+$/.test(url))
  )
    throw new SlackDeclarationError("redirectUrls need at least one https URL without a fragment");
  const socketMode = options.socketMode ?? true;
  if (!socketMode && !options.requestUrl?.startsWith("https://"))
    throw new SlackDeclarationError(
      "without Socket Mode give the https requestUrl Slack will call",
    );
  const userEvents = options.capabilities.flatMap((name) => {
    const spec = SLACK_CAPABILITIES[name];
    return [...(spec.userEvent ? [spec.userEvent] : []), ...(spec.accessEvents ?? [])];
  });
  return {
    display_information: {
      name: options.name,
      ...(options.description ? { description: options.description } : {}),
    },
    oauth_config: {
      redirect_urls: [...options.redirectUrls],
      scopes: { user: scopesFor(options.capabilities) },
    },
    settings: {
      // The two lifecycle events are always subscribed: without them a revoked token is only found when it fails. Whether they
      // belong under user events or bot events is not stated in the documentation: check it when importing the manifest.
      event_subscriptions: {
        ...(options.requestUrl ? { request_url: options.requestUrl } : {}),
        user_events: [...new Set([...userEvents, ...LIFECYCLE_EVENTS])],
      },
      socket_mode_enabled: socketMode,
      token_rotation_enabled: options.tokenRotation === true,
      org_deploy_enabled: false,
    },
  };
}
