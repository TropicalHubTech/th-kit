import type { ComponentPropsWithRef } from "react";

function Root(props: ComponentPropsWithRef<"ul">) {
  return <ul {...props} />;
}

function Item(props: ComponentPropsWithRef<"li">) {
  return <li {...props} />;
}

export const List = { Root, Item };
