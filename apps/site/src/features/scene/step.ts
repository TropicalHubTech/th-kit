/**
 * A picture is a list of named steps. The step being shown is in `data-now`, every step already reached is in `data-done`,
 * and the styles of the picture do the rest.
 */
export interface Step {
  name: string;
  ms: number;
  /** Starts the story again. */
  clear?: true;
  /** Seen only while it happens: not part of the finished picture. */
  isPassing?: true;
}

/** At rest a picture is complete, never half told: it is what the server sends. */
export const doneAtRest = (steps: readonly Step[]): string =>
  steps
    .filter((step) => !step.clear && !step.isPassing)
    .map((step) => step.name)
    .join(" ");
