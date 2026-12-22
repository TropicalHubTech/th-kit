import { Block } from "../../../components/ui/Block";
import { Code } from "../../../components/ui/Code";
import { Text } from "../../../components/ui/Text";
import type { Language } from "../../../content/kits";
import { HOME_SAMPLE_LINES } from "../../../content/samples";
import { CodeTokens } from "../../kits/components/CodeTokens";
import { Picture } from "../../scene/components/Picture";
import { RUN_COPY } from "../copy";
import styles from "./CodeSection.module.scss";

const WORKERS = [1, 2, 3];
const JOBS = [1, 2, 3, 4];
/** The job whose worker stops, and the worker. */
const STOPPED = 2;

/** The declaration on one side, what it does on the other. The line at work lights up. */
export function CodeSection({ language }: { language: Language }) {
  const copy = RUN_COPY[language];
  return (
    <Block as="section" className={`wrap ${styles.section}`} data-ground="black">
      <Text as="h2" className={`big ${styles.idea}`} data-words="">
        {copy.idea}
      </Text>
      <Picture scene="run" label={copy.alt} className={styles.run}>
        <Code.Sample>
          {HOME_SAMPLE_LINES.map(({ code, on }, index) => (
            <Text key={index} className={styles.line} data-on={on}>
              {code ? <CodeTokens code={code} /> : " "}
            </Text>
          ))}
        </Code.Sample>
        <Block className={styles.side}>
          <Block className={styles.stage}>
            <Text className={styles.queueTitle} data-words="">
              {copy.queue}
            </Text>
            <Text className={styles.sentTitle} data-words="">
              {copy.sent}
            </Text>
            {WORKERS.map((worker) => (
              <Block key={worker} className={styles.worker} data-worker={worker}>
                <Text>
                  <Text data-words="">{copy.worker}</Text> {worker}
                </Text>
                {worker === STOPPED && (
                  <Text className={styles.stopped} data-words="">
                    {copy.stopped}
                  </Text>
                )}
              </Block>
            ))}
            {JOBS.map((job) => (
              <Block key={job} className={styles.job} data-job={job}>
                {/* both labels of a retried job are there from the start: swapping them moves nothing */}
                <Text className={styles.label}>
                  <Text as="b">A-100{job}</Text>
                </Text>
                {job === STOPPED && (
                  <Text className={`${styles.label} ${styles.retried}`}>
                    <Text as="b">A-100{job}</Text>
                    <Text className={styles.second} data-words="">
                      {copy.secondTry}
                    </Text>
                  </Text>
                )}
                <Text as="i" />
              </Block>
            ))}
          </Block>
          <Text as="p" className={styles.says}>
            {Object.entries(copy.says).map(([step, text]) => (
              <Text key={step} data-says={step} data-words="">
                {text}
              </Text>
            ))}
          </Text>
        </Block>
      </Picture>
    </Block>
  );
}
