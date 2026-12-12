// One listener for every copy button. The clipboard can be refused (insecure origin, permissions): then the source text
// is selected so the visitor copies it by hand, and the button says so.
const RESET_AFTER_MS = 2200;
const timers = new WeakMap<HTMLButtonElement, number>();

function selectText(id: string | undefined): void {
  const target = id ? document.getElementById(id) : null;
  const selection = window.getSelection();
  if (!target || !selection) return;
  const range = document.createRange();
  range.selectNodeContents(target);
  selection.removeAllRanges();
  selection.addRange(range);
}

function show(button: HTMLButtonElement, state: "done" | "failed"): void {
  const status = button.querySelector<HTMLElement>("[data-copy-status]");
  button.dataset["state"] = state;
  if (status)
    status.textContent =
      (state === "done" ? status.dataset["done"] : status.dataset["failed"]) ?? "";
  window.clearTimeout(timers.get(button));
  timers.set(
    button,
    window.setTimeout(
      () => {
        button.dataset["state"] = "idle";
        if (status) status.textContent = "";
      },
      state === "done" ? RESET_AFTER_MS : RESET_AFTER_MS * 2,
    ),
  );
}

document.addEventListener("click", async (event) => {
  const button = (event.target as Element | null)?.closest<HTMLButtonElement>("button[data-copy]");
  if (!button) return;
  try {
    await navigator.clipboard.writeText(button.dataset["copy"] ?? "");
    show(button, "done");
  } catch {
    selectText(button.dataset["copyTarget"]);
    show(button, "failed");
  }
});
