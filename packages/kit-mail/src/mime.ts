// Builds an RFC 5322 message (multipart/alternative text + html, optional attachments) for the SMTP dev forwarder.
import { recipientsOf, type MailMessage } from "./types.ts";

function base64Lines(data: Uint8Array | string): string {
  return Buffer.from(data)
    .toString("base64")
    .replace(/(.{76})/g, "$1\r\n");
}

/** Header values with non-ASCII text use RFC 2047 encoded words. */
function encodeWord(value: string): string {
  return /^[\x20-\x7e]*$/.test(value)
    ? value
    : `=?UTF-8?B?${Buffer.from(value).toString("base64")}?=`;
}

/** `"Name <a@b>"` keeps the address bare and encodes only the display name. */
function encodeAddress(address: string): string {
  const match = /^(.*)<([^>]+)>\s*$/.exec(address);
  if (!match) return address;
  const display = (match[1] ?? "").trim().replace(/^"|"$/g, "");
  return display ? `${encodeWord(display)} <${match[2]}>` : `<${match[2]}>`;
}

const noBreaks = (value: string): string => value.replace(/[\r\n]+/g, " ");

export function buildMimeMessage(
  message: MailMessage,
  messageId: string,
  now = new Date(),
): string {
  const alternative = `alt_${crypto.randomUUID()}`;
  const mixed = `mix_${crypto.randomUUID()}`;
  const hasAttachments = (message.attachments?.length ?? 0) > 0;
  const headers = [
    `From: ${encodeAddress(noBreaks(message.from))}`,
    `To: ${recipientsOf(message).map(noBreaks).join(", ")}`,
    `Subject: ${encodeWord(noBreaks(message.subject))}`,
    `Date: ${now.toUTCString()}`,
    `Message-ID: <${messageId}>`,
    "MIME-Version: 1.0",
    ...(message.replyTo ? [`Reply-To: ${noBreaks(message.replyTo)}`] : []),
    ...Object.entries(message.headers ?? {}).map(
      ([name, value]) => `${noBreaks(name)}: ${noBreaks(value)}`,
    ),
    `Content-Type: ${hasAttachments ? `multipart/mixed; boundary="${mixed}"` : `multipart/alternative; boundary="${alternative}"`}`,
  ];
  const alternativeBody = [
    `--${alternative}`,
    'Content-Type: text/plain; charset="utf-8"',
    "Content-Transfer-Encoding: base64",
    "",
    base64Lines(message.text),
    `--${alternative}`,
    'Content-Type: text/html; charset="utf-8"',
    "Content-Transfer-Encoding: base64",
    "",
    base64Lines(message.html),
    `--${alternative}--`,
  ].join("\r\n");
  const body = hasAttachments
    ? [
        `--${mixed}`,
        `Content-Type: multipart/alternative; boundary="${alternative}"`,
        "",
        alternativeBody,
        ...(message.attachments ?? []).flatMap((file) => [
          `--${mixed}`,
          `Content-Type: ${file.contentType}; name="${noBreaks(file.filename)}"`,
          "Content-Transfer-Encoding: base64",
          `Content-Disposition: attachment; filename="${noBreaks(file.filename)}"`,
          "",
          base64Lines(file.content),
        ]),
        `--${mixed}--`,
      ].join("\r\n")
    : alternativeBody;
  return `${headers.join("\r\n")}\r\n\r\n${body}\r\n`;
}
