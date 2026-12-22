import { Renderable, TextAttributes } from "@opentui/core";
import type { CliRenderer, OptimizedBuffer, RenderContext, RGBA } from "@opentui/core";
import { cellWidth, fit } from "./text.ts";
import { COLOR } from "./theme.ts";

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** A region of the screen that paints itself. It is created once, then only moved and repainted. */
export abstract class Panel extends Renderable {
  /** The size it was given. The one of the renderable only changes with the next frame. */
  protected area = { width: 1, height: 1 };
  #buffer: OptimizedBuffer | null = null;
  #originX = 0;
  #originY = 0;

  constructor(renderer: CliRenderer) {
    // The library's own types disagree on optional colors under `exactOptionalPropertyTypes`.
    super(renderer as RenderContext, {
      position: "absolute",
      left: 0,
      top: 0,
      width: 1,
      height: 1,
      visible: false,
    });
  }

  /** Null hides it. */
  place(rect: Rect | null): void {
    this.visible = rect !== null;
    if (!rect) return;
    this.left = rect.x;
    this.top = rect.y;
    this.area = { width: Math.max(1, rect.width), height: Math.max(1, rect.height) };
    this.width = this.area.width;
    this.height = this.area.height;
    this.requestRender();
  }

  protected abstract paint(): void;

  protected override renderSelf(buffer: OptimizedBuffer): void {
    this.#buffer = buffer;
    [this.#originX, this.#originY] = this._paintOrigin(buffer);
    this.paint();
    this.#buffer = null;
  }

  /** Writes within the panel, cutting with an ellipsis, and answers the column after the text. */
  protected write(x: number, y: number, text: string, color: RGBA, isBold = false): number {
    if (y < 0 || y >= this.area.height || x >= this.area.width) return x;
    const shown = fit(text, this.area.width - x);
    this.#buffer?.drawText(
      shown,
      this.#originX + x,
      this.#originY + y,
      color,
      COLOR.clear,
      isBold ? TextAttributes.BOLD : TextAttributes.NONE,
    );
    return x + cellWidth(shown);
  }

  protected cell(x: number, y: number, char: string, color: RGBA, background: RGBA): void {
    this.#buffer?.setCell(this.#originX + x, this.#originY + y, char, color, background);
  }

  protected fill(x: number, y: number, width: number, background: RGBA): void {
    this.#buffer?.fillRect(this.#originX + x, this.#originY + y, width, 1, background);
  }
}
