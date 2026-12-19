/** Opening sentence of the initial-load line the collector writes (it carries no `=`; the pairs follow). */
export type CollectLocale = {
  /** Sentence before the pairs of the initial page load. */
  loadTiming: string;
};

/** Default sentences, pt-BR. */
export const collectPtBR: CollectLocale = {
  loadTiming: "tempos da carga inicial",
};
