import type { CSSProperties } from "react";
import { Half } from "../../../components/layout/Halves";
import { Block } from "../../../components/ui/Block";
import { Text } from "../../../components/ui/Text";
import type { Language } from "../../../content/kits";
import { Flagship } from "../../kits/components/Flagship";
import { Picture } from "../../scene/components/Picture";
import { FORM_COPY } from "../copy";
import styles from "./DraftsSection.module.scss";

/** The text of the form; while it is being typed a cover slides off each line. */
function Lines({ lines, isTyped }: { lines: readonly string[]; isTyped?: boolean }) {
  return (
    <Block className={styles.text}>
      {lines.map((line, index) => (
        <Text as="p" key={index} style={{ "--index": index } as CSSProperties}>
          <Text data-words="">{line}</Text>
          {isTyped && <Text as="i" />}
        </Text>
      ))}
    </Block>
  );
}

/** Typed on the computer, the tab closes, and the phone goes on from the same word. */
export function DraftsSection({ language }: { language: Language }) {
  const copy = FORM_COPY[language];
  return (
    <Half ground="sand">
      <Flagship slug="kit-drafts" language={language} />
      <Picture scene="form" label={copy.alt} className={styles.form}>
        <Block className={`${styles.paper} ${styles.tab}`}>
          <Text as="b" data-words="">
            {copy.title}
          </Text>
          <Lines lines={copy.lines} isTyped />
          <Text as="p" className={styles.sign}>
            <Text data-sign="here" data-words="">
              {copy.keptHere}
            </Text>
            <Text data-sign="there" data-words="">
              {copy.keptThere}
            </Text>
          </Text>
        </Block>
        <Block className={`${styles.paper} ${styles.phone}`}>
          <Text as="b" data-words="">
            {copy.resume}
          </Text>
          <Lines lines={copy.lines} />
          <Text className={styles.send} data-words="">
            {copy.send}
          </Text>
        </Block>
      </Picture>
    </Half>
  );
}
