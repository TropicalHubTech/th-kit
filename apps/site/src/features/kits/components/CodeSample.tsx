import { Code } from "../../../components/ui/Code";

// strings are matched first, so that the slashes of an address are not read as a comment
const TOKENS = /("(?:[^"\n])*"|`[^`]*`|\/\/[^\n]*)/g;

export function CodeSample({ sample }: { sample: string }) {
  return (
    <Code.Sample tabIndex={0} data-block="">
      {sample
        .split(TOKENS)
        .map((part, index) =>
          part.startsWith("//") ? <Code.Note key={index}>{part}</Code.Note> : part,
        )}
    </Code.Sample>
  );
}
