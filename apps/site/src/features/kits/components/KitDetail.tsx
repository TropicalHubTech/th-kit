import type { CSSProperties } from "react";
import { Block } from "../../../components/ui/Block";
import { Link } from "../../../components/ui/Link";
import { List } from "../../../components/ui/List";
import { Text } from "../../../components/ui/Text";
import { COPY } from "../../../content/copy";
import type { Kit, Language } from "../../../content/kits";
import { SAMPLES } from "../../../content/samples";
import { pathOf } from "../../../lib/routes";
import { installCommandOf, nextKitAfter } from "../catalog";
import { CodeSample } from "./CodeSample";
import { InstallCommand } from "./InstallCommand";
import kitStyles from "./kit.module.scss";
import styles from "./KitDetail.module.scss";
import { KitLetters } from "./KitName";
import { KitLink } from "./KitLink";

export function KitDetail({ kit, language }: { kit: Kit; language: Language }) {
  const copy = COPY[language];
  const { line, about, care } = kit.text[language];
  return (
    <Block className={`wrap ${styles.detail}`}>
      <Link className={styles.back} href={pathOf(language, null)} data-back="list">
        <Text data-words="">{copy.back}</Text>
      </Link>
      <Text
        as="h1"
        id="detail-title"
        tabIndex={-1}
        className={styles.title}
        style={{ "--letters": kit.slug.length } as CSSProperties}
      >
        <Text className={kitStyles.ink} data-block="" data-ink="">
          <KitLetters slug={kit.slug} />
        </Text>
      </Text>
      <Text as="p" className={styles.claim} data-words="">
        {line}
      </Text>
      <Block className={styles.columns}>
        <Block>
          <Text as="p" className={styles.about} data-words="">
            {about}
          </Text>
          <Text as="h2" className={styles.heading} data-words="">
            {copy.care}
          </Text>
          <List.Root className={styles.care}>
            {care.map((sentence, index) => (
              <List.Item key={index} data-words="">
                {sentence}
              </List.Item>
            ))}
          </List.Root>
        </Block>
        <Block>
          <Text as="h2" className={styles.heading} data-words="">
            {copy.install}
          </Text>
          <InstallCommand command={installCommandOf(kit.slug)} language={language} />
          <Text as="h2" className={styles.heading} data-words="">
            {copy.sample}
          </Text>
          <CodeSample sample={SAMPLES[kit.slug] ?? ""} />
        </Block>
      </Block>
      <Block as="nav" className={styles.next} aria-labelledby="next-label">
        <Text className={styles.nextLabel} id="next-label" data-words="">
          {copy.next}
        </Text>
        <KitLink
          kit={nextKitAfter(kit.slug)}
          language={language}
          className={styles.nextRow}
          describedBy="next-label"
        />
      </Block>
    </Block>
  );
}
