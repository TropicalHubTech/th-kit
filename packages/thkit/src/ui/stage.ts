import type { CliRenderer } from "@opentui/core";
import type { Kit } from "../catalog.ts";
import type { InstallEvent, InstallReport } from "../install.ts";
import type { Plan } from "../plan.ts";
import type { Project } from "../project.ts";
import { wordmarkFor } from "./layout.ts";
import { Panel } from "./panel.ts";
import type { Rect } from "./panel.ts";
import { countKits, fitEnd, homeShort, oneLine, wrap } from "./text.ts";
import { COLOR, kitColor } from "./theme.ts";
import { WORDMARK_SIZES } from "./wordmark.ts";

type StageState = "working" | "guides" | "stopping" | "done" | "failed";

const MARGIN = 2;
const COLUMN_GAP = 3;
const FAILURE_LINES = 12;
/** Title, folder, space, list, space, what the program says, space, keys: what surrounds the list. */
const ROWS_AROUND = 7;
const LIST_TOP = 3;
const MARK = { waiting: "○", arrived: "✓" } as const;

export interface StageLayout {
  wordmark: { size: number; rect: Rect } | null;
  text: Rect;
}

/** The installation: the name fills up with each kit that arrives, and the kits are listed under it. */
export class Stage extends Panel {
  #state: StageState = "working";
  #report: InstallReport | null = null;
  #lastLine = "";
  readonly #versions = new Map<string, string>();

  constructor(
    renderer: CliRenderer,
    private readonly project: Project,
    private readonly plan: Plan,
    private readonly hasGuides: boolean,
  ) {
    super(renderer);
  }

  get share(): number {
    return this.#versions.size / Math.max(1, this.plan.kits.length);
  }

  receive(event: InstallEvent): void {
    if (event.type === "arrived") this.#versions.set(event.slug, event.version);
    if (event.type === "guides") this.#state = "guides";
    if (event.type === "output") this.#lastLine = oneLine(event.line);
    this.requestRender();
  }

  stopping(): void {
    this.#state = "stopping";
    this.requestRender();
  }

  end(report: InstallReport): void {
    this.#report = report;
    this.#state = report.status === "installed" ? "done" : "failed";
    for (const [slug, version] of report.versions) this.#versions.set(slug, version);
    this.requestRender();
  }

