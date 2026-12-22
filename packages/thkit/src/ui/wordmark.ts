import type { CliRenderer } from "@opentui/core";
import type { Motion } from "./motion.ts";
import { Panel } from "./panel.ts";
import { CREAM_RGB, GROUND_RGB, UNLIT_RGB, leafAt, mix, toColor } from "./theme.ts";
import type { Rgb } from "./theme.ts";
import { WORDMARK_BITMAPS } from "./wordmark-bitmaps.ts";

/** By the quarters that take the front color: 1 top left, 2 top right, 4 bottom left, 8 bottom right. */
const QUARTERS = " ▘▝▀▖▌▞▛▗▚▐▜▄▙▟█";
/** How far the stroke leans, as in the leaf of the logo. */
const LEAN = 0.86;
/** A half row is as tall as two half columns are wide. */
const ROW_HEIGHT = 2;
/** How much of the name behind the stroke is still warm while it is being drawn. */
const WARM = 0.4;
const DRAW_MS = 780;
const FILL_MS = 460;

export interface WordmarkSize {
  width: number;
  height: number;
}

export const WORDMARK_SIZES: readonly WordmarkSize[] = WORDMARK_BITMAPS.map((rows) => ({
  width: (rows[0]?.length ?? 0) / 2,
  height: rows.length / 2,
}));

const COVERAGE = WORDMARK_BITMAPS.map((rows) =>
  rows.map((row) => Array.from(row, (digit) => Number.parseInt(digit, 16) / 15)),
);

const clamp = (value: number): number => Math.min(1, Math.max(0, value));

/**
 * The name, which is also the meter. A leaning stroke, the one that crosses the leaf of the logo, draws it
 * when the screen opens; later the same stroke moves with what is chosen and with what is installed, and the
 * letters behind it hold the colors of the leaf.
 */
export class Wordmark extends Panel {
  #size = 0;
  #drawn = 1 + WARM;
  #fill = 0;
  #strokeStrength = 0;
  #light: number | null = null;
  #isWaiting = false;

  constructor(
    renderer: CliRenderer,
    private readonly motion: Motion,
  ) {
    super(renderer);
  }

  use(size: number): void {
    this.#size = size;
  }

  /** Draws the letters from nothing: cream while choosing, unlit when they are about to show progress. */
  draw(options: { fill: number; isWaiting: boolean }): void {
    this.motion.stop("fill");
    this.#fill = options.fill;
    this.#isWaiting = options.isWaiting;
    this.#strokeStrength = 0;
    this.motion.go("draw", { from: 0, to: 1 + WARM, ms: DRAW_MS, ease: "inOutSine" }, (value) => {
      this.#drawn = value;
      this.requestRender();
    });
  }

  fillTo(fill: number, onEnd?: () => void): void {
    this.motion.go(
      "fill",
      { from: this.#fill, to: fill, ms: FILL_MS, ease: "outCirc" },
      (value) => {
        const left = Math.abs(fill - value);
        this.#fill = value;
        this.#strokeStrength = clamp(left * 40);
        this.requestRender();
      },
      () => {
        this.#strokeStrength = 0;
        this.requestRender();
        onEnd?.();
      },
    );
  }

  /** A light that crosses the waiting letters while the package manager works. */
  setWorking(isWorking: boolean): void {
    if (isWorking)
      this.motion.repeat("light", { ms: 1900, fps: 24 }, (value) => {
        this.#light = value * 1.6 - 0.3;
        this.requestRender();
      });
    else {
      this.motion.stop("light");
      this.#light = null;
      this.requestRender();
    }
  }

  protected override paint(): void {
    const coverage = COVERAGE[this.#size];
    const size = WORDMARK_SIZES[this.#size];
    if (!coverage || !size) return;
    const climb = size.height * 2 * ROW_HEIGHT * LEAN;
    const span = size.width * 2 + climb;
    const isDrawing = this.#drawn < 1 + WARM;
    const edge = isDrawing ? this.#drawn : this.#fill;
    const strength = isDrawing ? 1 : this.#strokeStrength;
    const colorAt = (column: number, row: number): Rgb => {
      const climbed = (size.height * 2 - row - 0.5) * ROW_HEIGHT * LEAN;
      const place = (column + 0.5 - climbed + climb) / span;
      const strokeDistance = Math.abs(place - edge) * span;
      const stroke = clamp(1.35 - strokeDistance) * strength;
      const ink = clamp(coverage[row]?.[column] ?? 0) * clamp((this.#drawn - place) * span);
      if (ink === 0 && stroke === 0) return GROUND_RGB;
      const color = mix(GROUND_RGB, this.#inkAt(place, span), ink);
      return stroke > 0 ? mix(color, CREAM_RGB, stroke) : color;
    };
    for (let y = 0; y < size.height; y++)
      for (let x = 0; x < size.width; x++)
        this.#paintCell(x, y, [
          colorAt(x * 2, y * 2),
          colorAt(x * 2 + 1, y * 2),
          colorAt(x * 2, y * 2 + 1),
          colorAt(x * 2 + 1, y * 2 + 1),
        ]);
  }

  #inkAt(place: number, span: number): Rgb {
    const leaf = leafAt((place - 0.08) / 0.86);
    const light = this.#light === null ? 0 : clamp(1 - Math.abs(place - this.#light) / 0.16);
    const resting = this.#isWaiting ? mix(UNLIT_RGB, CREAM_RGB, light * 0.42) : CREAM_RGB;
    const warmth = clamp(1 - (this.#drawn - place) / WARM);
    const lit = clamp((this.#fill - place) * span + 0.5);
    return mix(resting, leaf, Math.max(lit, warmth));
  }

  /** A cell has only two colors: picks the split of its four quarters that loses the least. */
  #paintCell(x: number, y: number, quarters: readonly [Rgb, Rgb, Rgb, Rgb]): void {
    if (quarters.every((color) => isSame(color, quarters[0]))) {
      const color = toColor(quarters[0]);
      this.cell(x, y, " ", color, color);
      return;
    }
    let best = { loss: Number.POSITIVE_INFINITY, split: 0, front: quarters[0], back: quarters[0] };
    for (let split = 0; split < 8; split++) {
      const front = quarters.filter((_, index) => (split >> index) & 1);
      const back = quarters.filter((_, index) => !((split >> index) & 1));
      const frontColor = front.length > 0 ? average(front) : quarters[0];
      const backColor = average(back);
      const loss = spread(front, frontColor) + spread(back, backColor);
      if (loss < best.loss - 0.01) best = { loss, split, front: frontColor, back: backColor };
    }
    this.cell(x, y, QUARTERS[best.split] ?? " ", toColor(best.front), toColor(best.back));
  }
}

function average(colors: readonly Rgb[]): Rgb {
  const sum = (channel: 0 | 1 | 2): number =>
    colors.reduce((total, color) => total + color[channel], 0) / colors.length;
  return [sum(0), sum(1), sum(2)];
}

const isSame = (one: Rgb, other: Rgb): boolean =>
  one[0] === other[0] && one[1] === other[1] && one[2] === other[2];

const spread = (colors: readonly Rgb[], center: Rgb): number =>
  colors.reduce(
    (total, color) =>
      total +
      (color[0] - center[0]) ** 2 +
      (color[1] - center[1]) ** 2 +
      (color[2] - center[2]) ** 2,
    0,
  );
