import type { CSSProperties, ReactNode } from "react";
import { Block } from "../../../components/ui/Block";
import { Image } from "../../../components/ui/Image";
import { List } from "../../../components/ui/List";
import { Text } from "../../../components/ui/Text";
import type { Language } from "../../../content/kits";
import { Picture } from "../../scene/components/Picture";
import { DESK_COPY } from "../copy";
import styles from "./OrderDesk.module.scss";

const ORDERS = [
  { who: "Theo Lins", item: "mugs" },
  { who: "Iara Campos", item: "jug" },
  { who: "Caio Brandt", item: "bowl" },
  { who: "Lia Monteiro", item: "vase" },
  { who: "Davi Rocha", item: "plates" },
  { who: "Nara Bastos", item: "mugs" },
  { who: "Otto Reis", item: "bowl" },
] as const;
const SIGN_IN_CODE = [..."48291307"];

/** The name of the kit behind a part of the window. */
function Tag({ children }: { children: string }) {
  return <Text className={styles.tag}>{children}</Text>;
}

/** The situations of a part, one over the other: the step shows one. */
function States({ texts }: { texts: Record<string, string> }) {
  return (
    <Text className={styles.state}>
      {Object.entries(texts).map(([state, text]) => (
        <Text key={state} data-state={state} data-words="">
          {text}
        </Text>
      ))}
    </Text>
  );
}

function Part({
  className,
  title,
  states,
  kit,
  children,
}: {
  className: string | undefined;
  title: string;
  states: Record<string, string>;
  kit: string;
  children?: ReactNode;
}) {
  return (
    <Block className={`${styles.part} ${className}`}>
      <Block className={styles.partHead}>
        <Text as="b" data-words="">
          {title}
        </Text>
        <States texts={states} />
      </Block>
      {children}
      <Tag>{kit}</Tag>
    </Block>
  );
}

export function OrderDesk({ language }: { language: Language }) {
  const copy = DESK_COPY[language];
  return (
    <Picture scene="desk" label={copy.alt} className={styles.desk}>
      <Block className={styles.top}>
        <Text as="b">Moringa</Text>
        <Text className={styles.here} data-words="">
          {copy.orders}
        </Text>
        <Text data-words="">{copy.items}</Text>
        <Text className={styles.people} data-words="">
          {copy.people}
        </Text>
        <Text className={styles.avatar}>M</Text>
      </Block>
      <Block className={styles.body}>
        <Block className={styles.list}>
          <List.Root>
            {ORDERS.map(({ who, item }, index) => (
              <List.Item
                key={who}
                className={
                  index === 0
                    ? `${styles.isNew} ${styles.part}`
                    : index === 1
                      ? styles.isOpen
                      : undefined
                }
              >
                <Text className={styles.who}>{who}</Text>
                <Text className={styles.what} data-words="">
                  {copy.goods[item].name}
                </Text>
                <Text className={styles.price} data-words="">
                  {copy.goods[item].price}
                </Text>
                {index === 0 && <Tag>kit-realtime</Tag>}
              </List.Item>
            ))}
          </List.Root>
        </Block>
        <Block className={styles.order}>
          <Text as="h3" data-words="">
            {copy.order}
          </Text>
          <Text as="p" className={styles.item}>
            <Text>Iara Campos</Text>
          </Text>
          <Text as="p" className={styles.item}>
            <Text data-words="">{copy.goods.jug.name}</Text>
            <Text data-words="">{copy.goods.jug.price}</Text>
          </Text>
          <Part
            className={styles.note}
            title={copy.note.title}
            states={copy.noteStates}
            kit="kit-drafts"
          >
            <Text as="p" className={styles.typed}>
              <Text data-words="">{copy.note.text}</Text>
              <Text as="i" />
            </Text>
          </Part>
          <Part
            className={styles.photo}
            title={copy.photo}
            states={copy.photoStates}
            kit="kit-upload"
          >
            <Block className={styles.meter}>
              <Text as="i" />
            </Block>
            <Block className={styles.shot}>
              <Image src="/pictures/clay-jug.svg" width={220} height={130} alt="" />
            </Block>
          </Part>
          <Part
            className={styles.receipt}
            title={copy.receipt}
            states={copy.receiptStates}
            kit="kit-queue"
          />
        </Block>
        <Block className={styles.door}>
          <Block className={styles.part}>
            <Text as="h3" data-words="">
              {copy.signIn}
            </Text>
            <Text as="p" data-words="">
              {copy.typeCode}
            </Text>
            <Block className={styles.digits}>
              {SIGN_IN_CODE.map((digit, index) => (
                <Text key={index} style={{ "--index": index } as CSSProperties}>
                  <Text as="b">{digit}</Text>
                </Text>
              ))}
            </Block>
            <Text as="p" className={styles.hello} data-words="">
              {copy.welcome}
            </Text>
            <Tag>kit-auth</Tag>
          </Block>
        </Block>
      </Block>
    </Picture>
  );
}
