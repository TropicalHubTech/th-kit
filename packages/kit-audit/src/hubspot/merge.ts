/**
 * The server writes its lines in a sibling session `<id>-srv` (own numbering).
 * For reading, the two are woven by clock into one timeline, each line marked
 * with its origin.
 */
import { CLIENT_ORIGIN_MARK, SERVER_ORIGIN_MARK, dateOfMark } from "./line.ts";
import type { AuditLog, AuditSession } from "./model.ts";

/** Suffix of the id of the sibling session where the server writes its own lines. */
export const SERVER_SESSION_SUFFIX = "-srv";

type Entry = { key: string; order: number; lines: string[]; mark: string };

/** `dd/MM/yyyy` to `yyyyMMdd`, sortable. */
function sortableDate(label: string): string {
  const [day = "", month = "", year = ""] = label.split("/");
  return `${year}${month}${day}`;
}

function entriesOf(session: AuditSession, mark: string, order: number) {
  const entries: Entry[] = [];
  let date = sortableDate(session.startedLabel.slice(0, 10));
  for (const line of session.lines) {
    const marked = dateOfMark(line);
    if (marked !== null) {
      date = sortableDate(marked);
      continue;
    }
    const time = /^(\d\d:\d\d:\d\d) /.exec(line)?.[1];
    if (time === undefined) {
      // Continuation or omission line: stays with the line before it.
      const last = entries[entries.length - 1];
      if (last) last.lines.push(line);
      else entries.push({ key: `${date}00:00:00`, order, lines: [line], mark });
      continue;
    }
    const rest = line.slice(time.length + 1);
    entries.push({
      key: `${date}${time}`,
      order,
      lines: [`${time} ${mark} ${rest}`],
      mark,
    });
  }
  return entries;
}

function mergeTwo(client: AuditSession, server: AuditSession): AuditSession {
  const entries = [
    ...entriesOf(client, CLIENT_ORIGIN_MARK, 0),
    ...entriesOf(server, SERVER_ORIGIN_MARK, 1),
  ].sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : a.order - b.order));
  const lines: string[] = [];
  let date = sortableDate(client.startedLabel.slice(0, 10));
  for (const entry of entries) {
    const entryDate = entry.key.slice(0, 8);
    if (entryDate !== date) {
      date = entryDate;
      lines.push(`--- ${date.slice(6)}/${date.slice(4, 6)}/${date.slice(0, 4)}`);
    }
    lines.push(...entry.lines);
  }
  return { ...client, errors: client.errors + server.errors, lines };
}

/**
 * Merges each client session with its `-srv` sibling into one session.
 * Replaces each pair `<id>` + `<id>-srv` by one session with the lines
 * interleaved by time. Sessions without a sibling are kept as they are.
 */
export function mergeSiblingSessions(log: AuditLog): AuditLog {
  const byId = new Map<string, AuditSession>();
  for (const item of log.items) if (item.type === "session") byId.set(item.id, item);
  const consumed = new Set<AuditSession>();
  for (const id of byId.keys()) {
    const sibling = byId.get(`${id}${SERVER_SESSION_SUFFIX}`);
    if (sibling !== undefined) consumed.add(sibling);
  }
  const items = log.items.flatMap<AuditLog["items"][number]>((item) => {
    if (item.type !== "session") return [item];
    if (consumed.has(item)) return [];
    const sibling = byId.get(`${item.id}${SERVER_SESSION_SUFFIX}`);
    if (sibling === undefined) return [item];
    return [mergeTwo(item, sibling)];
  });
  return { preamble: log.preamble, items };
}
