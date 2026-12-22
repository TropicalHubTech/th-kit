import { Link } from "../../../components/ui/Link";
import { Text } from "../../../components/ui/Text";
import type { Kit, Language } from "../../../content/kits";
import { pathOf } from "../../../lib/routes";
import styles from "./kit.module.scss";
import { KitName } from "./KitName";

export function KitLink({
  kit,
  language,
  className,
  describedBy,
}: {
  kit: Kit;
  language: Language;
  className?: string | undefined;
  describedBy?: string;
}) {
  return (
    <Link
      className={`${styles.row} ${className ?? ""}`}
      href={pathOf(language, kit.slug)}
      data-kit={kit.slug}
      aria-describedby={describedBy}
    >
      <KitName slug={kit.slug} />
      <Text className={styles.line} data-words="">
        {kit.text[language].line}
      </Text>
    </Link>
  );
}
