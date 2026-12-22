import type { ReactNode } from "react";
import { Block } from "../ui/Block";
import styles from "./Band.module.scss";

/** A full band of the home page: the words always on the same axis, the picture beside them. */
export function Band({ ground, children }: { ground: "cream" | "black"; children: ReactNode }) {
  return (
    <Block as="section" className={`wrap ${styles.band}`} data-ground={ground}>
      {children}
    </Block>
  );
}
