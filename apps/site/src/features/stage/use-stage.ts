import { usePathname } from "next/navigation";
import { useEffect, useRef, useState, type MouseEvent } from "react";
import { flushSync } from "react-dom";
import { syncBarTone } from "../../components/layout/bar-tone";
import type { Language } from "../../content/kits";
import { titleOf } from "../../lib/metadata";
import { HTML_LANG, parsePath, pathOf } from "../../lib/routes";
import { forgetReadingPlace } from "../language/reading-place";
import { changeWords, isInView } from "../language/word-wave";
import { travelName } from "../navigation/name-trip";

export interface View {
  language: Language;
  /** The kit whose details are shown, or null on the home page. */
  slug: string | null;
  /** The home page stays mounted once it has been shown, hidden behind the details. */
  hasHome: boolean;
}

/** Kept with the history entry of the home page: the link the person left from. */
interface LeftRow {
  slug: string;
  top: number;
  /** The heading of a section, and not the row of the list. */
  isFlag: boolean;
}

const prefersStillness = () => matchMedia("(prefers-reduced-motion: reduce)").matches;
const savedRow = () => (history.state as { leftRow?: LeftRow } | null)?.leftRow;
const inkOf = (root: Element | null | undefined) => root?.querySelector<HTMLElement>("[data-ink]");

/**
 * The whole site is one mounted stage: the addresses are real and each one is built ahead, but moving between them only
 * changes what the stage shows, so that the words and the names can travel.
 */
