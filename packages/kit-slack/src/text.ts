// Slack's message text (mrkdwn): writing it safely and reading it back as plain words. Escaping and the `<...>` syntax are those of
// docs.slack.dev "Formatting message text".
import { SlackDeclarationError } from "./errors.ts";

/** Text that is already mrkdwn and must not be escaped again. Build it with `mrkdwn` or the `slackText` helpers. */
export class Mrkdwn {
  readonly raw: string;
  constructor(raw: string) {
    this.raw = raw;
  }
  toString(): string {
    return this.raw;
  }
}

/** Escapes the three characters Slack treats as control characters: `&`, `<` and `>`. Do not escape a whole mrkdwn string. */
export function escapeMrkdwn(text: string): string {
  return text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
}

const decode = (text: string): string =>
  text.replaceAll("&lt;", "<").replaceAll("&gt;", ">").replaceAll("&amp;", "&");

const SLACK_ID = /^[A-Z][A-Z0-9]{1,30}$/;
const need = (id: string, what: string): string => {
  if (!SLACK_ID.test(id)) throw new SlackDeclarationError(`${what} id "${id}" is not a Slack id`);
  return id;
};

/** Pieces of mrkdwn that are safe by construction. */
export const slackText = {
  user: (id: string) => new Mrkdwn(`<@${need(id, "user")}>`),
  channel: (id: string) => new Mrkdwn(`<#${need(id, "channel")}>`),
  userGroup: (id: string) => new Mrkdwn(`<!subteam^${need(id, "user group")}>`),
  here: () => new Mrkdwn("<!here>"),
  link(url: string, label?: string): Mrkdwn {
    if (!/^(https?:\/\/|mailto:)/i.test(url) || /[<>|\s]/.test(url))
      throw new SlackDeclarationError(
        "a link needs an http(s) or mailto URL without spaces, <, > or |",
      );
    return new Mrkdwn(
      label === undefined
        ? `<${escapeMrkdwn(url)}>`
        : `<${escapeMrkdwn(url)}|${escapeMrkdwn(label)}>`,
    );
  },
  bold: (text: string | Mrkdwn) => new Mrkdwn(`*${toRaw(text)}*`),
  italic: (text: string | Mrkdwn) => new Mrkdwn(`_${toRaw(text)}_`),
};

const toRaw = (value: string | Mrkdwn): string =>
  value instanceof Mrkdwn ? value.raw : escapeMrkdwn(value);

/** A tagged template: literals are mrkdwn as written, every interpolated value is escaped unless it is already `Mrkdwn`. */
export function mrkdwn(
  strings: TemplateStringsArray,
  ...values: (string | number | Mrkdwn)[]
): Mrkdwn {
  let raw = strings[0] ?? "";
  values.forEach((value, index) => {
    raw += (typeof value === "number" ? String(value) : toRaw(value)) + (strings[index + 1] ?? "");
  });
  return new Mrkdwn(raw);
}

/** What goes on the wire: a plain string is escaped, `Mrkdwn` is sent as built. */
export const wireText = (text: string | Mrkdwn): string => toRaw(text);

export type TextToken =
  | { type: "text"; text: string }
  | { type: "user"; id: string; label: string | null }
  | { type: "channel"; id: string; label: string | null }
  | { type: "user_group"; id: string; label: string | null }
  | { type: "special"; name: string; label: string | null }
  | { type: "date"; fallback: string }
  | { type: "link"; url: string; label: string | null };

/** Splits received text on its `<...>` tokens, as the documentation describes: `#C` channel, `@U`/`@W` user, `!subteam` group, other `!` special, anything else a URL. */
export function parseSlackText(text: string): TextToken[] {
  const tokens: TextToken[] = [];
  let last = 0;
  for (const match of text.matchAll(/<([^<>]*)>/g)) {
    const start = match.index ?? 0;
    if (start > last) tokens.push({ type: "text", text: decode(text.slice(last, start)) });
    last = start + match[0].length;
    const body = match[1] ?? "";
    const bar = body.indexOf("|");
    const target = bar === -1 ? body : body.slice(0, bar);
    const label = bar === -1 ? null : decode(body.slice(bar + 1));
    if (target.startsWith("#C")) tokens.push({ type: "channel", id: target.slice(1), label });
    else if (target.startsWith("@U") || target.startsWith("@W"))
      tokens.push({ type: "user", id: target.slice(1), label });
    else if (target.startsWith("!subteam^"))
      tokens.push({ type: "user_group", id: target.slice("!subteam^".length), label });
    else if (target.startsWith("!date^")) tokens.push({ type: "date", fallback: label ?? "" });
    else if (target.startsWith("!")) tokens.push({ type: "special", name: target.slice(1), label });
    else tokens.push({ type: "link", url: decode(target), label });
  }
  if (last < text.length) tokens.push({ type: "text", text: decode(text.slice(last)) });
  return tokens;
}

export interface TextLookups {
  /** The display name of a user, or undefined when unknown. */
  user?(id: string): string | undefined;
  channel?(id: string): string | undefined;
}

export interface ResolvedText {
  /** Plain words: mentions as `@name` / `#channel`, links as `label (url)`. */
  text: string;
  userIds: string[];
  channelIds: string[];
  links: { url: string; label: string | null }[];
}

/** Plain text from Slack text, using what is known about the people and channels it mentions. */
export function resolveSlackText(text: string, lookups: TextLookups = {}): ResolvedText {
  const userIds = new Set<string>();
  const channelIds = new Set<string>();
  const links: ResolvedText["links"] = [];
  const parts = parseSlackText(text).map((token) => {
    switch (token.type) {
      case "text":
        return token.text;
      case "user":
        userIds.add(token.id);
        return `@${token.label ?? lookups.user?.(token.id) ?? token.id}`;
      case "channel":
        channelIds.add(token.id);
        return `#${token.label ?? lookups.channel?.(token.id) ?? token.id}`;
      case "user_group":
        return `@${token.label?.replace(/^@/, "") ?? token.id}`;
      case "special":
        return `@${token.label?.replace(/^@/, "") ?? token.name}`;
      case "date":
        return token.fallback;
      case "link":
        links.push({ url: token.url, label: token.label });
        return token.label && token.label !== token.url
          ? `${token.label} (${token.url})`
          : token.url;
    }
  });
  return { text: parts.join(""), userIds: [...userIds], channelIds: [...channelIds], links };
}
