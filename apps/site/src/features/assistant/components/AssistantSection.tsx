import { Band } from "../../../components/layout/Band";
import { Block } from "../../../components/ui/Block";
import { Code } from "../../../components/ui/Code";
import { Text } from "../../../components/ui/Text";
import type { Language } from "../../../content/kits";
import { Flagship } from "../../kits/components/Flagship";
import { Picture } from "../../scene/components/Picture";
import { CHAT_COPY } from "../copy";
import styles from "./AssistantSection.module.scss";

/** The cost is reserved before the call, the tool answers, and the limit holds. */
export function AssistantSection({ language }: { language: Language }) {
  const copy = CHAT_COPY[language];
  return (
    <Band ground="black">
      <Flagship slug="kit-ai" language={language} />
      <Picture scene="chat" label={copy.alt} className={styles.chat}>
        <Block className={styles.talk}>
          <Text as="p" className={`${styles.say} ${styles.ask}`} data-words="">
            {copy.ask}
          </Text>
          <Text as="p" className={`${styles.say} ${styles.tool}`}>
            <Code.Inline>check_stock</Code.Inline>
            <Text data-words="">{copy.stock}</Text>
          </Text>
          <Text as="p" className={`${styles.say} ${styles.answer}`} data-words="">
            {copy.answer}
          </Text>
        </Block>
        <Block className={styles.budget}>
          <Block className={styles.limit}>
            <Text as="b" data-words="">
              {copy.limit}
            </Text>
            <Text data-words="">{copy.total}</Text>
          </Block>
          <Block className={styles.meter}>
            <Text as="i" className={styles.used} />
            <Text as="i" className={styles.held} />
          </Block>
          <Text as="p" className={styles.money}>
            {Object.entries(copy.money).map(([money, text]) => (
              <Text key={money} data-money={money} data-words="">
                {text}
              </Text>
            ))}
          </Text>
        </Block>
      </Picture>
    </Band>
  );
}
