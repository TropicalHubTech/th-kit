import { Code } from "../../../components/ui/Code";
import { CodeTokens } from "./CodeTokens";

export function CodeSample({ sample }: { sample: string }) {
  return (
    <Code.Sample tabIndex={0} data-block="">
      <CodeTokens code={sample} />
    </Code.Sample>
  );
}
