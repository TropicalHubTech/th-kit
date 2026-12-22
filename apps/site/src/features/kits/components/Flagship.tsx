import { Block } from "../../../components/ui/Block";
import { Link } from "../../../components/ui/Link";
import { Text } from "../../../components/ui/Text";
import type { Language } from "../../../content/kits";
import { pathOf } from "../../../lib/routes";
import { findKit } from "../catalog";
import styles from "./kit.module.scss";
import { KitName } from "./KitName";

/** The heading of a kit that is shown at work: its name opens the details. */
export function Flagship({ slug, language }: { slug: string; language: Language }) {
  return (
    <Block className={styles.flag}>
      <Text as="h2">
        <Link
          className={styles.flagLink}
          href={pathOf(language, slug)}
          data-kit={slug}
          data-flag=""
        >
          <KitName slug={slug} />
        </Link>
      </Text>
      <Text as="p" className={styles.flagLine} data-words="">
        {findKit(slug)?.text[language].line}
      </Text>
    </Block>
  );
}
