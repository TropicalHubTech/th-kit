import { createElement, type HTMLAttributes } from "react";

export type TextProps = HTMLAttributes<HTMLElement> & {
  as?: "p" | "h1" | "h2" | "h3" | "span" | "b" | "i";
};

export function Text({ as = "span", ...props }: TextProps) {
  return createElement(as, props);
}
