import { Block } from "../../../components/ui/Block";
import { List } from "../../../components/ui/List";
import { Text } from "../../../components/ui/Text";
import { GROUPS, KITS, type Language } from "../../../content/kits";
import { DIRECTORY_COPY } from "../copy";
import styles from "./KitDirectory.module.scss";
import { KitLink } from "./KitLink";

export function KitDirectory({ language }: { language: Language }) {
  return (
    <Block as="section" className={`wrap ${styles.kits}`} data-ground="cream">
      <Text as="h2" className={`big ${styles.ask}`} data-words="">
        {DIRECTORY_COPY[language].ask}
      </Text>
      {GROUPS.map((group) => (
        <Block key={group.id} className={styles.group}>
          <Text as="h3" className={styles.groupName} data-words="">
            {group.name[language]}
          </Text>
          <List.Root>
            {KITS.filter((kit) => kit.group === group.id).map((kit) => (
              <List.Item key={kit.slug}>
                <KitLink kit={kit} language={language} />
              </List.Item>
            ))}
          </List.Root>
        </Block>
      ))}
    </Block>
  );
}
