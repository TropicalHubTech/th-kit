import { Block } from "../../../components/ui/Block";
import { Link } from "../../../components/ui/Link";
import { Text } from "../../../components/ui/Text";
import { COPY, REPOSITORY_URL } from "../../../content/copy";
import type { Language } from "../../../content/kits";
import styles from "./Closing.module.scss";

export function Closing({ language }: { language: Language }) {
  const copy = COPY[language];
  return (
    <Block as="footer" className={`wrap ${styles.closing}`} data-ground="green">
      <Text as="p" className={styles.line} data-words="">
        {copy.end}
      </Text>
      <Block className={styles.foot}>
        <Link href={REPOSITORY_URL} target="_blank" rel="noopener">
          <Text data-words="">{copy.seeOnGithub}</Text>
        </Link>
        <Text data-words="">{copy.license}</Text>
      </Block>
    </Block>
  );
}
