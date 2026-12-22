import type { Github01Icon } from "@hugeicons/core-free-icons";
import { createElement } from "react";

/** Draws one Hugeicons icon from its data, so no rendering library is needed. */
export function Icon({ icon, strokeWidth }: { icon: typeof Github01Icon; strokeWidth: number }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" aria-hidden="true">
      {icon.map(([tag, { key, ...attributes }]) =>
        createElement(tag, { ...attributes, strokeWidth, key }),
      )}
    </svg>
  );
}
