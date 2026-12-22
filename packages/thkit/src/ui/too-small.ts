import { Panel } from "./panel.ts";
import { cellWidth } from "./text.ts";
import { COLOR } from "./theme.ts";
import { SMALLEST } from "./layout.ts";

/** In the place of everything while the window has no room. What was chosen is kept. */
export class TooSmall extends Panel {
  protected override paint(): void {
    const lines = [
      { text: "Make this window larger", color: COLOR.cream },
      {
        text: `${SMALLEST.width} by ${SMALLEST.height} is enough. Now it is ${this.area.width} by ${this.area.height}.`,
        color: COLOR.soft,
      },
    ];
    const top = Math.max(0, Math.floor((this.area.height - lines.length) / 2));
    lines.forEach(({ text, color }, index) => {
      const left = Math.max(0, Math.floor((this.area.width - cellWidth(text)) / 2));
      this.write(left, top + index, text, color, index === 0);
    });
  }
}
