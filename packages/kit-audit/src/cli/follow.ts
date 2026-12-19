/**
 * `th-audit read --follow`: polls the object and prints only the lines that
 * are new since the last poll. Ends on Ctrl+C (the `deps.signal`), exit 0.
 *
 * A line counts by its text per session, not by position: merging a late
 * server line in the middle of the timeline never reprints the ones after it.
 */
import {
  buildAuditJson,
  renderAuditSessionHeader,
  selectAuditLog,
  type AuditFormatProfile,
  type HubspotError,
  type ReadFilter,
} from "../hubspot/index.ts";
import {
  colorize,
  defaultSleep,
  describeHubspotFailure,
  fetchAuditProperty,
  type CliDeps,
  type Console,
  type ObjectTarget,
  createClient,
} from "./shared.ts";

type FollowInput = {
  deps: CliDeps;
  io: Console;
  client: ReturnType<typeof createClient>;
  target: ObjectTarget;
  profile: AuditFormatProfile;
  filter: ReadFilter;
  asJson: boolean;
  intervalSeconds: number;
};

/** Positions of `keys` not printed yet; remembers them as printed. */
function takeFresh(
  printed: Map<string, number>,
  sessionId: string,
  keys: readonly string[],
): number[] {
  const running = new Map<string, number>();
  const fresh: number[] = [];
  keys.forEach((key, index) => {
    const count = (running.get(key) ?? 0) + 1;
    running.set(key, count);
    const id = `${sessionId}\u0000${key}`;
    if (count > (printed.get(id) ?? 0)) {
      printed.set(id, count);
      fresh.push(index);
    }
  });
  return fresh;
}

export async function runFollow(input: FollowInput): Promise<number> {
  const { deps, io, client, target, profile, filter, asJson } = input;
  const { signal } = deps;
  const sleep = deps.sleep ?? defaultSleep;
  const printed = new Map<string, number>();
  const announced = new Set<string>();
  const json = (value: object): void =>
    io.out(JSON.stringify({ version: 1, objectId: target.objectId, ...value }));

  if (!asJson) {
    io.out(
      io.paint(
        "gray",
        `Acompanhando ${target.objectId} a cada ${input.intervalSeconds} s (Ctrl+C para sair).`,
      ),
    );
  }

  while (!signal?.aborted) {
    try {
      const raw = await fetchAuditProperty(client, target);
      const log = raw === "" ? null : selectAuditLog(raw, profile, filter);
      if (raw !== "" && log === null) {
        return io.fail(
          "O valor compactado está corrompido; use read --raw para ver o que foi gravado.",
        );
      }
      const jsonItems = log && asJson ? buildAuditJson(log, profile).items : [];
      log?.items.forEach((item, position) => {
        if (item.type !== "session") return;
        const jsonItem = jsonItems[position];
        const isNew = !announced.has(item.id);
        announced.add(item.id);
        if (jsonItem?.type === "session") {
          const { lines, ...session } = jsonItem;
          if (isNew) json({ type: "session", session });
          const fresh = takeFresh(
            printed,
            item.id,
            lines.map((line) => JSON.stringify(line)),
          );
          for (const index of fresh) {
            json({ type: "line", sessionId: item.id, line: lines[index] });
          }
          return;
        }
        if (isNew) {
          io.out(colorize(renderAuditSessionHeader(item, profile), io.paint, profile));
        }
        for (const index of takeFresh(printed, item.id, item.lines)) {
          io.out(colorize(item.lines[index] as string, io.paint, profile));
        }
      });
    } catch (error) {
      if ((error as HubspotError).fatal) {
        return io.fail(describeHubspotFailure(error));
      }
      deps.stderr.write(
        `${io.paint("yellow", `⚠️  ${describeHubspotFailure(error)}; tentando de novo.`)}\n`,
      );
    }
    await sleep(input.intervalSeconds * 1000, signal);
  }
  if (!asJson) io.out(io.paint("gray", "Acompanhamento encerrado."));
  return 0;
}
