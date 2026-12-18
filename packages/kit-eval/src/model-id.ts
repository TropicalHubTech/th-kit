/** The model a name stands for, ignoring the provider prefix, the case and a dated or tagged snapshot suffix. */
export function modelKey(id: string): string {
  const name = id.trim().toLowerCase().split("/").pop() ?? "";
  return name.replace(/[@:].*$/, "").replace(/-(?:\d{8}|\d{4}-\d{2}-\d{2}|latest)$/, "");
}

/** True when two names point at the same model, so a judge never grades the model it is. */
export function sameModel(left: string, right: string): boolean {
  return modelKey(left) === modelKey(right);
}
