import type { ComponentPropsWithRef } from "react";

/** A plain image: the files it shows are already small and sized. */
export function Image({ alt, ...props }: ComponentPropsWithRef<"img"> & { alt: string }) {
  return <img alt={alt} {...props} />;
}
