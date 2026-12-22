import type { Project } from "../project.ts";
import type { Rect } from "./panel.ts";
import { ProjectNote } from "./project-note.ts";
import {
  BAND,
  NARROW_PANEL_WIDTH,
  TABLE_PANEL_WIDTH,
  TABLE_ROWS_WITH_AIR,
  TABLE_WIDTH,
} from "./table.ts";
import { WORDMARK_SIZES } from "./wordmark.ts";

export const SMALLEST = { width: 60, height: 16 } as const;

const MARGIN = 2;
const RAIL_GAP = 3;
const TIGHT_GAP = 2;
const LARGEST_RAIL = WORDMARK_SIZES[0]?.width ?? 0;
/** A larger window gets more ground around, not longer lines. */
const LARGEST = { width: MARGIN * 2 + TABLE_WIDTH + RAIL_GAP + LARGEST_RAIL, height: 36 } as const;
const SMALLEST_RAIL = Math.min(...WORDMARK_SIZES.map((size) => size.width));
/** Room for a name, a folder and the note about a monorepo. */
const NOTE_BESIDE_NAME = 3;

export interface PickerLayout {
  wordmark: { size: number; rect: Rect } | null;
  project: Rect;
  table: Rect;
  /** Beside the table, when there is room for it. */
  rail: Rect | null;
  /** Over the lines of the table, when it is open. */
  open: Rect | null;
  footer: Rect;
}

/** The largest name that fits, or -1. The sizes go from large to small. */
export const wordmarkFor = (width: number, height: number): number =>
  WORDMARK_SIZES.findIndex((size) => size.width <= width && size.height <= height);

export function pickerLayout(
  screen: { width: number; height: number },
  project: Project | null,
  isOpen: boolean,
): PickerLayout {
  const width = Math.min(screen.width, LARGEST.width);
  const height = Math.min(screen.height, LARGEST.height);
  const left = Math.floor((screen.width - width) / 2) + MARGIN;
  const top = Math.floor((screen.height - height) / 2);
  const inner = width - MARGIN * 2;
  const footerRows = height >= 30 ? 4 : 3;
  const footer = { x: left, y: top + height - 1 - footerRows, width: inner, height: footerRows };

  const gap = inner - TABLE_WIDTH - RAIL_GAP >= SMALLEST_RAIL ? RAIL_GAP : TIGHT_GAP;
  const railWidth = inner - TABLE_WIDTH - gap;
  const hasRail = railWidth >= SMALLEST_RAIL;
  const isRoomy = height >= TABLE_ROWS_WITH_AIR;
  const size = hasRail
    ? wordmarkFor(railWidth, isRoomy ? 7 : 3)
    : wordmarkFor(inner, screen.height >= 22 ? NOTE_BESIDE_NAME : 0);
  const name = WORDMARK_SIZES[size];

  const tableTop = hasRail || !name ? top + (hasRail ? 1 : 2) : top + 1 + name.height + 1;
  const tableArea = { x: left - BAND, y: tableTop, height: footer.y - 1 - tableTop };
  const table = {
    ...tableArea,
    width: isOpen ? NARROW_PANEL_WIDTH : Math.min(TABLE_PANEL_WIDTH, inner + BAND * 2),
  };
  const open = isOpen
    ? {
        x: left - BAND + NARROW_PANEL_WIDTH + 1,
        y: tableTop,
        width: (hasRail ? TABLE_WIDTH : inner) + BAND - NARROW_PANEL_WIDTH - 1,
        height: tableArea.height,
      }
    : null;

  if (!hasRail) {
    const besideName = name ? name.width + RAIL_GAP : 0;
    return {
      wordmark: name ? { size, rect: { x: left, y: top + 1, ...name } } : null,
      project: {
        x: left + besideName,
        y: name ? top + 1 : top,
        width: inner - besideName,
        height: name ? NOTE_BESIDE_NAME : 1,
      },
      table,
      rail: null,
      open,
      footer,
    };
  }
  const railLeft = left + TABLE_WIDTH + gap;
  const nameRows = name?.height ?? 0;
  const projectTop = top + 1 + nameRows + 1;
  const projectRows = ProjectNote.rowsFor(project, railWidth);
  const railTop = projectTop + projectRows + 1;
  return {
    wordmark: name ? { size, rect: { x: railLeft, y: top + 1, ...name } } : null,
    project: { x: railLeft, y: projectTop, width: railWidth, height: projectRows },
    table,
    rail: isOpen
      ? null
      : { x: railLeft, y: railTop, width: railWidth, height: footer.y - 1 - railTop },
    open,
    footer,
  };
}
