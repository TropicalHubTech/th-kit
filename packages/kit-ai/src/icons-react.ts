// A thin React component over the icon data: an `<svg>` in `currentColor`, decorative unless it is given a title. No hooks and
// no state, so it renders on the server and in the browser alike.

import { createElement, type ReactElement, type SVGProps } from "react";
import type { ModelIconData } from "./icons.ts";

export interface ModelIconProps extends Omit<SVGProps<SVGSVGElement>, "children" | "viewBox"> {
  /** `claudeIcon`, or what `modelIcon(model)` and `providerIcon(driver)` return. */
  icon: ModelIconData;
  /** Width and height. Default `1em`, the size of the text around it. */
  size?: number | string;
  /** Says the icon aloud, for one that stands alone. Without it the icon is hidden from screen readers. */
  title?: string;
}

export function ModelIcon({ icon, size = "1em", title, ...props }: ModelIconProps): ReactElement {
  return createElement(
    "svg",
    {
      xmlns: "http://www.w3.org/2000/svg",
      width: size,
      height: size,
      fill: "currentColor",
      fillRule: "evenodd",
      focusable: "false",
      ...(title ? { role: "img", "aria-label": title } : { "aria-hidden": true }),
      ...props,
      viewBox: icon.viewBox,
    },
    ...icon.paths.map((d, index) => createElement("path", { key: index, d })),
  );
}