export function useStage() {
  const pathname = usePathname();
  const [start] = useState(() => parsePath(pathname));
  const [view, setView] = useState<View>({
    language: start.language,
    slug: start.slug,
    hasHome: start.slug === null,
  });
  const current = useRef(view);
  const homeRef = useRef<HTMLElement>(null);
  const detailRef = useRef<HTMLElement>(null);
  const layerRef = useRef<HTMLElement>(null);
  const settleWave = useRef<(() => void) | undefined>(undefined);
  const trip = useRef(0);
  const rowTop = useRef<number | undefined>(undefined);
  const origin = useRef<Pick<LeftRow, "slug" | "isFlag">>(undefined);

  const inHome = (selector: string) => homeRef.current?.querySelector<HTMLElement>(selector);
  const inDetail = (selector: string) => detailRef.current?.querySelector<HTMLElement>(selector);
  /** The link of a kit on the home page: the one that was followed, or else its row in the list. */
  const rowOf = (slug: string) => {
    const isFlag = origin.current?.slug === slug && origin.current.isFlag;
    return inHome(`[data-kit="${slug}"]${isFlag ? "[data-flag]" : ":not([data-flag])"}`);
  };

  const writeDocument = ({ language, slug }: View) => {
    document.documentElement.lang = HTML_LANG[language];
    document.title = titleOf(language, slug);
  };

  /** Puts a view on screen at once, so that it can be measured right after. */
  const commit = (next: View) => {
    current.current = next;
    flushSync(() => setView(next));
    writeDocument(next);
  };

  const switchLanguage = (language: Language) => {
    const now = current.current;
    const shown = now.slug ? detailRef.current : homeRef.current;
    if (language === now.language || !shown || !layerRef.current) return;
    settleWave.current?.();
    settleWave.current = changeWords({
      view: shown,
      layer: layerRef.current,
      isStill: prefersStillness(),
      commit: () => {
        const leftRow = savedRow();
        // the address may already be ahead of the view, while a name is on its way
        const { slug } = parsePath(location.pathname);
        history.replaceState(leftRow ? { leftRow } : null, "", pathOf(language, slug));
        commit({ ...now, language });
      },
    });
  };

  const show = (slug: string | null, from: string | null) => {
    const now = current.current;
    settleWave.current?.();
    forgetReadingPlace();
    if (!now.slug && slug) rowTop.current = rowOf(slug)?.getBoundingClientRect().top;
    commit({ ...now, slug, hasHome: now.hasHome || !slug });
    if (slug) {
      scrollTo({ top: 0, behavior: "instant" });
    } else {
      const row = from ? rowOf(from) : undefined;
      const top = Math.min(Math.max(rowTop.current ?? innerHeight * 0.4, 90), innerHeight - 140);
      scrollTo({
        top: row ? scrollY + row.getBoundingClientRect().top - top : 0,
        behavior: "instant",
      });
    }
    syncBarTone();
  };

  const go = async (slug: string | null, start?: HTMLElement, returnTo?: string) => {
    const now = current.current;
    const layer = layerRef.current;
    if (!layer) return;
    // a new movement, or a change of mind before the view changed, ends the one on its way
    const id = ++trip.current;
    layer.replaceChildren();
    delete document.body.dataset.moving;
    if (slug === now.slug) return;
    const from = returnTo ?? now.slug;
    const leaving = now.slug ? detailRef.current : homeRef.current;
    const near = inkOf(start) ?? inkOf(slug ? rowOf(slug) : inDetail("h1"));
    const box = near ? near.getBoundingClientRect() : undefined;
    const isLit = !!start?.matches(":hover,:focus-visible");
    const focus = () => {
      const target = slug ? inDetail("#detail-title") : from ? rowOf(from) : undefined;
      target?.focus({ preventScroll: true });
    };

    if (prefersStillness() || !leaving || !near || !box || !isInView(box)) {
      show(slug, from);
      focus();
      return;
    }
    await travelName({
      near,
      leaving,
      layer,
      isLit,
      isCurrent: () => id === trip.current,
      show: () => {
        show(slug, from);
        focus();
        const end = inkOf(slug ? inDetail("h1") : from ? rowOf(from) : undefined);
        const entering = slug ? detailRef.current : homeRef.current;
        return end && entering ? { end, entering } : undefined;
      },
    });
  };

  const visit = (slug: string | null, start?: HTMLElement) => {
    const now = current.current;
    if (slug === now.slug) return;
    // from here on the places are restored by the stage, not by the browser
    history.scrollRestoration = "manual";
    if (slug && !now.slug) origin.current = { slug, isFlag: start?.dataset.flag !== undefined };
    const row = slug && !now.slug ? rowOf(slug) : undefined;
    if (slug && row) {
      const { isFlag } = origin.current!;
      const leftRow: LeftRow = { slug, top: row.getBoundingClientRect().top, isFlag };
      history.replaceState({ leftRow }, "");
    }
    history.pushState(null, "", pathOf(now.language, slug));
    void go(slug, start);
  };

  const onClick = (event: MouseEvent) => {
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey)
      return;
    const target = (event.target as Element).closest<HTMLElement>(
      "[data-kit],[data-back],[data-language]",
    );
    if (!target) return;
    event.preventDefault();
    const { kit, back, language } = target.dataset;
    if (language) switchLanguage(language as Language);
    else if (kit) visit(kit, target);
    else if (back === "top" && !current.current.slug)
      scrollTo({ top: 0, behavior: prefersStillness() ? "instant" : "smooth" });
    else visit(null);
  };

  const onHistory = () => {
    const route = parsePath(location.pathname);
    if (route.isMissing) return;
    const { language } = current.current;
    const leftRow = route.slug ? undefined : savedRow();
    // the language chosen last wins over the one of an earlier entry
    if (route.language !== language)
      history.replaceState(leftRow ? { leftRow } : null, "", pathOf(language, route.slug));
    if (leftRow) {
      rowTop.current = leftRow.top;
      origin.current = leftRow;
    }
    void go(route.slug, undefined, leftRow?.slug);
  };
  const historyHandler = useRef(onHistory);
  useEffect(() => {
    historyHandler.current = onHistory;
  });

  useEffect(() => {
    const onPopState = () => historyHandler.current();
    // a reload gets its place back from the browser
    const onPageHide = () => {
      history.scrollRestoration = "auto";
    };
    addEventListener("popstate", onPopState);
    addEventListener("pagehide", onPageHide);
    return () => {
      removeEventListener("popstate", onPopState);
      removeEventListener("pagehide", onPageHide);
      delete document.body.dataset.moving;
    };
  }, []);

  // the router may write the head of another address after a traversal: the stage has the last word
  useEffect(() => {
    if (!start.isMissing) writeDocument(current.current);
  }, [pathname, start.isMissing]);

  return { view, isMissing: start.isMissing, homeRef, detailRef, layerRef, onClick };
}
