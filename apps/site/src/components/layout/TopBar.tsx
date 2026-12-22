import { Github01Icon } from "@hugeicons/core-free-icons";
import { useEffect, useLayoutEffect, useState } from "react";
import { COPY, REPOSITORY_URL } from "../../content/copy";
import type { Language } from "../../content/kits";
import { HTML_LANG, LANGUAGES, pathOf } from "../../lib/routes";
import { Block } from "../ui/Block";
import { Icon } from "../ui/Icon";
import { Image } from "../ui/Image";
import { Link } from "../ui/Link";
import { Text } from "../ui/Text";
import { syncBarTone } from "./bar-tone";
import styles from "./TopBar.module.scss";

const LANGUAGE_NAMES: Record<Language, string> = { en: "English", pt: "Português" };
const LOGO = { width: 2043, height: 312, alt: "" };

export function TopBar({ language, slug }: { language: Language; slug: string | null }) {
  const copy = COPY[language];
  // constant for React: later changes are written by `syncBarTone`, which React must not undo
  const [startTone] = useState(slug ? "cream" : "green");

  useEffect(() => {
    addEventListener("scroll", syncBarTone, { passive: true });
    addEventListener("resize", syncBarTone);
    return () => {
      removeEventListener("scroll", syncBarTone);
      removeEventListener("resize", syncBarTone);
    };
  }, []);
  useLayoutEffect(syncBarTone, [slug]);

  return (
    <Block as="header" className={styles.bar} data-bar="" data-tone={startTone}>
      <Link
        className={styles.brand}
        href={pathOf(language, null)}
        data-back="top"
        aria-label={copy.homeLabel}
      >
        <Text className={styles.logo}>
          <Image className={styles.onDark} src="/brand/logo-cream.webp" {...LOGO} />
          <Image className={styles.onLight} src="/brand/logo-green.webp" {...LOGO} />
        </Text>
        <Text as="b" className={styles.name}>
          THKit
        </Text>
      </Link>
      <Block as="nav" className={styles.languages} aria-label={copy.languageLabel}>
        {LANGUAGES.map((other) => (
          <Link
            key={other}
            href={pathOf(other, slug)}
            hrefLang={HTML_LANG[other]}
            lang={HTML_LANG[other]}
            data-language={other}
            aria-label={LANGUAGE_NAMES[other]}
            aria-current={other === language}
          >
            {other.toUpperCase()}
          </Link>
        ))}
      </Block>
      <Link
        className={styles.github}
        href={REPOSITORY_URL}
        target="_blank"
        rel="noopener"
        aria-label="GitHub"
      >
        <Icon icon={Github01Icon} strokeWidth={1.8} />
        <Text>GitHub</Text>
      </Link>
    </Block>
  );
}
