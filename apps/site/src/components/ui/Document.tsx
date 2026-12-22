import type { ReactNode } from "react";

export function Document({
  language,
  className,
  children,
}: {
  language: string;
  className: string;
  children: ReactNode;
}) {
  return (
    <html lang={language} className={className}>
      <body>{children}</body>
    </html>
  );
}
