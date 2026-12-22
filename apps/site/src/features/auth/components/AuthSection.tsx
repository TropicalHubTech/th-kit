import { Half } from "../../../components/layout/Halves";
import { Block } from "../../../components/ui/Block";
import { Text } from "../../../components/ui/Text";
import type { Language } from "../../../content/kits";
import { Flagship } from "../../kits/components/Flagship";
import { Picture } from "../../scene/components/Picture";
import { DOORS_COPY } from "../copy";
import styles from "./AuthSection.module.scss";

/** The same code from two places at the same moment. One gets in. */
export function AuthSection({ language }: { language: Language }) {
  const copy = DOORS_COPY[language];
  return (
    <Half ground="green">
      <Flagship slug="kit-auth" language={language} />
      <Picture scene="doors" label={copy.alt} className={styles.doors}>
        {[copy.signedIn, copy.refused].map((answer, index) => (
          <Block
            key={index}
            className={`${styles.door} ${index === 0 ? styles.first : styles.second}`}
          >
            <Text className={styles.label} data-words="">
              {copy.code}
            </Text>
            <Text as="b" className={styles.code}>
              <Text>4829</Text>
              <Text>1307</Text>
            </Text>
            <Text as="p" className={styles.answer}>
              <Text data-door="wait" data-words="">
                {copy.wait}
              </Text>
              <Text data-door="sending" data-words="">
                {copy.sending}
              </Text>
              <Text data-door="end" data-words="">
                {answer}
              </Text>
            </Text>
          </Block>
        ))}
      </Picture>
    </Half>
  );
}
