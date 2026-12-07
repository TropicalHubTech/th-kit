// A minimal, accessible, responsive e-mail layout with inline styles (mail clients drop <style> blocks and custom properties,
// so every rule that matters is inline; the one <style> block only adds the small-screen refinement) and its plain-text twin.
// No product copy and no brand: the caller passes content blocks and a few tokens.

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
    throw new Error(`Not an absolute URL: "${value.slice(0, 60)}". Mail links must be absolute.`);
  }
  if (!["http:", "https:", "mailto:"].includes(url.protocol))
    throw new Error(
      `Unsafe link protocol "${url.protocol}" in a mail. Only http, https and mailto are allowed.`,
    );
  return url.toString();
}

export type MailBlock =
  | { type: "heading"; text: string }
  | { type: "paragraph"; text: string }
  | { type: "button"; label: string; url: string }
  | { type: "list"; items: readonly string[] }
  /** A short value the person copies: a login code, an order number. */
  | { type: "code"; value: string }
  | { type: "divider" }
  /** Small print under the content. */
  | { type: "note"; text: string };

export interface MailTheme {
  /** Page background. */
  background: string;
  /** Card background. */
  surface: string;
  text: string;
  mutedText: string;
  /** Button background and the heading rule. */
  accent: string;
  /** Text on the accent. */
  onAccent: string;
  fontFamily: string;
}

/** Neutral, high-contrast defaults (text on surface above 12:1, button text above 7:1). */
export const DEFAULT_MAIL_THEME: MailTheme = {
  background: "#f4f4f5",
  surface: "#ffffff",
  text: "#18181b",
  mutedText: "#52525b",
  accent: "#1d4ed8",
  onAccent: "#ffffff",
  fontFamily: "-apple-system, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif",
};

export interface MailLayoutInput {
  /** The document title (also read by screen readers). */
  title: string;
  /** Language of the content (`pt-BR`, `en`). Required: it drives hyphenation and screen readers. */
  lang: string;
  /** The grey preview line some clients show next to the subject. */
  preheader?: string;
  /** A small line above the card, such as the sender name. */
  brand?: string;
  blocks: readonly MailBlock[];
  theme?: Partial<MailTheme>;
}

const MAX_WIDTH = 600;

/** Builds the html and its plain-text twin from the same blocks, so the two can never drift apart. */
export function mailLayout(input: MailLayoutInput): { html: string; text: string } {
  if (!input.lang.trim()) throw new Error("mailLayout: lang is required (for example 'en').");
  const theme = { ...DEFAULT_MAIL_THEME, ...input.theme };
  const p = (value: string) => escapeHtml(value);

  const renderBlock = (block: MailBlock, index: number): string => {
    switch (block.type) {
      case "heading":
        return `<h1 style="margin:0 0 16px;font-size:24px;line-height:1.3;color:${theme.text};font-family:${theme.fontFamily};">${p(block.text)}</h1>`;
      case "paragraph":
        return `<p style="margin:0 0 16px;font-size:16px;line-height:1.55;color:${theme.text};font-family:${theme.fontFamily};">${p(block.text)}</p>`;
      case "note":
        return `<p style="margin:16px 0 0;font-size:13px;line-height:1.5;color:${theme.mutedText};font-family:${theme.fontFamily};">${p(block.text)}</p>`;
      case "list":
        return `<ul style="margin:0 0 16px;padding-left:20px;font-size:16px;line-height:1.55;color:${theme.text};font-family:${theme.fontFamily};">${block.items.map((item) => `<li style="margin:0 0 4px;">${p(item)}</li>`).join("")}</ul>`;
      case "code":
        return `<p style="margin:0 0 16px;padding:12px 16px;font-size:28px;letter-spacing:4px;text-align:center;font-family:'SFMono-Regular',Consolas,monospace;color:${theme.text};background:${theme.background};border-radius:6px;">${p(block.value)}</p>`;
      case "divider":
        return `<hr style="border:0;border-top:1px solid ${theme.background};margin:24px 0;">`;
      case "button": {
        const url = escapeHtml(safeUrl(block.url));
        return `<table role="presentation" cellpadding="0" cellspacing="0" style="margin:0 0 16px;" data-block="${index}"><tr><td style="border-radius:6px;background:${theme.accent};"><a href="${url}" style="display:inline-block;padding:14px 24px;min-height:20px;font-size:16px;font-weight:600;line-height:20px;color:${theme.onAccent};text-decoration:none;font-family:${theme.fontFamily};">${p(block.label)}</a></td></tr></table>`;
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
      case "button":
        return `${block.label}: ${safeUrl(block.url)}`;
    }
  };

  const preheader = input.preheader
    ? `<div style="display:none;max-height:0;overflow:hidden;opacity:0;color:transparent;">${p(input.preheader)}</div>`
    : "";
  const brand = input.brand
    ? `<p style="margin:0 0 12px;font-size:14px;color:${theme.mutedText};font-family:${theme.fontFamily};text-align:center;">${p(input.brand)}</p>`
    : "";
  const html = `<!doctype html>
<html lang="${p(input.lang)}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light">
<title>${p(input.title)}</title>
<style>@media only screen and (max-width:${MAX_WIDTH}px){.mail-card{padding:20px !important}.mail-outer{padding:12px !important}}</style>
</head>
<body style="margin:0;padding:0;background:${theme.background};">
${preheader}<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:${theme.background};"><tr><td align="center" class="mail-outer" style="padding:24px;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:${MAX_WIDTH}px;">
<tr><td>${brand}</td></tr>
<tr><td class="mail-card" style="background:${theme.surface};padding:32px;border-radius:8px;">
${input.blocks.map(renderBlock).join("\n")}
</td></tr></table>
</td></tr></table>
</body>
</html>`;
  const text = `${input.blocks.map(textOf).join("\n\n")}\n`;
  return { html, text };
}
