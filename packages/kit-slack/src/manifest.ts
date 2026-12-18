// The manifest of an app for this kit, as data: scopes and events follow from the capabilities, so what the app asks for and what
// the kit checks cannot drift. Paste the JSON into "Create app from manifest" (one internal app per workspace).
import { SlackDeclarationError } from "./errors.ts";
import {
  BOT_SCOPES,
  LIFECYCLE_EVENTS,
  SLACK_CAPABILITIES,
  scopesFor,
  type SlackCapability,
} from "./scopes.ts";

export interface ManifestOptions {
  /** At most 35 characters. */
  name: string;
  /** At most 140 characters. */
  description?: string;
  capabilities: readonly SlackCapability[];
  /** HTTPS URLs of the OAuth callback. Slack requires HTTPS, with no fragment. */
  redirectUrls: readonly string[];
  /** Ask for a bot user that can send (`chat:write`). The bot never reads in this kit. Default false. */
  bot?: boolean;
  /** Socket Mode on (default) or HTTP: with `false` give `requestUrl`. */
  socketMode?: boolean;
  requestUrl?: string;
  /** Rotating tokens: they expire in 12 hours and the kit refreshes them. Cannot be turned off once on. Default false. */
  tokenRotation?: boolean;
}

export interface AppManifest {
  display_information: { name: string; description?: string };
  features?: { bot_user: { display_name: string; always_online: boolean } };
  oauth_config: {
    redirect_urls: string[];
    scopes: { user: string[]; bot?: string[] };
  };
  settings: {
    event_subscriptions?: { request_url?: string; user_events: string[]; bot_events?: string[] };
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
  const userEvents = options.capabilities
    .map((name) => SLACK_CAPABILITIES[name].userEvent)
    .filter((event): event is string => event !== undefined);
  const bot = options.bot === true;
  // Where the two lifecycle events are declared is not stated in the documentation: with a bot they go with the bot events,
  // without one with the user events. Check it when importing the manifest.
  const lifecycle = [...LIFECYCLE_EVENTS];
  return {
    display_information: {
      name: options.name,
      ...(options.description ? { description: options.description } : {}),
    },
    ...(bot
      ? { features: { bot_user: { display_name: options.name, always_online: false } } }
      : {}),
    oauth_config: {
      redirect_urls: [...options.redirectUrls],
      scopes: {
        user: scopesFor(options.capabilities),
        ...(bot ? { bot: [...BOT_SCOPES.send] } : {}),
      },
    },
    settings: {
      ...(userEvents.length > 0 || bot
        ? {
            event_subscriptions: {
              ...(options.requestUrl ? { request_url: options.requestUrl } : {}),
              user_events: [...new Set([...userEvents, ...(bot ? [] : lifecycle)])],
              ...(bot ? { bot_events: lifecycle } : {}),
            },
          }
        : {}),
      socket_mode_enabled: socketMode,
      token_rotation_enabled: options.tokenRotation === true,
      org_deploy_enabled: false,
    },
  };
}
