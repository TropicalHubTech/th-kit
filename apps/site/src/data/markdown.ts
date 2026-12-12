import { existsSync, statSync } from "node:fs";
import { join } from "node:path";
import { Marked, type Token, type Tokens } from "marked";
import { SiteDataError } from "./source.ts";

export interface LinkContext {
  root: string;
  /** Folder of the Markdown file, relative to the repository root. */
  folder: string;
  repositoryUrl: string;
  branch: string;
}

export interface Section {
  title: string;
  tokens: Token[];
}

export const lex = (markdown: string): Token[] => new Marked().lexer(markdown);

/** The level-two sections of a document. */
export function sectionsOf(markdown: string): Section[] {
  const sections: Section[] = [];
  for (const token of lex(markdown)) {
    if (token.type === "heading" && token["depth"] === 2)
      sections.push({ title: (token as Tokens.Heading).text, tokens: [] });
    else sections.at(-1)?.tokens.push(token);
  }
  return sections;
}

export function firstCode(sections: Section[], title: RegExp): Tokens.Code | undefined {
  return sections
    .filter((section) => title.test(section.title))
    .flatMap((section) => section.tokens)
    .find((token): token is Tokens.Code => token.type === "code");
}

/** Drops the centered title and badge block, or the `#` title: the page renders its own header. */
export function withoutTitle(markdown: string): string {
  return markdown
    .replace(/^\s*<div align="center">[\s\S]*?<\/div>\s*(?:---\s*)?/, "")
    .replace(/^\s*# .*\n/, "");
}

function githubUrl(href: string, context: LinkContext, isImage: boolean): string {
  if (/^(?:[a-z][a-z\d+.-]*:|\/\/|#)/i.test(href)) return href;
  const target = new URL(href, `https://repository.invalid/${context.folder}/`);
  const path = decodeURIComponent(target.pathname).replace(/^\/|\/$/g, "");
  const file = join(context.root, path);
  if (!existsSync(file))
    throw new SiteDataError(
      `${context.folder}: the link "${href}" points to nothing. Fix it in the Markdown file.`,
    );
  const kind = isImage ? "raw" : statSync(file).isDirectory() ? "tree" : "blob";
  return `${context.repositoryUrl}/${kind}/${context.branch}/${path}${target.hash}`;
}

const headingId = (text: string): string =>
  text
    .toLowerCase()
    .replace(/[^\p{L}\p{N} _-]/gu, "")
    .replaceAll(" ", "-");

/** Renders Markdown with relative links pointing to GitHub and GitHub-style heading anchors. */
export function renderMarkdown(markdown: string, context: LinkContext, inline = false): string {
  const used = new Map<string, number>();
  const marked = new Marked({
    walkTokens(token) {
      if (token.type === "link" || token.type === "image")
        token["href"] = githubUrl(token["href"] as string, context, token.type === "image");
      if (token.type === "html")
        token["text"] = (token["text"] as string).replace(
          /\b(href|src)="([^"]*)"/g,
          (_, attribute: string, href: string) =>
            `${attribute}="${githubUrl(href, context, attribute === "src")}"`,
        );
    },
    renderer: {
      heading({ tokens, depth, text }) {
        const base = headingId(text);
        const seen = used.get(base) ?? 0;
        used.set(base, seen + 1);
        const id = seen === 0 ? base : `${base}-${seen}`;
        return `<h${depth} id="${id}">${this.parser.parseInline(tokens)}</h${depth}>\n`;
      },
    },
  });
  return (inline ? marked.parseInline(markdown) : marked.parse(markdown)) as string;
}
