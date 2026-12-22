import { Band } from "../../../components/layout/Band";
import { Block } from "../../../components/ui/Block";
import { List } from "../../../components/ui/List";
import { Text } from "../../../components/ui/Text";
import type { Language } from "../../../content/kits";
import { Flagship } from "../../kits/components/Flagship";
import { Picture } from "../../scene/components/Picture";
import { LIVE_COPY } from "../copy";
import styles from "./RealtimeSection.module.scss";

const SCREENS = ["desk", "shop", "phone"] as const;

/** Three equal screens hear the same thing; the one that dropped gets only what it missed. */
export function RealtimeSection({ language }: { language: Language }) {
  const copy = LIVE_COPY[language];
  return (
    <Band ground="cream">
      <Flagship slug="kit-realtime" language={language} />
      <Picture scene="live" label={copy.alt} className={styles.live}>
        {SCREENS.map((screen) => {
          const links = screen === "phone" ? (["on", "off", "back"] as const) : (["on"] as const);
          return (
            <Block
              key={screen}
              className={screen === "phone" ? `${styles.screen} ${styles.phone}` : styles.screen}
            >
              <Block className={styles.head}>
                <Text as="b" data-words="">
                  {copy.screens[screen]}
                </Text>
                <Text className={styles.state}>
                  {links.map((link) => (
                    <Text key={link} data-live={link} data-words="">
                      {copy.live[link]}
                    </Text>
                  ))}
                </Text>
              </Block>
              <List.Root>
                {Object.entries(copy.news).map(([news, text]) => (
                  <List.Item key={news} data-news={news}>
                    <Text as="b">A-1004</Text> <Text data-words="">{text}</Text>
                  </List.Item>
                ))}
              </List.Root>
            </Block>
          );
        })}
      </Picture>
    </Band>
  );
}
