// `String.prototype.toWellFormed` and `isWellFormed` exist on every supported
// Node (22+) but the project compiles against ES2023 typings.
interface String {
  toWellFormed(): string;
  isWellFormed(): boolean;
}
