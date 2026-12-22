import { Text } from "../../../components/ui/Text";
import styles from "./kit.module.scss";

/** The family prefix is printed lighter than the name. */
export function KitLetters({ slug }: { slug: string }) {
  if (!slug.startsWith("kit-")) return slug;
  return (
    <>
      <Text as="i">kit-</Text>
      {slug.slice("kit-".length)}
    </>
  );
}

/** The name in ink, and the same name in the colours of the leaf waiting behind the left edge. */
export function KitName({ slug }: { slug: string }) {
  return (
    <Text className={styles.name} data-block="" data-name="">
      <Text className={styles.ink} data-ink="">
        <KitLetters slug={slug} />
      </Text>
      <Text className={styles.lit} aria-hidden="true">
        <Text as="b">
          <Text as="b">{slug}</Text>
        </Text>
      </Text>
    </Text>
  );
}
