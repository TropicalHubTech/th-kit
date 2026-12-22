import type { ReactNode } from "react";
import { Block } from "../../../components/ui/Block";
import { SCENES, type SceneId } from "../scenes";
import { doneAtRest } from "../step";

/** An illustration: screen readers get its one description, and nothing in it takes focus. */
export function Picture({
  scene,
  label,
  className,
  children,
}: {
  scene: SceneId;
  label: string;
  className: string | undefined;
  children: ReactNode;
}) {
  return (
    <Block
      className={className}
      data-scene={scene}
      data-now="still"
      data-done={doneAtRest(SCENES[scene])}
      role="img"
      aria-label={label}
    >
      {children}
    </Block>
  );
}
