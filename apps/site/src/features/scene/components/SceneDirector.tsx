"use client";

import { useEffect, useRef, type ReactNode } from "react";
import { Block } from "../../../components/ui/Block";
import { directScenes } from "../director";

/** The one player of the pictures inside it. What it holds is drawn by the server. */
export function SceneDirector({ children }: { children: ReactNode }) {
  const host = useRef<HTMLElement>(null);
  useEffect(() => (host.current ? directScenes(host.current) : undefined), []);
  return <Block ref={host}>{children}</Block>;
}
