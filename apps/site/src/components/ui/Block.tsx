import { createElement, type HTMLAttributes, type Ref } from "react";

export type BlockProps = HTMLAttributes<HTMLElement> & {
  as?: "div" | "section" | "main" | "header" | "footer" | "nav";
  ref?: Ref<HTMLElement>;
};

export function Block({ as = "div", ...props }: BlockProps) {
  return createElement(as, props);
}
