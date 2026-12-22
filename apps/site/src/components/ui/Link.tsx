import type { ComponentPropsWithRef } from "react";

/** A plain anchor: it works without JavaScript, and the stage takes over the clicks it knows. */
export function Link(props: ComponentPropsWithRef<"a">) {
  return <a {...props} />;
}
