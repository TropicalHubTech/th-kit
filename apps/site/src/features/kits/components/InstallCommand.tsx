import { useEffect, useRef, useState } from "react";
import { Block } from "../../../components/ui/Block";
import { Button } from "../../../components/ui/Button";
import { Code } from "../../../components/ui/Code";
import { Text } from "../../../components/ui/Text";
import { COPY } from "../../../content/copy";
import type { Language } from "../../../content/kits";
import styles from "./InstallCommand.module.scss";

const FEEDBACK_MS = 2200;

export function InstallCommand({
  command,
  language,
  className,
}: {
  command: string;
  language: Language;
  className?: string | undefined;
}) {
  const [status, setStatus] = useState<"copy" | "copied" | "copyFailed">("copy");
  const code = useRef<HTMLElement>(null);

  useEffect(() => {
    if (status === "copy") return;
    const timer = setTimeout(() => setStatus("copy"), FEEDBACK_MS);
    return () => clearTimeout(timer);
  }, [status]);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(command);
      setStatus("copied");
    } catch {
      if (code.current) getSelection()?.selectAllChildren(code.current);
      setStatus("copyFailed");
    }
  };

  return (
    <Block className={`${styles.install} ${className ?? ""}`} data-block="">
      <Code.Inline ref={code}>
        {command.split(" ").map((word, index) => [
          index ? " " : "",
          // a package name is kept whole while there is room for it
          word.startsWith("@") ? <Text key={index}>{word}</Text> : word,
        ])}
      </Code.Inline>
      <Button onClick={copy} data-needs-script="">
        <Text data-words="">{COPY[language][status]}</Text>
      </Button>
    </Block>
  );
}
