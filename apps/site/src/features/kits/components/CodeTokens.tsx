import { Code } from "../../../components/ui/Code";
import { highlight } from "../highlight";

export function CodeTokens({ code }: { code: string }) {
  return highlight(code).map(({ text, kind }, index) =>
    kind ? (
      <Code.Token key={index} data-token={kind}>
        {text}
      </Code.Token>
    ) : (
      text
    ),
  );
}
