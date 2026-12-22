import { COPY } from "../../content/copy";
import type { Language } from "../../content/kits";
import { pathOf } from "../../lib/routes";
import { Block } from "../ui/Block";
import { Link } from "../ui/Link";
import { Text } from "../ui/Text";
import styles from "./NotFoundView.module.scss";

export function NotFoundView({ language }: { language: Language }) {
  const copy = COPY[language];
  return (
    <Block as="main" className={`wrap ${styles.missing}`} data-ground="green">
      <Text as="h1" className={styles.title}>
        {copy.missing}
      </Text>
      <Link className={styles.back} href={pathOf(language, null)}>
        {copy.back}
      </Link>
    </Block>
  );
}
