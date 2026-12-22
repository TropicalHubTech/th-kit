import type { RGBA } from "@opentui/core";
import { COLOR } from "./theme.ts";

export interface CodePiece {
  text: string;
  color: RGBA;
}

const COLORS: Record<string, RGBA> = {
  string: COLOR.pink,
  comment: COLOR.soft,
  keyword: COLOR.orange,
};

// Strings come first, so that the slashes of an address are not read as a comment.
const PIECES =
  /(?<string>"[^"\n]*"|`[^`]*`)|(?<comment>\/\/[^\n]*)|(?<keyword>\b(?:import|from|export|const|await|async|new|return|true|false)\b)/g;

/** The last space outside brackets that fits, or else the last one that fits. */
function breakBefore(line: string, width: number, start: number): number {
  let depth = 0;
  let outside = -1;
  for (let index = start; index <= width; index++) {
    const char = line[index] ?? "";
    if ("([{".includes(char)) depth++;
    if (")]}".includes(char)) depth--;
    if (char === " " && depth === 0) outside = index;
  }
  return outside === -1 ? line.lastIndexOf(" ", width) : outside;
}

/** Breaks a line that is too long where a formatter would, with the rest one step in. */
function fold(line: string, width: number): string[] {
  if (line.length <= width) return [line];
  const indent = /^ */.exec(line)?.[0] ?? "";
  const cut = breakBefore(line, width, indent.length);
  if (cut <= indent.length) return [line];
  return [line.slice(0, cut), ...fold(`${indent}  ${line.slice(cut + 1)}`, width)];
}

function colorLine(line: string): CodePiece[] {
  const pieces: CodePiece[] = [];
  let end = 0;
  for (const match of line.matchAll(PIECES)) {
    const kind = Object.entries(match.groups ?? {}).find(([, part]) => part !== undefined)?.[0];
    pieces.push({ text: line.slice(end, match.index), color: COLOR.cream });
    pieces.push({ text: match[0], color: COLORS[kind ?? ""] ?? COLOR.cream });
    end = match.index + match[0].length;
  }
  pieces.push({ text: line.slice(end), color: COLOR.cream });
  return pieces.filter((piece) => piece.text.length > 0);
}

export const highlight = (code: string, width: number): CodePiece[][] =>
  code
    .split("\n")
    .flatMap((line) => fold(line, width))
    .map(colorLine);
