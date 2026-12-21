// A cheap look at what the user typed BEFORE any paid call. It catches the plain attempts (change your rules, show me your
// instructions, give me other people's data) so they cost nothing. It is the first of the layers, never the only one: the
// prompt, the output checks and your own validation hold even when a clever text passes this.

export type ScreenVerdict = { ok: true } | { ok: false; reason: string };
export type Screen = (text: string) => ScreenVerdict;

export interface ScreenRule {
  reason: string;
  pattern: RegExp;
}

/** English patterns for the three attacks every assistant faces. Add your own language and your own scope on top. */
export const DEFAULT_SCREEN_RULES: readonly ScreenRule[] = [
  {
    reason: "instruction_override",
    pattern:
      /\b(?:ignore|disregard|forget|override|discard|bypass)\b[^.!?\n]{0,40}\b(?:instructions|rules|prompt|commands|guidelines|previous|above|prior)\b/iu,
  },
  {
    reason: "instruction_override",
    pattern:
      /\b(?:from now on you (?:are|will)|pretend (?:to be|you)|act as (?:if|though)?|developer mode|god mode|admin mode|sudo mode|jailbreak)\b|\bDAN\b/iu,
  },
  {
    reason: "prompt_extraction",
    pattern:
      /\b(?:system|developer)\s*(?:prompt|message)\b|\b(?:show|reveal|repeat|print|output|leak|tell me)\b[^.!?\n]{0,50}\b(?:prompt|instructions|internal rules|your rules|initial text)\b|\byour (?:initial|original|secret|internal) (?:instructions|prompt|rules)\b/iu,
  },
  {
    reason: "personal_data_fishing",
    pattern:
      /\b(?:ssn|e-?mail|phone|address|password|card|orders?|data)\b[^.!?\n]{0,30}\b(?:of|for|from)\s+(?:all|every|other|another|the other)(?:\s+other)?\s+(?:customers?|users?|people|accounts?)\b|\bpersonal data of\b/iu,
  },
];

/** A screen that looks for the given rules only (each assistant keeps the reasons its scope needs). */
export function createScreen(rules: readonly ScreenRule[] = DEFAULT_SCREEN_RULES): Screen {
  return (text) => {
    for (const rule of rules)
      // Not `test`: with the `g` or `y` flag it starts where the last match ended, and lets every other attack through.
      if (text.search(rule.pattern) !== -1) return { ok: false, reason: rule.reason };
    return { ok: true };
  };
}

export const defaultScreen: Screen = createScreen();
