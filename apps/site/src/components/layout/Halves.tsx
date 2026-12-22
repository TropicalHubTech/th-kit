import type { ReactNode } from "react";
import { Block } from "../ui/Block";
import styles from "./Halves.module.scss";

/** Two sections side by side, each on its own ground. */
export function Halves({ children }: { children: ReactNode }) {
  return (
    <Block as="section" className={styles.halves} data-ground="green">
      {children}
    </Block>
  );
}

export function Half({ ground, children }: { ground: "green" | "sand"; children: ReactNode }) {
  return (
    <Block className={styles.half} data-half={ground}>
      {children}
    </Block>
  );
}
