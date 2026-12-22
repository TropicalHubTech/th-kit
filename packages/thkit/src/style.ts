/** The colors of THKit, for what is printed to the ordinary terminal. Plain text when color is off. */
export interface Style {
  strong(text: string): string;
  quiet(text: string): string;
  kit(text: string): string;
  good(text: string): string;
  bad(text: string): string;
}

export function colorEnabled(
  environment: Record<string, string | undefined>,
  isTerminal: boolean,
): boolean {
  if (environment.NO_COLOR) return false;
  if (environment.FORCE_COLOR) return environment.FORCE_COLOR !== "0";
  return isTerminal && environment.TERM !== "dumb";
}

/** Only the 16 colors of the terminal's own theme: they stay readable on a light and on a dark background. */
export function createStyle(isEnabled: boolean): Style {
  const wrap = (open: number, close: number) => (text: string) =>
    isEnabled ? `\u001b[${open}m${text}\u001b[${close}m` : text;
  return {
    strong: wrap(1, 22),
    quiet: wrap(2, 22),
    kit: wrap(35, 39),
    good: wrap(32, 39),
    bad: wrap(31, 39),
  };
}
