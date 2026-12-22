// An accessible, responsive e-mail layout with inline styles (mail clients drop <style> blocks and custom properties, so every
// rule that matters is inline; the one <style> block only adds the small-screen refinement and the dark colors) and its
// plain-text twin. No product copy and no brand: the caller passes content blocks and a theme (colors, fonts, logo, radius).

export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/** Only http(s) and mailto links are allowed in a mail; anything else (javascript:, data:) throws. */
export function safeUrl(value: string): string {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    // Only how it starts: the rest of a link often carries a token, and this message is stored with the failed job.
    const start = (/^[^/?#]*\/?/.exec(value)?.[0] ?? "").slice(0, 40);
    throw new Error(
      `Not an absolute URL (it starts with "${start}"). Mail links must be absolute: check the public address of your app.`,
    );
  }
  if (!["http:", "https:", "mailto:"].includes(url.protocol))
    throw new Error(
      `Unsafe link protocol "${url.protocol}" in a mail. Only http, https and mailto are allowed.`,
    );
  return url.toString();
}

/** A link shown as text (an item's action, a footer link). */
export interface MailLink {
  label: string;
  url: string;
}

/** One row of an `items` block: a task, a notification, an order line. */
export interface MailItem {
  title: string;
  /** A small line under the title: a date, a place, who did it. */
  meta?: string;
  /** Quoted text under the title: an excerpt of a comment. */
  quote?: string;
  /** A text link under it. Keep the one button of the mail for the main action. */
  link?: MailLink;
}

export type MailBlock =
  /** Level 1 by default; use 2 for the sections under a `hero` or a first heading. */
  | { type: "heading"; text: string; level?: 1 | 2 }
  | { type: "paragraph"; text: string }
  /** `fallbackText` prints a small line with the link written out, for whoever cannot use the button. */
  | { type: "button"; label: string; url: string; fallbackText?: string }
  | { type: "list"; items: readonly string[] }
  /** A short value the person copies: a login code, an order number. */
  | { type: "code"; value: string }
  | { type: "divider" }
  /** Small print under the content. */
  | { type: "note"; text: string }
  /** Rows separated by hairlines. */
  | { type: "items"; items: readonly MailItem[] };

/** The colors a dark mode may replace. */
export interface MailColors {
  /** Page background. */
  background: string;
  /** Card background. */
  surface: string;
  text: string;
  mutedText: string;
  /** Button background (and its solid fallback when `accentGradient` is set). */
  accent: string;
  /** Text on the accent. */
  onAccent: string;
  /** Headings. Default: `text`. */
  headingText: string;
  /** Text links. Must reach 4.5:1 on `surface`. Default: `accent`. */
  link: string;
  /** Hairlines: divider, item rows, quote rule, code border. Default: `background`. */
  line: string;
  /** Default: `background`. */
  codeBackground: string;
  /** Default: `text`. */
  codeText: string;
  /** The band at the top of the card that holds the logo and the hero. Unset: logo and hero sit on the page background. */
  headerBackground: string;
  /** Hero title. Default: `pageText`. */
  headerText: string;
  /** Hero text. Default: `pageMutedText`. */
  headerMutedText: string;
  /** Text right on the page background, outside the card. Default: `text`. */
  pageText: string;
  /** Brand line and footer. Default: `mutedText`. */
  pageMutedText: string;
}

export interface MailTheme extends MailColors {
  fontFamily: string;
  /** Hero and headings. Default: `fontFamily`. Always end the stack in a family every client has (Georgia, serif). */
  headingFontFamily: string;
  /** Default: a monospace stack. */
  codeFontFamily: string;
  /** Card corners, in px. */
  radius: number;
  /** Button and code corners, in px. */
  buttonRadius: number;
  /** A CSS gradient painted over `accent` on the button. Clients that cannot draw it (Outlook) show `accent`. */
  accentGradient?: string;
  /** Stylesheets of web fonts (http or https), linked as a bonus: Gmail and Outlook ignore them, so the stacks need fallbacks. */
  fontStylesheets?: readonly string[];
  /** Colors for clients that honor `prefers-color-scheme` (Apple Mail, iOS Mail, Outlook.com). Without it the mail declares light only. */
  dark?: Partial<MailColors>;
}

/** Neutral, high-contrast defaults (text on surface above 12:1, button text above 7:1). */
export const DEFAULT_MAIL_THEME: MailTheme = {
  background: "#f4f4f5",
  surface: "#ffffff",
  text: "#18181b",
  mutedText: "#52525b",
  accent: "#1d4ed8",
  onAccent: "#ffffff",
  headingText: "#18181b",
  link: "#1d4ed8",
  line: "#f4f4f5",
  codeBackground: "#f4f4f5",
  codeText: "#18181b",
  headerBackground: "",
  headerText: "#18181b",
  headerMutedText: "#52525b",
  pageText: "#18181b",
  pageMutedText: "#52525b",
  fontFamily: "-apple-system, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif",
  headingFontFamily: "-apple-system, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif",
  codeFontFamily: "'SFMono-Regular', Consolas, monospace",
  radius: 8,
  buttonRadius: 6,
};

/** The brand as an image. A PNG or JPG at an absolute public address: mail clients block SVG. */
export interface MailLogo {
  src: string;
  /** Required: shown when images are blocked and read by screen readers. Usually the brand name. */
  alt: string;
  /** Displayed size in CSS px (export the file at 2x or 3x for sharp screens). */
  width: number;
  height: number;
  /** The version for a dark background, used where the dark colors apply. */
  darkSrc?: string;
  href?: string;
}

/** The opening of the mail, in the header band (or on the page) under the logo: the title in the heading font and a line. */
export interface MailHero {
  title: string;
  text?: string;
}

export interface MailFooter {
  lines?: readonly string[];
  links?: readonly MailLink[];
}

export interface MailLayoutInput {
  /** The document title (also read by screen readers). */
  title: string;
  /** Language of the content (`pt-BR`, `en`). Required: it drives hyphenation and screen readers. */
  lang: string;
  /** The grey preview line some clients show next to the subject. */
  preheader?: string;
  /** A small line above the card, such as the sender name. Ignored when there is a `logo`. */
  brand?: string;
  logo?: MailLogo;
  hero?: MailHero;
  blocks: readonly MailBlock[];
  /** Small print under the card. */
  footer?: MailFooter;
  /** Read and checked once per object: declare it once per app, and pass a new object to change it. */
  theme?: Partial<MailTheme>;
}

const MAX_WIDTH = 600;
const PAD = 32;

/** Theme values go into style attributes and a <style> block: anything that could close them is refused. */
function cssValue(name: string, value: string): string {
  if (/["<>{};\\\n\r]/.test(value))
    throw new Error(
      `mailLayout: theme.${name} has a character that is not allowed in a style (" < > { } ; \\ or a line break).`,
    );
  return value;
}

const COLOR_KEYS = [
  "background",
  "surface",
  "text",
  "mutedText",
  "accent",
  "onAccent",
  "headingText",
  "link",
  "line",
  "codeBackground",
  "codeText",
  "headerBackground",
  "headerText",
  "headerMutedText",
  "pageText",
  "pageMutedText",
] as const satisfies readonly (keyof MailColors)[];

// A role the caller did not set follows the role it derives from, so `{ accent }` alone also recolors the links.
const DERIVED: Partial<Record<keyof MailColors, keyof MailColors>> = {
  headingText: "text",
  link: "accent",
  line: "background",
  codeBackground: "background",
  codeText: "text",
  pageText: "text",
  pageMutedText: "mutedText",
  headerText: "pageText",
  headerMutedText: "pageMutedText",
};

function mergeColors(given: Partial<MailColors>, from: MailColors): MailColors {
  const set = (key: keyof MailColors): string | undefined => {
    const source = DERIVED[key];
    return given[key] ?? (source ? set(source) : undefined);
  };
  const merged = {} as MailColors;
  for (const key of COLOR_KEYS) merged[key] = set(key) ?? from[key];
  return merged;
}

// An app passes the same theme object to every mail: it is resolved and checked once per object.
const resolved = new WeakMap<Partial<MailTheme>, MailTheme>();
const NO_THEME: Partial<MailTheme> = {};

function themeOf(partial: Partial<MailTheme> = NO_THEME): MailTheme {
  let theme = resolved.get(partial);
  if (!theme) resolved.set(partial, (theme = resolveTheme(partial)));
  return theme;
}

function resolveTheme(partial: Partial<MailTheme>): MailTheme {
  const theme: MailTheme = {
    ...DEFAULT_MAIL_THEME,
    ...partial,
    ...mergeColors(partial, DEFAULT_MAIL_THEME),
    headingFontFamily:
      partial.headingFontFamily ?? partial.fontFamily ?? DEFAULT_MAIL_THEME.headingFontFamily,
  };
  for (const [key, value] of Object.entries(theme))
    if (typeof value === "string") cssValue(key, value);
  for (const key of ["radius", "buttonRadius"] as const)
    if (!Number.isFinite(theme[key]) || theme[key] < 0)
      throw new Error(`mailLayout: theme.${key} must be a number of px, 0 or more.`);
  if (partial.dark) {
    const dark = mergeColors(partial.dark, theme);
    for (const [key, value] of Object.entries(dark)) cssValue(`dark.${key}`, value);
    theme.dark = dark;
  }
  return theme;
}

/** Http(s) only: an image is never a mailto. */
function imageUrl(value: string): string {
  const url = safeUrl(value);
  if (url.startsWith("mailto:")) throw new Error("mailLayout: an image needs an http(s) address.");
  return escapeHtml(url);
}

// Role classes: the dark colors replace these, and nothing else reads them.
const DARK_RULES: [
  className: string,
  property: "color" | "background-color" | "border-color",
  key: keyof MailColors,
][] = [
  ["mb", "background-color", "background"],
  ["ms", "background-color", "surface"],
  ["mt", "color", "text"],
  ["mm", "color", "mutedText"],
  ["mh", "color", "headingText"],
  ["ml", "color", "link"],
  ["mr", "border-color", "line"],
  ["mc", "background-color", "codeBackground"],
  ["mc", "color", "codeText"],
  ["mx", "background-color", "headerBackground"],
  ["mxt", "color", "headerText"],
  ["mxm", "color", "headerMutedText"],
  ["mpt", "color", "pageText"],
  ["mpm", "color", "pageMutedText"],
];

/** Builds the html and its plain-text twin from the same blocks, so the two can never drift apart. */
export function mailLayout(input: MailLayoutInput): { html: string; text: string } {
  if (!input.lang.trim()) throw new Error("mailLayout: lang is required (for example 'en').");
  const theme = themeOf(input.theme);
  const p = (value: string) => escapeHtml(value);
  const href = (value: string) => escapeHtml(safeUrl(value));
  const font = `font-family:${theme.fontFamily};`;
  const headingFont = `font-family:${theme.headingFontFamily};`;
  const wrap = "overflow-wrap:anywhere;word-break:break-word;";
  const logo = input.logo;
  if (logo) {
    if (!logo.alt?.trim())
      throw new Error(
        "mailLayout: logo.alt is required. Write the brand name: it shows when images are blocked.",
      );
    if (![logo.width, logo.height].every((size) => Number.isInteger(size) && size > 0))
      throw new Error("mailLayout: logo.width and logo.height must be whole px above 0.");
  }

  const textLink = (link: MailLink, className: string, color: string) =>
    `<a href="${href(link.url)}" class="${className}" style="color:${color};text-decoration:underline;${wrap}">${p(link.label)}</a>`;

  const renderBlock = (block: MailBlock, index: number): string => {
    switch (block.type) {
      case "heading":
        return block.level === 2
          ? `<h2 class="mh" style="margin:${index === 0 ? 0 : 24}px 0 12px;font-size:20px;line-height:1.3;font-weight:400;color:${theme.headingText};${headingFont}">${p(block.text)}</h2>`
          : `<h1 class="mh" style="margin:0 0 16px;font-size:24px;line-height:1.3;color:${theme.headingText};${headingFont}">${p(block.text)}</h1>`;
      case "paragraph":
        return `<p class="mt" style="margin:0 0 16px;font-size:16px;line-height:1.55;color:${theme.text};${font}${wrap}">${p(block.text)}</p>`;
      case "note":
        return `<p class="mm" style="margin:16px 0 0;font-size:13px;line-height:1.5;color:${theme.mutedText};${font}">${p(block.text)}</p>`;
      case "list":
        return `<ul class="mt" style="margin:0 0 16px;padding-left:20px;font-size:16px;line-height:1.55;color:${theme.text};${font}">${block.items.map((item) => `<li style="margin:0 0 4px;">${p(item)}</li>`).join("")}</ul>`;
      case "code":
        return `<p class="mc mr" style="margin:0 0 16px;padding:12px 16px;font-size:28px;letter-spacing:4px;text-align:center;font-family:${theme.codeFontFamily};color:${theme.codeText};background:${theme.codeBackground};${theme.line === theme.codeBackground ? "" : `border:1px solid ${theme.line};`}border-radius:${theme.buttonRadius}px;${wrap}">${p(block.value)}</p>`;
      case "divider":
        return `<hr class="mr" style="border:0;border-top:1px solid ${theme.line};margin:24px 0;">`;
      case "items":
        return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:0 0 24px;border-collapse:collapse;">${block.items
          .map(
            (item, row) =>
              `<tr><td class="mr" style="padding:${row === 0 ? 0 : 14}px 0 ${row === block.items.length - 1 ? 0 : 14}px;${row > 0 ? `border-top:1px solid ${theme.line};` : ""}${font}${wrap}"><p class="mh" style="margin:0;font-size:16px;line-height:1.45;font-weight:600;color:${theme.headingText};">${p(item.title)}</p>${
                item.meta
                  ? `<p class="mm" style="margin:4px 0 0;font-size:14px;line-height:1.45;color:${theme.mutedText};">${p(item.meta)}</p>`
                  : ""
              }${
                item.quote
                  ? `<p class="mt mr" style="margin:8px 0 0;padding:2px 0 2px 12px;border-left:3px solid ${theme.line};font-size:15px;line-height:1.5;color:${theme.text};">${p(item.quote)}</p>`
                  : ""
              }${
                item.link
                  ? `<p style="margin:8px 0 0;font-size:15px;line-height:1.45;font-weight:600;">${textLink(item.link, "ml", theme.link)}</p>`
                  : ""
              }</td></tr>`,
          )
          .join("")}</table>`;
      case "button": {
        const url = href(block.url);
        // The solid accent is the cell's bgcolor and background-color; the gradient is only a background-image over it.
        const paint = theme.accentGradient
          ? `background-color:${theme.accent};background-image:${theme.accentGradient};`
          : `background:${theme.accent};`;
        const fallback = block.fallbackText
          ? `<p class="mm" style="margin:0 0 16px;font-size:13px;line-height:1.5;color:${theme.mutedText};${font}${wrap}">${p(block.fallbackText)}<br><a href="${url}" class="ml" style="color:${theme.link};">${p(safeUrl(block.url))}</a></p>`
          : "";
        return `<table role="presentation" cellpadding="0" cellspacing="0" style="margin:0 0 16px;"><tr><td class="mbtn" bgcolor="${theme.accent}" style="border-radius:${theme.buttonRadius}px;${paint}"><a href="${url}" style="display:inline-block;padding:14px 24px;min-height:20px;font-size:16px;font-weight:600;line-height:20px;color:${theme.onAccent};text-decoration:none;border-radius:${theme.buttonRadius}px;${font}">${p(block.label)}</a></td></tr></table>${fallback}`;
      }
    }
  };

  const textOf = (block: MailBlock): string => {
    switch (block.type) {
      case "heading":
        return block.text.toUpperCase();
      case "paragraph":
      case "note":
        return block.text;
      case "list":
        return block.items.map((item) => `- ${item}`).join("\n");
      case "code":
        return block.value;
      case "divider":
        return "----";
      case "items":
        return block.items
          .map((item) =>
            [
              `- ${item.title}`,
              item.meta && `  ${item.meta}`,
              item.quote && `  "${item.quote}"`,
              item.link && `  ${item.link.label}: ${safeUrl(item.link.url)}`,
            ]
              .filter(Boolean)
              .join("\n"),
          )
          .join("\n");
      case "button":
        return `${block.label}: ${safeUrl(block.url)}`;
    }
  };

  const hasBand = Boolean(theme.headerBackground);
  const heroColors = hasBand
    ? { title: ["mxt", theme.headerText], text: ["mxm", theme.headerMutedText] }
    : { title: ["mpt", theme.pageText], text: ["mpm", theme.pageMutedText] };
  const logoImage = (src: string, className: string, hidden: boolean) =>
    `<img src="${imageUrl(src)}" alt="${p(logo!.alt)}" width="${logo!.width}" height="${logo!.height}" class="${className}" style="display:${hidden ? "none" : "block"};width:${logo!.width}px;height:${logo!.height}px;border:0;outline:none;text-decoration:none;color:${hasBand ? theme.headerText : theme.pageText};font-size:16px;${font}">`;
  const logoHtml = logo
    ? (() => {
        const images =
          logoImage(logo.src, "mlogo", false) +
          (logo.darkSrc && theme.dark
            ? `<!--[if !mso]><!-->${logoImage(logo.darkSrc, "mlogo-dark", true)}<!--<![endif]-->`
            : "");
        return logo.href ? `<a href="${href(logo.href)}">${images}</a>` : images;
      })()
    : "";
  const heroHtml = input.hero
    ? `<h1 class="${heroColors.title[0]} mhero" style="margin:${logo ? 28 : 0}px 0 0;font-size:30px;line-height:1.2;font-weight:400;color:${heroColors.title[1]};${headingFont}${wrap}">${p(input.hero.title)}</h1>${
        input.hero.text
          ? `<p class="${heroColors.text[0]}" style="margin:12px 0 0;font-size:16px;line-height:1.55;color:${heroColors.text[1]};${font}">${p(input.hero.text)}</p>`
          : ""
      }`
    : "";
  const top = logoHtml + heroHtml;
  const brandRow =
    input.brand && !logo
      ? `<tr><td><p class="mpm" style="margin:0 0 12px;font-size:14px;color:${theme.pageMutedText};${font}text-align:center;">${p(input.brand)}</p></td></tr>`
      : "";
  const topRow = !top
    ? ""
    : hasBand
      ? `<tr><td class="mx mpad" bgcolor="${theme.headerBackground}" style="background:${theme.headerBackground};padding:${PAD}px;border-radius:${theme.radius}px ${theme.radius}px 0 0;">${top}</td></tr>`
      : `<tr><td class="mpad-x" style="padding:0 ${PAD}px ${PAD - 8}px;">${top}</td></tr>`;
  const cardRadius =
    hasBand && top ? `0 0 ${theme.radius}px ${theme.radius}px` : `${theme.radius}px`;

  const footer = input.footer;
  const footerHtml =
    footer && (footer.lines?.length || footer.links?.length)
      ? `<tr><td class="mpad-x" style="padding:24px ${PAD}px 0;">${(footer.lines ?? [])
          .map(
            (line) =>
              `<p class="mpm" style="margin:0 0 6px;font-size:13px;line-height:1.5;color:${theme.pageMutedText};${font}${wrap}">${p(line)}</p>`,
          )
          .join("")}${
          footer.links?.length
            ? `<p style="margin:0;font-size:13px;line-height:1.5;${font}">${footer.links
                .map((link) => textLink(link, "mpm", theme.pageMutedText))
                .join("&nbsp;&nbsp;&nbsp;")}</p>`
            : ""
        }</td></tr>`
      : "";

  const darkCss = theme.dark
    ? (() => {
        const dark = theme.dark as MailColors;
        // Only what changes from the light colors.
        const changed = DARK_RULES.filter(([, , key]) => dark[key] && dark[key] !== theme[key]);
        const rules = changed
          .map(([className, property, key]) => `.${className}{${property}:${dark[key]} !important}`)
          .join("");
        const button = `.mbtn{background-color:${dark.accent} !important}`;
        const logoSwap = ".mlogo{display:none !important}.mlogo-dark{display:block !important}";
        // Outlook.com marks the elements it recolors with data-ogsc / data-ogsb: put the theme's own dark colors back.
        const outlook = changed
          .map(
            ([className, property, key]) =>
              `[data-ogs${property === "color" ? "c" : "b"}] .${className}{${property}:${dark[key]} !important}`,
          )
          .join("");
        return `@media (prefers-color-scheme:dark){${rules}${dark.accent === theme.accent ? "" : button}${logo?.darkSrc ? logoSwap : ""}}${outlook}`;
      })()
    : "";
  const fonts = (theme.fontStylesheets ?? [])
    .map((url) => `<link rel="stylesheet" href="${href(url)}">`)
    .join("");

  const preheader = input.preheader
    ? `<div style="display:none;max-height:0;overflow:hidden;opacity:0;color:transparent;">${p(input.preheader)}</div>`
    : "";
  const scheme = theme.dark ? "light dark" : "light";
  const html = `<!doctype html>
<html lang="${p(input.lang)}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="${scheme}">
<meta name="supported-color-schemes" content="${scheme}">
<title>${p(input.title)}</title>
${fonts ? `<!--[if !mso]><!-->${fonts}<!--<![endif]-->\n` : ""}<style>:root{color-scheme:${scheme}}@media only screen and (max-width:${MAX_WIDTH}px){.mail-card,.mpad{padding:20px !important}.mpad-x{padding-left:20px !important;padding-right:20px !important}.mail-outer{padding:12px !important}.mhero{font-size:26px !important}}${darkCss}</style>
</head>
<body class="mb" style="margin:0;padding:0;background:${theme.background};">
${preheader}<table role="presentation" width="100%" cellpadding="0" cellspacing="0" class="mb" bgcolor="${theme.background}" style="background:${theme.background};"><tr><td align="center" class="mail-outer" style="padding:24px;">
<!--[if mso]><table role="presentation" width="${MAX_WIDTH}" cellpadding="0" cellspacing="0"><tr><td><![endif]-->
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:${MAX_WIDTH}px;">
${brandRow}${topRow}
<tr><td class="mail-card ms" bgcolor="${theme.surface}" style="background:${theme.surface};padding:${PAD}px;border-radius:${cardRadius};">
${input.blocks.map(renderBlock).join("\n")}
</td></tr>${footerHtml}</table>
<!--[if mso]></td></tr></table><![endif]-->
</td></tr></table>
</body>
</html>`;
  const textParts = [
    ...(input.hero
      ? [input.hero.title.toUpperCase(), ...(input.hero.text ? [input.hero.text] : [])]
      : []),
    ...input.blocks.map(textOf),
    ...(footer
      ? [
          [
            ...(footer.lines ?? []),
            ...(footer.links ?? []).map((link) => `${link.label}: ${safeUrl(link.url)}`),
          ].join("\n"),
        ].filter(Boolean)
      : []),
  ];
  const text = `${textParts.join("\n\n")}\n`;
  return { html, text };
}
