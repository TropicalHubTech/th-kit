import { Block } from "../../../components/ui/Block";
import { Link } from "../../../components/ui/Link";
import { Text } from "../../../components/ui/Text";
import { REPOSITORY_URL } from "../../../content/copy";
import type { Language } from "../../../content/kits";
import { installCommandOf } from "../../kits/catalog";
import { InstallCommand } from "../../kits/components/InstallCommand";
import { END_COPY } from "../copy";
import styles from "./Closing.module.scss";

export function Closing({ language }: { language: Language }) {
  const copy = END_COPY[language];
  return (
    <Block as="footer" className={styles.closing} data-ground="lit">
      <Block className="wrap">
        <Text as="p" className={styles.line} data-words="">
          {copy.end}
        </Text>
        <Block className={styles.ways}>
          <InstallCommand
            command={installCommandOf("kit-queue")}
            language={language}
            className={styles.command}
          />
          <Link className={styles.github} href={REPOSITORY_URL} target="_blank" rel="noopener">
            <Text data-words="">{copy.seeOnGithub}</Text>
          </Link>
        </Block>
      </Block>
      <Text as="p" className={`wrap ${styles.license}`} data-words="">
        {copy.license}
      </Text>
    </Block>
  );
}
