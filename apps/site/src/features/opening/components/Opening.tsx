import { Fragment } from "react";
import { Block } from "../../../components/ui/Block";
import { Text } from "../../../components/ui/Text";
import { COPY } from "../../../content/copy";
import type { Language } from "../../../content/kits";
import { CHOOSE_COMMAND } from "../../kits/catalog";
import { InstallCommand } from "../../kits/components/InstallCommand";
import styles from "./Opening.module.scss";
import { OrderDesk } from "./OrderDesk";

export function Opening({ language }: { language: Language }) {
  const copy = COPY[language];
  return (
    <Block as="section" className={styles.opening} data-ground="green">
      <Block className={styles.words}>
        <Text as="h1" className={styles.title}>
          {copy.headline.map((line, index) => (
            <Fragment key={index}>
              <Text data-words="">{line}</Text>{" "}
            </Fragment>
          ))}
        </Text>
        <Text as="p" className={styles.lead} data-words="">
          {copy.lead}
        </Text>
        <InstallCommand command={CHOOSE_COMMAND} language={language} />
      </Block>
      <Block className={styles.field}>
        <OrderDesk language={language} />
      </Block>
    </Block>
  );
}
