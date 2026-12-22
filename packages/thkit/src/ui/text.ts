import { homedir } from "node:os";

const WIDE =
  /[\u1100-\u115f\u2e80-\u303e\u3041-\ua4cf\uac00-\ud7a3\uf900-\ufaff\ufe30-\ufe6f\uff00-\uff60\uffe0-\uffe6\u{1f300}-\u{1faff}\u{20000}-\u{3fffd}]/u;
const JOINING = /\p{Mn}|\p{Me}|\p{Cf}/u;
const CONTROL = /\p{Cc}+/gu;

const charWidth = (char: string): number => (JOINING.test(char) ? 0 : WIDE.test(char) ? 2 : 1);

export const cellWidth = (text: string): number =>
  Array.from(text).reduce((width, char) => width + charWidth(char), 0);

/** Text from outside (names, folders, what a program printed), safe to put in a row of cells. */
export const oneLine = (text: string): string => text.replace(CONTROL, " ").trim();

function take(chars: readonly string[], width: number): string {
  let used = 0;
  let taken = "";
  for (const char of chars) {
    used += charWidth(char);
    if (used > width) break;
    taken += char;
  }
  return taken;
}

export function fit(text: string, width: number): string {
  if (cellWidth(text) <= width) return text;
  return width < 1 ? "" : `${take(Array.from(text), width - 1).trimEnd()}…`;
}

/** Keeps the end, which is what tells two folders apart. */
export function fitEnd(text: string, width: number): string {
  if (cellWidth(text) <= width) return text;
  const tail = take(Array.from(text).reverse(), width - 1);
  return width < 1 ? "" : `…${Array.from(tail).reverse().join("")}`;
}

export function wrap(text: string, width: number): string[] {
  const lines: string[] = [];
  let line = "";
  for (const word of text.split(" ")) {
    const longer = line ? `${line} ${word}` : word;
    if (line && cellWidth(longer) > width) {
      lines.push(line);
      line = word;
    } else line = longer;
  }
  return [...lines, line].map((entry) => fit(entry, width));
}

export function homeShort(dir: string): string {
  const home = homedir();
  const isInHome = dir === home || dir.startsWith(`${home}/`) || dir.startsWith(`${home}\\`);
  return oneLine(isInHome ? `~${dir.slice(home.length)}` : dir);
}

export const countKits = (count: number): string => (count === 1 ? "1 kit" : `${count} kits`);

export const listNames = (names: readonly string[]): string =>
  names.length < 2
    ? (names[0] ?? "")
    : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