  /** The name over the text, as one block in the middle of the window. */
  layout(screen: { width: number; height: number }): StageLayout {
    const width = screen.width - MARGIN * 2;
    const mostRows = Math.max(1, screen.height - ROWS_AROUND - (this.hasGuides ? 1 : 0) - 2);
    const fewestRows = Math.min(mostRows, this.#rowsPerColumn(width));
    const listRows = fewestRows + (this.hasGuides ? 1 : 0);
    const roomForName = screen.height - ROWS_AROUND - listRows - 3;
    const size = wordmarkFor(width, roomForName);
    const name = WORDMARK_SIZES[size];
    const nameRows = name ? name.height + 1 : 0;
    const free = screen.height - nameRows - ROWS_AROUND - (this.hasGuides ? 1 : 0) - 2;
    const kitRows = Math.min(this.plan.kits.length, Math.max(fewestRows, Math.min(mostRows, free)));
    const textRows = ROWS_AROUND + kitRows + (this.hasGuides ? 1 : 0);
    const top = Math.max(1, Math.floor((screen.height - nameRows - textRows) / 2));
    const columns = Math.ceil(this.plan.kits.length / kitRows);
    const listWidth = columns * (this.#columnWidth() + COLUMN_GAP) - COLUMN_GAP;
    const blockWidth = Math.max(name?.width ?? 0, Math.min(width, Math.max(listWidth, 42)));
    const left = Math.max(MARGIN, Math.floor((screen.width - blockWidth) / 2));
    return {
      wordmark: name ? { size, rect: { x: left, y: top, ...name } } : null,
      text: { x: left, y: top + nameRows, width: screen.width - left - MARGIN, height: textRows },
    };
  }

  #columnWidth(): number {
    const names = Math.max(...this.plan.kits.map((kit) => kit.slug.length));
    return 2 + names + 2 + "10.10.10".length;
  }

  #rowsPerColumn(width: number): number {
    return Math.ceil(this.plan.kits.length / Math.max(1, this.#columnsIn(width)));
  }

  #columnsIn(width: number): number {
    return Math.floor((width + COLUMN_GAP) / (this.#columnWidth() + COLUMN_GAP));
  }

  /** All of them, or the ones around the next to arrive when the window has no room for all. */
  #inView(rows: number): readonly Kit[] {
    const { kits } = this.plan;
    const columns = Math.max(1, this.#columnsIn(this.area.width));
    const room = rows * columns;
    if (kits.length <= room) return kits;
    const next = kits.findIndex((kit) => !this.#versions.has(kit.slug));
    const start = next === -1 ? kits.length : next - 1;
    return kits.slice(Math.max(0, Math.min(kits.length - room, start))).slice(0, room);
  }

  protected override paint(): void {
    if (this.#state === "failed") this.#paintFailure();
    else this.#paintProgress();
  }

  #title(): string {
    const total = this.plan.kits.length;
    const arrived = this.#versions.size;
    const manager = this.project.packageManager;
    const name = oneLine(this.project.name);
    if (this.#state === "stopping") return `Stopping ${manager}`;
    if (this.#state === "guides") return "Copying the guides for your coding agent";
    if (this.#state === "done")
      return `${countKits(total)} ${total === 1 ? "is" : "are"} in ${name}`;
    if (arrived === total) return `All in place. Waiting for ${manager} to finish`;
    return `Installing ${countKits(total)} in ${name}${arrived > 0 ? `, ${arrived} in place` : ""}`;
  }

  #paintProgress(): void {
    const { kits } = this.plan;
    this.write(0, 0, this.#title(), COLOR.cream, true);
    this.write(0, 1, fitEnd(homeShort(this.project.dir), this.area.width), COLOR.soft);
    const rows = Math.max(1, this.area.height - ROWS_AROUND - (this.hasGuides ? 1 : 0));
    const nameWidth = Math.max(...kits.map((kit) => kit.slug.length));
    for (const [index, kit] of this.#inView(rows).entries()) {
      const x = Math.floor(index / rows) * (this.#columnWidth() + COLUMN_GAP);
      const y = LIST_TOP + (index % rows);
      const version = this.#versions.get(kit.slug);
      const tint = kitColor(kit.slug);
      this.write(x, y, version ? MARK.arrived : MARK.waiting, version ? tint : COLOR.mark);
      this.write(x + 2, y, kit.slug, version ? tint : COLOR.soft, version !== undefined);
      if (version) this.write(x + 2 + nameWidth + 2, y, version, COLOR.soft);
    }
    const afterList = LIST_TOP + Math.min(rows, kits.length);
    if (this.hasGuides) {
      const isHere = this.#state === "done" && (this.#report?.guides ?? 0) > 0;
      this.write(
        0,
        afterList,
        isHere ? MARK.arrived : MARK.waiting,
        isHere ? COLOR.pink : COLOR.mark,
      );
      this.write(2, afterList, "Guides for your coding agent", isHere ? COLOR.cream : COLOR.soft);
    }
    if (this.#state === "done") return;
    this.write(0, this.area.height - 3, this.#lastLine, COLOR.mark);
    const end = this.write(0, this.area.height - 1, "ctrl+c", COLOR.cream);
    this.write(
      end + 1,
      this.area.height - 1,
      this.#state === "stopping" ? "leave now" : "cancel",
      COLOR.soft,
    );
  }

  #paintFailure(): void {
    const report = this.#report;
    if (!report) return;
    const problem = wrap(
      report.problem ?? "It was not installed.",
      Math.max(20, this.area.width - 2),
    );
    problem.forEach((line, index) => {
      if (index === 0) this.write(0, 0, "✗", COLOR.orange, true);
      this.write(2, index, line, COLOR.cream, true);
    });
    const arrived = this.#versions.size;
    const total = this.plan.kits.length;
    const note = arrived === 0 ? "No kit was installed." : `${arrived} of ${total} had arrived.`;
    this.write(2, problem.length, note, COLOR.soft);
    const top = problem.length + 2;
    const room = Math.min(FAILURE_LINES, this.area.height - top - 2);
    const output = room > 0 ? report.output.slice(-room) : [];
    output.forEach((line, index) => this.write(2, top + index, oneLine(line), COLOR.soft));
    const y = Math.min(this.area.height - 1, top + output.length + (output.length > 0 ? 1 : 0));
    const end = this.write(2, y, "enter", COLOR.cream);
    this.write(end + 1, y, "close", COLOR.soft);
  }
}
