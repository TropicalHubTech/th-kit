import { MouseButton } from "@opentui/core";
import type { CliRenderer, MouseEvent } from "@opentui/core";
import { GROUPS, KITS } from "../catalog.ts";
import type { Kit } from "../catalog.ts";
import { Panel } from "./panel.ts";
import type { Choice } from "./state.ts";
import { fit, listNames, oneLine } from "./text.ts";
import { COLOR, kitColor } from "./theme.ts";

type Row = { kind: "gap" } | { kind: "group"; name: string } | { kind: "kit"; kit: Kit };

const MARK_WIDTH = 2;
const NAME_WIDTH = Math.max(...KITS.map((kit) => kit.slug.length));
const LINE_WIDTH = Math.max(...KITS.map((kit) => kit.line.length));

/** Where "what it is" starts, counted from the text of the table. */
const LINE_COLUMN = MARK_WIDTH + NAME_WIDTH + 2;
export const TABLE_WIDTH = LINE_COLUMN + LINE_WIDTH;
/** The band of the focused row goes one cell past the text on both sides. */
export const BAND = 1;
export const TABLE_ROWS = KITS.length + GROUPS.length;
export const TABLE_ROWS_WITH_AIR = TABLE_ROWS + GROUPS.length - 1;

const SCROLL_WIDTH = 1;
export const TABLE_PANEL_WIDTH = BAND + TABLE_WIDTH + BAND + SCROLL_WIDTH;
const GROUP_WIDTH = Math.max(...GROUPS.map((group) => group.name.length));
/** The table with only marks and names, while the details take the place of the lines. */
export const NARROW_PANEL_WIDTH = BAND + GROUP_WIDTH + BAND + SCROLL_WIDTH;

const MARK = { free: "○", chosen: "●", along: "+", installed: "✓" } as const;

export interface TableEvents {
  onFocus(kit: Kit): void;
  onToggle(kit: Kit): void;
}

export class Table extends Panel {
  #top = 0;
  /** The details are open over the lines. */
  isNarrow = false;

  constructor(
    renderer: CliRenderer,
    private readonly choice: Choice,
    events: TableEvents,
  ) {
    super(renderer);
    this.onMouseMove = (event) => {
      const kit = this.#kitUnder(event);
      if (kit) events.onFocus(kit);
    };
    this.onMouseDown = (event) => {
      const kit = this.#kitUnder(event);
      if (kit && event.button === MouseButton.LEFT) events.onToggle(kit);
    };
    this.onMouseScroll = (event) => {
      const isUp = event.scroll?.direction === "up";
      if (!isUp && event.scroll?.direction !== "down") return;
      this.#scrollTo(this.#top + (isUp ? -1 : 1));
      const kit = this.#kitUnder(event);
      if (kit) events.onFocus(kit);
      this.requestRender();
    };
  }

  /** How many kits a page has, to jump by. */
  get page(): number {
    return Math.max(1, this.area.height - 2);
  }

  /** Scrolls the least that shows the focused kit, with the name of its group when it is the first there. */
  reveal(): void {
    const rows = this.#rows();
    const index = rows.findIndex((row) => row.kind === "kit" && row.kit === this.choice.focused);
    const first = rows[index - 1]?.kind === "group" ? index - 1 : index;
    const lowest = index === rows.length - 1 ? rows.length : index + 1;
    if (first < this.#top) this.#scrollTo(first);
    else if (lowest > this.#top + this.area.height) this.#scrollTo(lowest - this.area.height);
    else this.#scrollTo(this.#top);
  }

  #scrollTo(top: number): void {
    this.#top = Math.max(0, Math.min(this.#rows().length - this.area.height, top));
  }

  #kitUnder(event: MouseEvent): Kit | undefined {
    const row = this.#rows()[this.#top + event.y - this.y];
    return row?.kind === "kit" ? row.kit : undefined;
  }

  #rows(): Row[] {
    const hasAir = this.area.height >= TABLE_ROWS_WITH_AIR;
    return GROUPS.flatMap((group): Row[] => {
      const kits = this.choice.visible.filter((kit) => kit.group === group.id);
      if (kits.length === 0) return [];
      const isFirst = kits[0] === this.choice.visible[0];
      return [
        ...(hasAir && !isFirst ? [{ kind: "gap" } as const] : []),
        { kind: "group", name: group.name },
        ...kits.map((kit) => ({ kind: "kit", kit }) as const),
      ];
    });
  }

  protected override paint(): void {
    const rows = this.#rows();
    if (rows.length === 0) {
      this.write(BAND, 0, `No kit matches "${oneLine(this.choice.query)}".`, COLOR.cream);
      this.write(BAND, 1, "Try what you need it for, like mail, login or files.", COLOR.soft);
      return;
    }
    rows.slice(this.#top, this.#top + this.area.height).forEach((row, y) => {
      if (row.kind === "group") this.write(BAND, y, row.name, COLOR.sand, true);
      if (row.kind === "kit") this.#paintKit(row.kit, y);
    });
    this.#paintScroll(rows.length);
  }

  #paintKit(kit: Kit, y: number): void {
    const { choice } = this;
    const isFocused = kit === choice.focused;
    const range = choice.installedRange(kit.slug);
    const isChosen = choice.isChosen(kit.slug);
    const isAlong = choice.isAlong(kit.slug);
    if (isFocused) this.fill(0, y, this.area.width - SCROLL_WIDTH, COLOR.focus);
    const quiet = isFocused ? COLOR.cream : COLOR.soft;
    const tint = kitColor(kit.slug);
    const [mark, markColor, nameColor] =
      range !== undefined
        ? ([MARK.installed, quiet, quiet] as const)
        : isChosen
          ? ([MARK.chosen, tint, tint] as const)
          : isAlong
            ? ([MARK.along, tint, tint] as const)
            : ([MARK.free, isFocused ? COLOR.cream : COLOR.mark, COLOR.cream] as const);
    this.write(BAND, y, mark, markColor);
    this.write(BAND + MARK_WIDTH, y, kit.slug, nameColor, isFocused || isChosen);
    if (this.isNarrow) return;
    const line =
      range !== undefined
        ? `Installed, ${oneLine(range)}`
        : isAlong
          ? `Comes with ${listNames(choice.bringersOf(kit.slug).map((bringer) => bringer.slug))}`
          : kit.line;
    const lineLeft = BAND + LINE_COLUMN;
    this.write(lineLeft, y, fit(line, this.area.width - SCROLL_WIDTH - BAND - lineLeft), quiet);
  }

  /** Only there when something is out of sight. */
  #paintScroll(rowCount: number): void {
    if (rowCount <= this.area.height) return;
    const size = Math.max(1, Math.round((this.area.height * this.area.height) / rowCount));
    const top = Math.round((this.#top / (rowCount - this.area.height)) * (this.area.height - size));
    for (let y = top; y < top + size; y++) this.write(this.area.width - 1, y, "┃", COLOR.mark);
  }
}
