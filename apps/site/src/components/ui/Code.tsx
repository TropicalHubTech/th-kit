import type { ComponentPropsWithRef } from "react";

function Sample({ children, ...props }: ComponentPropsWithRef<"pre">) {
  return (
    <pre {...props}>
      <code>{children}</code>
    </pre>
  );
}

function Inline(props: ComponentPropsWithRef<"code">) {
  return <code {...props} />;
}

function Note(props: ComponentPropsWithRef<"i">) {
  return <i {...props} />;
}

export const Code = { Sample, Inline, Note };
